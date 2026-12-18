import 'server-only';

import { version } from '../package.json';

/*
 * Structured logs. Each event is one JSON line on the console (Vercel's runtime logs, `pnpm dev`),
 * and, when OTEL_EXPORTER_OTLP_ENDPOINT is set, an OpenTelemetry log record sent over OTLP/HTTP
 * JSON to `${endpoint}/v1/logs`, with the headers OTEL_EXPORTER_OTLP_HEADERS lists. Those are the
 * standard OpenTelemetry variables, so the backend changes by changing them. No SDK: this is all
 * the encoder there is.
 *
 * Never log document content, IP addresses, tab ids or browser user agents (server/agent.ts logs
 * only the user agents of bots and scripts). Slugs are public, and are logged.
 *
 * Records are queued, and sent by flushLogs(), which route handlers and pages call in after(), so
 * that no response waits for logging.
 */

export type Level = 'info' | 'warn' | 'error';
export type Fields = Record<string, string | number | boolean | null | undefined>;

const SEVERITY: Record<Level, [number, string]> = {
  info: [9, 'INFO'],
  warn: [13, 'WARN'],
  error: [17, 'ERROR'],
};

export const MAX_STRING = 1024;
export const MAX_STACK_FRAMES = 20;
// What a stack may hold once cut to its frames
const MAX_STACK = 8 * MAX_STRING;
const FLUSH_TIMEOUT_MS = 2000;
// Records kept if they can't be sent for a while. Beyond this, the oldest go
const MAX_QUEUE = 1000;

/**
 * A string cut to 1 KB, and well formed: a cut through a character's surrogate pair, or a lone
 * surrogate sent by a browser, becomes U+FFFD, which every backend accepts
 */
export function cut(value: string, max = MAX_STRING): string {
  return (value.length > max ? value.slice(0, max) : value).toWellFormed();
}

/** A stack cut to its first frames */
export function cutStack(stack: string): string {
  return cut(stack.split('\n').slice(0, MAX_STACK_FRAMES + 1).join('\n'), MAX_STACK);
}

// What fetch accepts as a header's name (RFC 9110 token), and as its value
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[^\r\n\0]*$/;

/**
 * Headers as OTEL_EXPORTER_OTLP_HEADERS lists them: `key=value` pairs separated by commas, each
 * URL-encoded (W3C Baggage format, as the OpenTelemetry spec says). Malformed pairs are skipped,
 * so that one bad pair can't make every send fail.
 */
export function parseHeaders(value: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const pair of (value ?? '').split(',')) {
    const at = pair.indexOf('=');
    if (at < 0) continue;
    try {
      const key = decodeURIComponent(pair.slice(0, at)).trim();
      const headerValue = decodeURIComponent(pair.slice(at + 1)).trim();
      if (HEADER_NAME.test(key) && HEADER_VALUE.test(headerValue)) headers[key] = headerValue;
    } catch {
      // Not URL-encoded properly: skipped, like any malformed pair
    }
  }
  return headers;
}

interface Exporter {
  url: string;
  headers: Record<string, string>;
  resource: OtlpAttribute[];
}

interface OtlpAttribute {
  key: string;
  value:
    | { stringValue: string }
    | { intValue: string }
    | { doubleValue: number }
    | { boolValue: boolean };
}

function toAttribute(key: string, value: string | number | boolean): OtlpAttribute {
  if (typeof value === 'boolean') return { key, value: { boolValue: value } };
  if (typeof value === 'number') {
    // An int64 in OTLP JSON is a string of digits: only safe integers are written so. 1e21 would
    // be "1e+21", which a backend refuses, with the whole request
    return Number.isSafeInteger(value)
      ? { key, value: { intValue: String(value) } }
      : { key, value: { doubleValue: value } };
  }
  return { key, value: { stringValue: value } };
}

/** The labels every record carries. Only values with few possible values belong here */
export function resourceAttributes(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const attributes: Record<string, string> = {
    'service.name': 'openleaf',
    'service.version': version,
    'deployment.environment.name': env.VERCEL_ENV || 'local',
  };
  const revision = env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  if (revision) attributes['vcs.ref.head.revision'] = revision;
  if (env.VERCEL_REGION) attributes['cloud.region'] = env.VERCEL_REGION;
  return attributes;
}

let exporter: Exporter | null | undefined;

