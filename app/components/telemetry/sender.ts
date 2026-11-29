import type { ClientEvent } from './report';

/*
 * Sends the browser's events to /api/log. Loaded after the page (TelemetryLoader.tsx), it drains
 * the queue the inline stub filled (stub.ts) and takes it over: from then on, what the stub's
 * handlers and reportClientEvent() put in the queue comes here.
 *
 * Batches go every 10 s with fetch, and when the page is hidden or left with a keepalive fetch,
 * which outlives the page as sendBeacon would (WebKit sent some beacons with an empty body, in the
 * e2e runner, 2 in 6). Browsers allow 64 KB of keepalive requests at once per page, and saves need
 * up to 60 KB of it (autosave/DocumentSaver.ts), so a keepalive send is 4 KB at most, one at a
 * time; the rest goes without keepalive. A tab sends at most 20 events, at most 10 of any one kind (so that a long outage's failed saves leave room for
 * save.stuck and save.recovered), the same error message from the same place once, and strings
 * cut to 1 KB.
 */

const ENDPOINT = '/api/log';
const MAX_EVENTS = 20;
const MAX_OF_A_KIND = 10;
const MAX_STRING = 1024;
// What /api/log accepts in one request, with room to spare
const MAX_BATCH_BYTES = 15 * 1024;
// What a keepalive send may take of the page's 64 KB, beside a save's 60 KB
const MAX_KEEPALIVE_BYTES = 4 * 1024;
const SEND_EVERY_MS = 10_000;
// Not an error: the browser postponed a resize notification by a frame. Browsers report it as one
const IGNORED = /^(Uncaught )?ResizeObserver loop/;

let started = false;
let accepted = 0;
const kinds = new Map<string, number>();
const seen = new Set<string>();
let batch: ClientEvent[] = [];
let keepaliveInFlight = false;

/** A string cut to 1 KB, without half a surrogate pair */
function cut(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const short = value.length > MAX_STRING ? value.slice(0, MAX_STRING) : value;
  return typeof short.toWellFormed === 'function' ? short.toWellFormed() : short;
}

/** The slug of the document this page shows, if any */
function currentSlug(): string | undefined {
  const [first] = location.pathname.slice(1).split('/');
  try {
    return first ? decodeURIComponent(first).toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

function add(raw: ClientEvent): void {
  if (accepted >= MAX_EVENTS || !raw || typeof raw.event !== 'string') return;
  const ofKind = kinds.get(raw.event) ?? 0;
  if (ofKind >= MAX_OF_A_KIND) return;
  if (raw.message !== undefined || raw.stack !== undefined) {
    // An error: the same one from the same place is sent once
    const message = String(raw.message ?? '');
    if (IGNORED.test(message)) return;
    const topFrame = String(raw.stack ?? '').split('\n').find((line) => /\d+:\d+/.test(line)) ?? '';
    const key = `${raw.event}\n${message}\n${topFrame}`;
    if (seen.has(key)) return;
    seen.add(key);
  }
  accepted += 1;
  kinds.set(raw.event, ofKind + 1);

  const event: ClientEvent = { event: raw.event };
  for (const [name, value] of Object.entries(raw)) {
    if (name !== 'event' && value !== undefined && value !== null) event[name] = cut(value) as never;
  }
  event.slug ??= currentSlug();
  event.path = cut(location.pathname) as string;
  batch.push(event);
}

function post(events: ClientEvent[], keepalive: boolean): void {
  if (keepalive) keepaliveInFlight = true;
  fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ events }),
    keepalive,
  }).catch(() => undefined).finally(() => {
    if (keepalive) keepaliveInFlight = false;
  });
}

/**
 * Sends what is waiting, in requests under the size /api/log accepts. When the page is going, the
 * first request is a small keepalive one, if none is under way
 */
function send(leaving: boolean): void {
  const limit = leaving ? MAX_KEEPALIVE_BYTES : MAX_BATCH_BYTES;
  let keepalive = leaving && !keepaliveInFlight;
  let part: ClientEvent[] = [];
  let size = 0;
  const flush = () => {
    post(part, keepalive);
    keepalive = false;
    part = [];
    size = 0;
  };
  for (const event of batch) {
    const bytes = new Blob([JSON.stringify(event)]).size + 1;
    if (part.length && size + bytes > limit) flush();
    part.push(event);
    size += bytes;
  }
  batch = [];
  if (part.length) flush();
}

export function start(): void {
  if (started) return;
  started = true;
  const queue = (window.__olLog ??= []);
  const early = queue.splice(0);
  // Everything put in the queue from now on is taken at once. Its length stays 0, so the stub and
  // reportClientEvent keep handing events over
  queue.push = (...events: ClientEvent[]) => {
    events.forEach(add);
    return 0;
  };
  early.forEach(add);

  setInterval(() => {
    if (batch.length) send(false);
  }, SEND_EVERY_MS);
  const sendNow = () => {
    if (batch.length) send(true);
  };
  window.addEventListener('pagehide', sendNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendNow();
  });
}
