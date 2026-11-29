import 'server-only';

import { cut, cutStack, Fields, Level } from './log';
import { isValidSlug } from './request-utils';

/*
 * The events a browser may send to /api/log (app/components/telemetry), and the fields each may
 * carry. Anything else in an event is dropped; an unknown event refuses the whole request.
 */

export const MAX_CLIENT_EVENTS = 20;
export const MAX_CLIENT_BODY_BYTES = 16 * 1024;

type FieldType = 'string' | 'number' | 'boolean';

const COMMON: Record<string, FieldType> = { slug: 'string', path: 'string' };
const ERROR: Record<string, FieldType> = { message: 'string', stack: 'string' };

const EVENTS: Record<string, { level: Level; fields: Record<string, FieldType> }> = {
  'client.error': {
    level: 'error',
    fields: { ...ERROR, source: 'string', line: 'number', col: 'number' },
  },
  'client.rejection': { level: 'error', fields: ERROR },
  'editor.error': { level: 'error', fields: ERROR },
  'save.failed': {
    level: 'warn',
    fields: { reason: 'string', attempt: 'number', online: 'boolean' },
  },
  'save.stuck': { level: 'error', fields: { since_ms: 'number', attempts: 'number' } },
  'save.recovered': { level: 'info', fields: { outage_ms: 'number', attempts: 'number' } },
};

const REASON = /^(network|http-\d{3}|invalid|too-large|unhandled)$/;

export interface ClientEvent {
  event: string;
  level: Level;
  fields: Fields;
}

/** Without a query or a fragment, which could hold anything */
function withoutQuery(value: string): string {
  return value.split(/[?#]/)[0];
}

function checked(
  name: string,
  type: FieldType,
  value: unknown,
): string | number | boolean | undefined {
  if (typeof value !== type) return undefined;
  if (typeof value === 'number') {
    const rounded = Math.round(value);
    return Number.isSafeInteger(rounded) ? rounded : undefined;
  }
  if (typeof value !== 'string') return value as boolean;
  if (name === 'stack') return cutStack(cut(value, 8 * 1024));
  if (name === 'slug') return isValidSlug(value) ? cut(value.toLowerCase()) : undefined;
  if (name === 'path' || name === 'source') return cut(withoutQuery(value));
  if (name === 'reason') return REASON.test(value) ? value : 'other';
  return cut(value);
}

/**
 * The events of a request body, checked, or null if it isn't one: not JSON, not
 * `{ events: [...] }` with 1 to 20 events, or holding an unknown event
 */
export function parseClientEvents(body: string): ClientEvent[] | null {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  const events = (data as { events?: unknown })?.events;
  if (!Array.isArray(events) || !events.length || events.length > MAX_CLIENT_EVENTS) return null;

  const parsed: ClientEvent[] = [];
  for (const sent of events) {
    if (!sent || typeof sent !== 'object') return null;
    const { event } = sent as { event?: unknown };
    const known = typeof event === 'string' && Object.hasOwn(EVENTS, event) ? EVENTS[event] : null;
    if (!known) return null;
    const fields: Fields = {};
    for (const [name, type] of Object.entries({ ...COMMON, ...known.fields })) {
      fields[name] = checked(name, type, (sent as Record<string, unknown>)[name]);
    }
    parsed.push({ event: event as string, level: known.level, fields });
  }
  return parsed;
}

/** A browser's family and major version, such as "Chrome 142", from its user agent */
export function browserOf(userAgent: string | null): string {
  if (!userAgent) return 'unknown';
  const families: Array<[string, RegExp]> = [
    ['Edge', /Edg(?:e|A|iOS)?\/(\d+)/],
    ['Opera', /(?:OPR|Opera)\/(\d+)/],
    ['Samsung Internet', /SamsungBrowser\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /Version\/(\d+)[.\d]* (?:Mobile\/\S+ )?Safari\//],
  ];
  for (const [family, pattern] of families) {
    const match = pattern.exec(userAgent);
    if (match) return `${family} ${match[1]}`;
  }
  return 'other';
}

/** The country Vercel found for the request, as two letters */
export function countryOf(header: string | null): string | undefined {
  return header && /^[A-Z]{2}$/.test(header) ? header : undefined;
}