/** Where records go, or null when OTEL_EXPORTER_OTLP_ENDPOINT is unset */
function getExporter(): Exporter | null {
  if (exporter !== undefined) return exporter;
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  exporter = endpoint
    ? {
      url: `${endpoint.replace(/\/+$/, '')}/v1/logs`,
      headers: parseHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS),
      resource: Object.entries(resourceAttributes()).map(([key, value]) => toAttribute(key, value)),
    }
    : null;
  return exporter;
}

interface OtlpRecord {
  timeUnixNano: string;
  observedTimeUnixNano: string;
  severityNumber: number;
  severityText: string;
  body: { stringValue: string };
  attributes: OtlpAttribute[];
}

/**
 * What is waiting to be sent, and the send under way. Shared by every copy of this module in the
 * process (instrumentation.ts is bundled apart from the routes), so that the after() of a request
 * also sends what onRequestError logged, and waits for a send already under way.
 */
interface Pending {
  queue: OtlpRecord[];
  sending: Promise<void> | null;
}
const PENDING = Symbol.for('openleaf.logs');
const pending: Pending = ((globalThis as { [PENDING]?: Pending })[PENDING] ??= {
  queue: [],
  sending: null,
});

/** Fields as they are logged: strings cut, stacks cut to their frames, empty values left out */
function clean(fields: Fields): Record<string, string | number | boolean> {
  const cleaned: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    if (typeof value === 'string') cleaned[key] = key === 'stack' ? cutStack(value) : cut(value);
    else cleaned[key] = value;
  }
  return cleaned;
}

function write(level: Level, event: string, fields: Fields): void {
  const cleaned = clean(fields);
  const line = JSON.stringify({ level, event, ...cleaned });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);

  if (!getExporter()) return;
  const [severityNumber, severityText] = SEVERITY[level];
  // Nanoseconds as a string: OTLP JSON writes 64-bit integers so
  const now = `${Date.now()}000000`;
  pending.queue.push({
    timeUnixNano: now,
    observedTimeUnixNano: now,
    severityNumber,
    severityText,
    body: { stringValue: event },
    attributes: [
      toAttribute('event', event),
      ...Object.entries(cleaned).map(([key, value]) => toAttribute(key, value)),
    ],
  });
  if (pending.queue.length > MAX_QUEUE) pending.queue.splice(0, pending.queue.length - MAX_QUEUE);
}

export const log = {
  info: (event: string, fields: Fields = {}) => write('info', event, fields),
  warn: (event: string, fields: Fields = {}) => write('warn', event, fields),
  error: (event: string, fields: Fields = {}) => write('error', event, fields),
};

/**
 * Sends what is queued, once any send under way has ended. Never throws: if a request fails or
 * takes over 2 s, its records are dropped, and one console line says so.
 */
export async function flushLogs(): Promise<void> {
  const target = getExporter();
  if (!target) return;
  // A few rounds at most: on a busy server, later records go with a later request's flush
  for (let round = 0; round < 3 && (pending.sending || pending.queue.length); round += 1) {
    if (!pending.sending) {
      const records = pending.queue;
      pending.queue = [];
      pending.sending = send(target, records).finally(() => {
        pending.sending = null;
      });
    }
    await pending.sending;
  }
}

async function send(target: Exporter, records: OtlpRecord[]): Promise<void> {
  const body = JSON.stringify({
    resourceLogs: [{
      resource: { attributes: target.resource },
      scopeLogs: [{ scope: { name: 'openleaf', version }, logRecords: records }],
    }],
  });
  try {
    const response = await fetch(target.url, {
      method: 'POST',
      headers: { ...target.headers, 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(FLUSH_TIMEOUT_MS),
    });
    // Read to the end, so that the connection can be reused
    await response.arrayBuffer();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'log.dropped',
      records: records.length,
      reason: cut(String((error as Error)?.message ?? error)),
    }));
  }
}

const WARM = Symbol.for('openleaf.warm');

/** True for the first request this server instance handles, then false */
export function isColdStart(): boolean {
  const scope = globalThis as { [WARM]?: boolean };
  const cold = !scope[WARM];
  scope[WARM] = true;
  return cold;
}

/** Milliseconds since `started` (a performance.now() reading), rounded */
export function since(started: number): number {
  return Math.round(performance.now() - started);
}

/** Read and write units DynamoDB reports for one request, summed over its calls */
export interface Units {
  rcu: number;
  wcu: number;
}

export function newUnits(): Units {
  return { rcu: 0, wcu: 0 };
}

/** The name, message and stack of anything thrown */
export function describeError(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { name: typeof error, message: String(error) };
}
