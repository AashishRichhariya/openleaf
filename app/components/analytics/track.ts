/*
 * Umami custom events: the only code that calls window.umami.track. What visitors do (the first edit
 * of a document, the features they use, the links they follow), never what they write: an event
 * carries its name, the page's path and at most the properties listed where it is sent, all fixed
 * values. Umami Cloud's free plan counts each event and each property against 100K a month, so a tab
 * sends at most MAX_OF_A_KIND events of one kind and MAX_EVENTS in all, and the once-per rules keep
 * the rest to one per document.
 *
 * Nothing waits for it. An event is sent SEND_AFTER_MS after it happened, once the browser is idle
 * (requestIdleCallback, or a timeout where there is none, as on Safari): never inside the keystroke
 * or click that caused it, nor during the navigation or drawing it started (a slow tracker measured
 * 200 ms more on the address form's navigation when sent at the next idle moment). It is never
 * awaited; the tracker sends with a keepalive fetch. Nor is it ever sent while the page handles an
 * event: Firefox can run timers inside a click (window.open), so a send that finds one in progress
 * tries again a moment later. When the page is hidden, what is waiting goes right after, outside that
 * moment; nothing is sent as the page is left (pagehide), as leaving must not wait either: an event
 * from the last second or so before a tab closes may be lost, as the owner agreed (no latency first).
 * The path is taken when the event happens, so a send that comes after a client-side navigation still
 * names the page where it happened. Events
 * from before the tracker has loaded wait for it, for QUEUE_WAIT_MS at most: a visitor who lands on a
 * new document can start typing first. Without a tracker (blocked, or no Umami configured, as in
 * development and the e2e build), they are dropped then.
 *
 * No imports, on purpose: the e2e suite runs this very module in a page of its own
 * (app/umami-events.spec.ts) for the rules the app can't reach.
 */

/** At most this many events of one kind in a tab */
export const MAX_OF_A_KIND = 20;
/** At most this many events in all in a tab */
export const MAX_EVENTS = 100;
/** Events from before the tracker loaded wait this long for it, then are dropped */
export const QUEUE_WAIT_MS = 15_000;
const QUEUE_CHECK_MS = 500;
/** A send that finds an event being handled tries again this much later */
const BUSY_RETRY_MS = 50;
/** Sends wait this long, so that they never compete with what the action started */
export const SEND_AFTER_MS = 1000;
/** An idle callback runs by then even if the page stays busy */
const IDLE_TIMEOUT_MS = 2000;
const ONCE_PREFIX = 'openleaf.umami:';

export type EventData = Record<string, string>;

interface Pending {
  name: string;
  url: string;
  data?: EventData;
}

interface UmamiProps {
  [key: string]: unknown;
}

interface Umami {
  track: (props: (props: UmamiProps) => UmamiProps) => unknown;
}

let total = 0;
const kinds = new Map<string, number>();
const queue: Pending[] = [];
let scheduled = false;
let waitingSince = 0;
let flushOnHidden = false;
/** Where sessionStorage throws */
const onceInMemory = new Map<string, number>();

function umami(): Umami | null {
  const candidate = (window as unknown as { umami?: Partial<Umami> }).umami;
  return candidate && typeof candidate.track === 'function' ? candidate as Umami : null;
}

function send({ name, url, data }: Pending, tracker: Umami): void {
  try {
    const result = tracker.track((props) => ({ ...props, url, name, ...(data ? { data } : {}) }));
    // The tracker's own promise never rejects, but a replaced one might
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).then(undefined, () => undefined);
    }
  } catch {
    // Analytics never breaks the page
  }
}

function drain(): void {
  scheduled = false;
  if (!queue.length) return;
  // Inside an event's handling (window.event is set then, in every browser)
  if (window.event) {
    scheduled = true;
    setTimeout(drain, BUSY_RETRY_MS);
    return;
  }
  const tracker = umami();
  if (!tracker) {
    if (Date.now() - waitingSince >= QUEUE_WAIT_MS) {
      queue.length = 0;
      return;
    }
    scheduled = true;
    setTimeout(drain, QUEUE_CHECK_MS);
    return;
  }
  for (const event of queue.splice(0)) send(event, tracker);
}

function later(callback: () => void): void {
  setTimeout(() => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
    } else {
      setTimeout(callback, 0);
    }
  }, SEND_AFTER_MS);
}

/**
 * A hidden page may be closed without warning, mostly on phones: what is waiting goes right after it
 * is hidden, outside that moment (a tab is hidden while another opens in front of it)
 */
function watchHidden(): void {
  if (flushOnHidden) return;
  flushOnHidden = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    setTimeout(() => {
      try {
        if (queue.length && umami()) drain();
      } catch {
        // Analytics never breaks the page
      }
    }, 0);
  });
}

/**
 * Sends a custom event to Umami, later, with the page's path as it is now. Never throws, never
 * waits, and does nothing over the caps.
 */
export function track(name: string, data?: EventData): void {
  try {
    if (typeof window === 'undefined') return;
    const ofKind = kinds.get(name) ?? 0;
    if (total >= MAX_EVENTS || ofKind >= MAX_OF_A_KIND) return;
    total += 1;
    kinds.set(name, ofKind + 1);
    if (!queue.length) waitingSince = Date.now();
    queue.push({ name, url: window.location.origin + window.location.pathname, data });
    watchHidden();
    if (scheduled) return;
    scheduled = true;
    later(drain);
  } catch {
    // Analytics never breaks the page
  }
}

function onceKey(parts: string[]): string {
  return ONCE_PREFIX + parts.join(':');
}

/**
 * When the thing named by `parts` (an event, a document, a kind) first happened in this tab, or
 * null. Kept in sessionStorage, so that a reload doesn't count it again.
 */
export function happenedAt(parts: string[]): number | null {
  const key = onceKey(parts);
  try {
    const stored = window.sessionStorage.getItem(key);
    if (stored !== null) return Number(stored) || 0;
  } catch {
    // Storage can be refused (private modes, sandboxed frames): memory then
  }
  return onceInMemory.get(key) ?? null;
}

/**
 * True the first time it is called for `parts` in this tab (reloads included), false after: for
 * events sent once per document or kind. Records when.
 */
export function firstTime(parts: string[]): boolean {
  try {
    if (happenedAt(parts) !== null) return false;
    const key = onceKey(parts);
    const now = Date.now();
    onceInMemory.set(key, now);
    try {
      window.sessionStorage.setItem(key, String(now));
    } catch {
      // Kept in memory
    }
    return true;
  } catch {
    return false;
  }
}
