import type { ClientEvent } from './report';

/*
 * Sends the browser's events to /api/log. Loaded after the page (TelemetryLoader.tsx), it drains
 * the queue the inline stub filled (stub.ts) and takes it over: from then on, what the stub's
 * handlers and reportClientEvent() put in the queue comes here.
 *
 * Batches go every 10 s, and when the page is hidden or left, with a keepalive fetch, which
 * outlives the page as sendBeacon does (sendBeacon is the fallback: WebKit sometimes sent its
 * body empty, in the e2e runner, 2 beacons in 6). A tab sends at
 * most 20 events, at most 10 of any one kind (so that a long outage's failed saves leave room for
 * save.stuck and save.recovered), the same error message from the same place once, and strings
 * cut to 1 KB.
 */

const ENDPOINT = '/api/log';
const MAX_EVENTS = 20;
const MAX_OF_A_KIND = 10;
const MAX_STRING = 1024;
// What /api/log accepts in one request, with room to spare
const MAX_BATCH_BYTES = 15 * 1024;
const SEND_EVERY_MS = 10_000;
// Not an error: the browser postponed a resize notification by a frame. Browsers report it as one
const IGNORED = /^(Uncaught )?ResizeObserver loop/;

let started = false;
let accepted = 0;
const kinds = new Map<string, number>();
const seen = new Set<string>();
let batch: ClientEvent[] = [];

function cut(value: unknown): unknown {
  return typeof value === 'string' && value.length > MAX_STRING ? value.slice(0, MAX_STRING) : value;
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

function post(events: ClientEvent[]): void {
  const body = JSON.stringify({ events });
  const beacon = () => {
    try {
      navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }));
    } catch {
      // Nothing else to try: the events are lost
    }
  };
  try {
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // A browser without keepalive fetch
    beacon();
  }
}

/** Sends what is waiting, in requests under the size /api/log accepts */
function send(): void {
  let part: ClientEvent[] = [];
  let size = 0;
  for (const event of batch) {
    const bytes = new Blob([JSON.stringify(event)]).size + 1;
    if (part.length && size + bytes > MAX_BATCH_BYTES) {
      post(part);
      part = [];
      size = 0;
    }
    part.push(event);
    size += bytes;
  }
  batch = [];
  if (part.length) post(part);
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
    if (batch.length) send();
  }, SEND_EVERY_MS);
  const sendNow = () => {
    if (batch.length) send();
  };
  window.addEventListener('pagehide', sendNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendNow();
  });
}
