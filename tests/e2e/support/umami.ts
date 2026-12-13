/*
 * Umami in the e2e suite. The e2e build has no Umami (docker/inner.sh leaves both variables empty), so
 * tests add the real tracker to the page themselves (a copy in fixtures/umami-script.js), with the
 * attributes app/layout.tsx gives it, and catch what it sends. Nothing leaves the machine: the script
 * is served from a .invalid host, and every send is answered here.
 */
import fs from 'node:fs';
import path from 'node:path';

import { expect } from '@playwright/test';

import { BEFORE_SEND } from '../../../app/components/analytics/umami';

import type { Page, Route } from '@playwright/test';

export const TRACKER_URL = 'https://umami.e2e.invalid/script.js';
/** Where the tracker sends without data-host-url */
export const SEND_URL = 'https://gateway.umami.is/api/send';
export const WEBSITE_ID = 'e2e-website';
export const TRACKER = fs.readFileSync(path.join(__dirname, '../fixtures/umami-script.js'), 'utf8');

export interface Payload {
  website?: string;
  url: string;
  referrer?: string;
  title?: string;
  hostname?: string;
  /** Set on events, absent on pageviews */
  name?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface Sent {
  type: string;
  payload: Payload;
  /** The request's body as sent */
  body: string;
}

export interface Tracker {
  /** Every request the tracker made, in order */
  sent: Sent[];
  /** Every pageview the tracker sent (events have a name, pageviews don't) */
  pageviews: Payload[];
  /** Every custom event, in order */
  events: Payload[];
}

export interface TrackerOptions {
  /**
   * Which loads first: 'app' holds the tracker until the address is clean; 'tracker' runs it inline
   * while the page loads, and holds the app's code until it has sent its first pageview.
   */
  first?: 'app' | 'tracker' | 'any';
  /** How the send is answered: at once, never, or refused (Umami blocked) */
  answer?: 'ok' | 'never' | 'abort';
}

/**
 * Adds Umami's tracker to every page the test opens, in <head> as soon as it exists, and records
 * what it sends.
 */
export async function withTracker(page: Page, options: TrackerOptions = {}): Promise<Tracker> {
  const { first = 'any', answer = 'ok' } = options;
  const tracker: Tracker = { sent: [], pageviews: [], events: [] };
  let sentOne: () => void = () => undefined;
  const firstSent = new Promise<void>((resolve) => { sentOne = resolve; });
  const hanging: Route[] = [];
  await page.route(SEND_URL, async (route) => {
    const body = route.request().postData() ?? '';
    const { type, payload } = JSON.parse(body) as { type: string; payload: Payload };
    tracker.sent.push({ type, payload, body });
    if (type === 'event' && payload.name === undefined) tracker.pageviews.push(payload);
    if (type === 'event' && payload.name !== undefined) tracker.events.push(payload);
    sentOne();
    if (answer === 'never') {
      // Held until the page goes; the browser gives up on it then
      hanging.push(route);
      return;
    }
    if (answer === 'abort') {
      await route.abort('blockedbyclient');
      return;
    }
    await route.fulfill({ contentType: 'application/json', body: '{}' });
  });
  await page.route(TRACKER_URL, async (route) => {
    if (first === 'app') await expect.poll(() => page.url(), { timeout: 15000 }).not.toContain('?');
    await route.fulfill({ contentType: 'text/javascript', body: TRACKER });
  });
  if (first === 'tracker') {
    await page.route(/\/_next\/static\/chunks\/.*\.js$/, async (route) => {
      await firstSent;
      await route.continue();
    });
  }
  await page.addInitScript(({ src, code, beforeSend, website }) => {
    const add = () => {
      const script = document.createElement('script');
      // Inline, it runs at once, while the page is still loading; from a URL, when the route answers
      if (code) script.textContent = code;
      else script.src = src;
      script.dataset.websiteId = website;
      script.dataset.beforeSend = beforeSend;
      document.head.appendChild(script);
    };
    // Init scripts run before the document has any element: add it as soon as <head> exists
    if (document.head) add();
    else {
      const observer = new MutationObserver(() => {
        if (!document.head) return;
        observer.disconnect();
        add();
      });
      observer.observe(document, { childList: true, subtree: true });
    }
  }, { src: TRACKER_URL, code: first === 'tracker' ? TRACKER : '', beforeSend: BEFORE_SEND, website: WEBSITE_ID });
  return tracker;
}

/** Waits until nothing more is sent: the tracker sends a pageview 300 ms after the address changes */
export async function settled(tracker: Tracker, count: number): Promise<void> {
  await expect.poll(() => tracker.pageviews.length).toBeGreaterThanOrEqual(count);
  await new Promise((resolve) => setTimeout(resolve, 1500));
}

/** Waits until the tracker is loaded in the page */
export async function trackerReady(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => typeof (window as { umami?: unknown }).umami)).toBe('object');
}
