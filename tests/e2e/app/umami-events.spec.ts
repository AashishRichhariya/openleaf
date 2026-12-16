/*
 * Umami: what openleaf sends it. Pageviews come from Umami's tracker itself (their address as it
 * arrived: clean-addresses.spec.ts); custom events (0.9.0) from analytics/track.ts and the navbar's
 * data-umami-event attributes. These tests run the same copy of the real tracker (support/umami.ts)
 * and catch every request it makes; nothing leaves the machine.
 *
 * Events are sent a second later, when the browser is idle, so a test that expects none waits QUIET
 * first.
 */
import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { infoLinkTarget } from '../../../app/components/analytics/infoLinks';
import { MAX_EVENTS, MAX_OF_A_KIND, QUEUE_WAIT_MS } from '../../../app/components/analytics/track';
import { BEFORE_SEND } from '../../../app/components/analytics/umami';
import { newSlug, storedText } from '../support/db';
import { code, doc, equation, li, list, p, table } from '../support/doc';
import { Editor } from '../support/editor';
import { ENV, isLoopback } from '../support/env';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';
import { Payload, Tracker, trackerReady, TRACKER_URL, WEBSITE_ID, withTracker } from '../support/umami';

import type { Browser, BrowserContext, Page, Request } from '@playwright/test';

const TAGS = 'utm_source=reddit&utm_medium=paid&utm_campaign=launch-1';

/** Every request that looks like analytics: the tracker, or a send */
function watchAnalytics(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request: Request) => {
    if (/umami|\/api\/send/i.test(request.url())) seen.push(request.url());
  });
  return seen;
}

// Today's behavior -------------------------------------------------------------------------------

test('umami: with the variables empty (the e2e build), no tracker loads and nothing is sent',
  async ({ ed, page, external, problems }) => {
    const analytics = watchAnalytics(page);
    for (const path of [`/${newSlug()}?${TAGS}`, '/info', '/humans.txt']) {
      await page.goto(path);
      if (path.includes('?')) {
        await ed.ready();
        await ed.type('typed without analytics');
      }
      await expect.poll(() => page.url()).not.toContain('?');
      expect(await page.evaluate(() => typeof (window as { umami?: unknown }).umami)).toBe('undefined');
    }
    await page.waitForTimeout(1500);
    expect(analytics).toEqual([]);
    expect(external.filter((url) => /umami/i.test(url))).toEqual([]);
    // Chromium logs the 404 page's own status, which it is by design
    expect(problems.filter((problem) => !problem.includes('status of 404'))).toEqual([]);
  });

test('umami: the script tag has exactly the attributes layout.tsx gives it, and no host', async ({ page }) => {
  for (const path of [`/${newSlug()}`, '/info', '/humans.txt']) {
    await page.goto(path);
    const script = page.locator('script#umami-analytics');
    await expect(script).toHaveCount(1);
    const attributes = await script.evaluate((element) => Object.fromEntries(
      element.getAttributeNames().map((name) => [name, element.getAttribute(name)]),
    ));
    // The e2e build's variables are empty; production has its website id and script URL in them
    expect(attributes, path).toEqual({
      id: 'umami-analytics',
      'data-website-id': '',
      'data-before-send': BEFORE_SEND,
      defer: '',
      'data-nscript': 'afterInteractive',
      // Next.js renders the empty variable as it is; a browser fetches nothing for an empty src
      src: '',
    });
  }
});

// Helpers ------------------------------------------------------------------------------------------

/** Long enough for a send: track.ts waits 1 s, then for an idle moment (2 s at most) */
const QUIET = 3500;
/** UsageEventsPlugin's LONG_SESSION_MS */
const FIVE_MINUTES = 5 * 60_000;

interface Event {
  name?: string;
  data?: Record<string, unknown>;
  /** The path, relative to the page's origin */
  url: string;
  website?: string;
}

/** The custom events sent, as they read in a report */
function events(tracker: Tracker): Event[] {
  return tracker.events.map((event: Payload) => {
    const url = new URL(event.url);
    const where = url.pathname + url.search + url.hash;
    return { name: event.name, data: event.data, url: where, website: event.website };
  });
}

const names = (tracker: Tracker) => tracker.events.map((event) => event.name);

/** Waits for `count` events, then long enough for any more to come */
async function sentEvents(tracker: Tracker, count: number): Promise<Event[]> {
  await expect.poll(() => tracker.events.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(count);
  await new Promise((done) => setTimeout(done, QUIET));
  return events(tracker);
}

const quiet = () => new Promise((done) => setTimeout(done, QUIET));

const event = (name: string, url: string, data?: Record<string, unknown>): Event => ({
  name, data, url, website: WEBSITE_ID,
});

/**
 * Opens a new document without waiting for the page's load event, which a held tracker holds (and
 * with it, in WebKit, document.fonts.ready, which ed.ready() waits for): only for the editor.
 */
async function openWhileTrackerHeld(ed: Editor, page: Page): Promise<void> {
  ed.slug = newSlug();
  await page.goto(`/${ed.slug}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const root = document.querySelector('.editor-input') as (Element & { __lexicalEditor?: unknown }) | null;
    return !!root?.__lexicalEditor && document.activeElement === root;
  }, undefined, { timeout: 30_000 });
  await ed.settle();
}

/** A writable document with the tracker, ready */
async function openWithTracker(ed: Editor, page: Page, options: Parameters<Editor['open']>[0] = {}) {
  const tracker = await withTracker(page);
  await ed.open(options);
  await trackerReady(page);
  return tracker;
}

const addressInput = (page: Page) => page.locator('.address-form-input');

async function openAddressForm(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(addressInput(page)).toBeVisible();
  // React has the form once the example names move
  await expect(page.locator('.address-form-example')).toBeVisible();
}

/** Opens a page with the address form, typing `name` (or nothing) and Enter */
async function submitAddress(page: Page, name: string): Promise<void> {
  await addressInput(page).click();
  if (name) await page.keyboard.type(name, { delay: 10 });
  await page.keyboard.press('Enter');
}

/** The info page's content links, in order, as its HTML has them */
async function infoLinks(page: Page): Promise<string[]> {
  return page.locator('.editor-input a[href]').evaluateAll(
    (links) => links.map((link) => link.getAttribute('href') ?? ''),
  );
}

// Scenarios: what visitors do, and the events it sends --------------------------------------------

/** The events of a scenario, without what changes from run to run (the slug) */
function sequence(tracker: Tracker, slug: string): string {
  return JSON.stringify(events(tracker).map((sent) => ({ ...sent, url: sent.url.replace(slug, '<slug>') })), null, 1);
}

scenario('umami: an ad visitor lands on the info page, opens a page with the form, and writes past 5 minutes',
  async (ed) => {
    const { page } = ed;
    await page.clock.install();
    const tracker = await withTracker(page);
    const slug = newSlug();
    await openAddressForm(page, `/info?${TAGS}`);
    await trackerReady(page);
    await submitAddress(page, slug);
    await page.waitForURL(`**/${slug}`);
    ed.slug = slug;
    await ed.ready();
    await ed.root.click();
    await ed.type('my first notes');
    await expect.poll(() => tracker.events.length).toBe(2);
    await page.clock.fastForward(FIVE_MINUTES);
    await ed.type(' and more');
    await expect.poll(() => tracker.events.length).toBe(3);
    await page.clock.fastForward(FIVE_MINUTES);
    await ed.type(' and more');
    await quiet();
    return sequence(tracker, slug);
  });

scenario('umami: a writer uses each feature once, then again', async (ed) => {
  const { page } = ed;
  const tracker = await withTracker(page);
  await page.reload();
  await ed.ready();
  await trackerReady(page);
  for (let round = 0; round < 2; round += 1) {
    await ed.pick('display');
    await ed.type('a+b');
    await ed.enter();
    await ed.type('$x$ ');
    await ed.enter();
    await ed.pick('2x2');
    await ed.press('ArrowDown', 3);
    await ed.type('[] task');
    await ed.enter(2);
    await ed.type('```');
    await ed.type('code');
    await ed.press('ArrowDown', 2);
    await ed.enter();
  }
  await quiet();
  return sequence(tracker, ed.slug);
});

scenario('umami: a visitor on a 404 page opens a random page', async (ed) => {
  const { page } = ed;
  const tracker = await withTracker(page);
  await openAddressForm(page, '/humans.txt');
  await trackerReady(page);
  await submitAddress(page, '');
  await page.waitForURL(/\/[a-z]+(-[a-z]+)+$/);
  ed.slug = new URL(page.url()).pathname.slice(1);
  await ed.ready();
  await quiet();
  return sequence(tracker, ed.slug);
}, { persist: false });

// The helper (analytics/track.ts) --------------------------------------------------------------------

test('track: an event names the page where it happened, even when sent after a client-side navigation',
  async ({ page }) => {
    const tracker = await withTracker(page);
    const slug = newSlug();
    await openAddressForm(page, '/info');
    await trackerReady(page);
    await submitAddress(page, slug);
    await page.waitForURL(`**/${slug}`);
    const [sent] = await sentEvents(tracker, 1);
    // The form is on /info; the send came once the document's page was showing
    expect(sent).toEqual(event('address-open', '/info', { page: 'info', how: 'typed' }));
    expect(new URL(page.url()).pathname).toBe(`/${slug}`);
  });

test('track: events are sent later, never inside the key press, click or submit that caused them',
  async ({ ed, page }) => {
    const tracker = await openWithTracker(ed, page);
    // Each call to umami.track, with whether an event was being handled then
    await page.evaluate(() => {
      type Umami = { track: (...args: unknown[]) => unknown };
      const { umami } = window as unknown as { umami: Umami };
      const original = umami.track;
      const calls: Array<string | null> = [];
      (window as unknown as { trackCalls: typeof calls }).trackCalls = calls;
      umami.track = (...args) => {
        calls.push(window.event ? window.event.type : null);
        return original.apply(umami, args);
      };
    });
    await ed.type('first ');
    await ed.type('/');
    await ed.press('Escape');
    await ed.enter();
    await ed.pick('2x2');
    expect(await sentEvents(tracker, 3)).toHaveLength(3);
    expect(await page.evaluate(() => (window as unknown as { trackCalls: unknown[] }).trackCalls))
      .toEqual([null, null, null]);
  });

test('track: a call to the real tracker takes a few milliseconds at most', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page);
  await page.evaluate(() => {
    const { umami } = window as unknown as { umami: { track: (...args: unknown[]) => unknown } };
    const original = umami.track;
    const durations: number[] = [];
    (window as unknown as { trackDurations: number[] }).trackDurations = durations;
    umami.track = (...args) => {
      const start = performance.now();
      const result = original.apply(umami, args);
      durations.push(performance.now() - start);
      return result;
    };
  });
  await ed.type('first ');
  await ed.type('$x$ ');
  await ed.enter();
  await ed.pick('2x2');
  await sentEvents(tracker, 4);
  const durations = await page.evaluate(
    () => (window as unknown as { trackDurations: number[] }).trackDurations,
  );
  console.log(`umami.track, ms: ${JSON.stringify(durations.map((ms) => Math.round(ms * 10) / 10))}`);
  expect(durations.length).toBeGreaterThanOrEqual(4);
  expect(Math.max(...durations)).toBeLessThan(10);
});

test('track: without a tracker, events do nothing, send nothing and log no error', async ({ ed, page, problems }) => {
  const analytics = watchAnalytics(page);
  await ed.open();
  await ed.type('hello');
  await ed.enter();
  await ed.pick('2x2');
  await ed.type('[] item');
  await openAddressForm(page, '/info');
  await submitAddress(page, '');
  await page.waitForURL(/\/[a-z]+(-[a-z]+)+$/);
  await page.waitForTimeout(QUIET);
  expect(analytics).toEqual([]);
  expect(problems).toEqual([]);
});

test('track: events from before the tracker loaded are sent once it has', async ({ ed, page }) => {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const tracker = await withTracker(page);
  // Holds the tracker back, as a slow network would; added last, this route runs before withTracker's
  await page.route(TRACKER_URL, async (route) => {
    await released;
    await route.fallback();
  });
  await openWhileTrackerHeld(ed, page);
  await ed.type('typed before the tracker');
  await page.waitForTimeout(QUIET);
  expect(tracker.events).toEqual([]);
  release();
  await trackerReady(page);
  expect(await sentEvents(tracker, 1)).toEqual([event('first-edit', `/${ed.slug}`, { state: 'new' })]);
});

test(`track: events wait ${QUEUE_WAIT_MS / 1000} s for the tracker, then are dropped`, async ({ ed, page }) => {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.clock.install();
  const tracker = await withTracker(page);
  await page.route(TRACKER_URL, async (route) => {
    await released;
    await route.fallback();
  });
  await openWhileTrackerHeld(ed, page);
  await ed.type('typed before the tracker');
  await page.clock.fastForward(QUEUE_WAIT_MS + 1000);
  // The queue's next check finds no tracker 16 s on, and drops it; only then does the tracker come
  await page.waitForTimeout(QUIET);
  release();
  await trackerReady(page);
  await quiet();
  expect(tracker.events).toEqual([]);
});

test('track: a tracker that throws breaks nothing: typing, saving and navigating work, without errors',
  async ({ ed, page, problems }) => {
    await openWithTracker(ed, page);
    await page.evaluate(() => {
      (window as unknown as { umami: { track: () => never } }).umami.track = () => {
        throw new Error('umami failed');
      };
    });
    await ed.type('still typed');
    await ed.enter();
    await ed.pick('2x2');
    await ed.saved();
    expect(await storedText(ed.slug)).toContain('still typed');
    await openAddressForm(page, '/info');
    await page.evaluate(() => {
      (window as unknown as { umami: { track: () => never } }).umami.track = () => {
        throw new Error('umami failed');
      };
    });
    const slug = newSlug();
    await submitAddress(page, slug);
    await page.waitForURL(`**/${slug}`);
    await page.waitForTimeout(QUIET);
    expect(problems).toEqual([]);
  });

test(`track: a tab sends at most ${MAX_OF_A_KIND} events of a kind (info links clicked 21 times)`,
  async ({ ed, page, context }) => {
    const tracker = await withTracker(page);
    await page.goto('/info');
    await ed.ready();
    await trackerReady(page);
    const link = page.locator('.editor-input a[href*="katex"]').first();
    for (let click = 0; click < MAX_OF_A_KIND + 1; click += 1) {
      const tab = context.waitForEvent('page');
      await link.click();
      await (await tab).close();
    }
    await expect.poll(() => tracker.events.length).toBe(MAX_OF_A_KIND);
    await quiet();
    expect(tracker.events).toHaveLength(MAX_OF_A_KIND);
  });

/**
 * The helper itself, in a page of the app's origin: analytics/track.ts transpiled as it is (it has
 * no imports), with the tracker. For the rules the app can't reach, such as the 101st event in all.
 */
async function trackModule(page: Page): Promise<void> {
  const source = fs.readFileSync(path.join(__dirname, '../../../app/components/analytics/track.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  await page.route('**/__track-module', (route) => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>track</title>',
  }));
  await page.goto('/__track-module');
  await trackerReady(page);
  await page.evaluate(async (code) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    (window as unknown as { track: unknown }).track = await import(url);
  }, outputText);
}

type TrackModule = typeof import('../../../app/components/analytics/track');

test(`track: a tab sends at most ${MAX_EVENTS} events in all, and ${MAX_OF_A_KIND} of a kind`, async ({ page }) => {
  const tracker = await withTracker(page);
  await trackModule(page);
  await page.evaluate(() => {
    const { track } = (window as unknown as { track: TrackModule }).track;
    // The 21st of kind a is dropped by its kind's cap; then b to e make 100 in all, and the 101st
    // (kind f, the first of its kind) is dropped by the total's
    for (let index = 0; index < 21; index += 1) track('kind-a');
    for (const kind of ['b', 'c', 'd', 'e']) {
      for (let index = 0; index < 20; index += 1) track(`kind-${kind}`);
    }
    track('kind-f');
  });
  await expect.poll(() => tracker.events.length).toBe(MAX_EVENTS);
  await quiet();
  const counts: Record<string, number> = {};
  for (const name of names(tracker)) counts[name!] = (counts[name!] ?? 0) + 1;
  expect(counts).toEqual({ 'kind-a': 20, 'kind-b': 20, 'kind-c': 20, 'kind-d': 20, 'kind-e': 20 });
});

test('track: once-per rules last across reloads, per document and kind, and fall back to memory',
  async ({ page }) => {
    await withTracker(page);
    await trackModule(page);
    const firstTimes = () => page.evaluate(() => {
      const { firstTime } = (window as unknown as { track: TrackModule }).track;
      return [
        firstTime(['first-edit', 'doc-a']),
        firstTime(['first-edit', 'doc-a']),
        firstTime(['first-edit', 'doc-b']),
        firstTime(['feature-use', 'doc-a', 'table']),
        firstTime(['feature-use', 'doc-a', 'code']),
      ];
    });
    expect(await firstTimes()).toEqual([true, false, true, true, true]);
    await page.reload();
    await trackModule(page);
    expect(await firstTimes()).toEqual([false, false, false, false, false]);
    // Storage refused (a fresh page, then storage made to throw): memory keeps the rule for the page
    await page.evaluate(() => sessionStorage.clear());
    await trackModule(page);
    await page.evaluate(() => {
      Storage.prototype.getItem = () => { throw new Error('refused'); };
      Storage.prototype.setItem = () => { throw new Error('refused'); };
    });
    // Without memory, each call would say true: the second call for doc-a says false
    expect(await firstTimes()).toEqual([true, false, true, true, true]);
  });

test('track: leaving the page never calls the tracker on the way out (what waits may be lost)', async ({ ed, page }) => {
  await openWithTracker(ed, page);
  // Each call to umami.track, with the event being handled, kept where the next page can read it
  await page.evaluate(() => {
    const { umami } = window as unknown as { umami: { track: (...args: unknown[]) => unknown } };
    const original = umami.track;
    umami.track = (...args) => {
      const when = window.event ? window.event.type : 'later';
      localStorage.setItem('trackCalls', `${localStorage.getItem('trackCalls') ?? ''}${when};`);
      return original.apply(umami, args);
    };
  });
  await ed.type('x');
  // Within the second a send waits: leaving must not wait for Umami, so first-edit goes unsent
  await page.goto('/humans.txt');
  expect(await page.evaluate(() => localStorage.getItem('trackCalls'))).toBeNull();
});

test('track: a page hidden (another tab in front, or the phone locked) sends what is waiting right after',
  async ({ ed, page }) => {
    const tracker = await openWithTracker(ed, page);
    // Nothing is sent before the second is up, unless the page is hidden
    await page.keyboard.type('x');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Sent long before the second it would otherwise wait, then the idle moment
    await expect.poll(() => names(tracker), { timeout: 700 }).toContain('first-edit');
  });

test('track: without requestIdleCallback (Safari), events are still sent later, never at once', async ({ page }) => {
  const tracker = await withTracker(page);
  await trackModule(page);
  const sentAtOnce = await page.evaluate(() => {
    delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback;
    const { umami } = window as unknown as { umami: { track: (...args: unknown[]) => unknown } };
    let calls = 0;
    const original = umami.track;
    umami.track = (...args) => {
      calls += 1;
      return original.apply(umami, args);
    };
    (window as unknown as { track: TrackModule }).track.track('safari-event');
    return calls;
  });
  expect(sentAtOnce).toBe(0);
  await expect.poll(() => names(tracker)).toEqual(['safari-event']);
});

// first-edit -------------------------------------------------------------------------------------------

test('first-edit: the first change to a new document, once, with state new', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page);
  await page.waitForTimeout(QUIET);
  // Opening it sends nothing
  expect(tracker.events).toEqual([]);
  await ed.type('a');
  await ed.type('bc');
  await ed.enter();
  await ed.type('more');
  expect(await sentEvents(tracker, 1)).toEqual([event('first-edit', `/${ed.slug}`, { state: 'new' })]);
});

test('first-edit: a document that had content when opened sends state existing', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('already here')) });
  await ed.caretAfter('already here');
  await ed.type(' and more');
  expect(await sentEvents(tracker, 1)).toEqual([event('first-edit', `/${ed.slug}`, { state: 'existing' })]);
});

test('first-edit: a document saved empty counts as new', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('   ')) });
  await ed.root.click();
  await ed.type('x');
  expect(await sentEvents(tracker, 1)).toEqual([event('first-edit', `/${ed.slug}`, { state: 'new' })]);
});

test('first-edit: deleting is an edit too', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('remove me')) });
  await ed.caretAfter('remove me');
  await ed.press('Backspace');
  expect(await sentEvents(tracker, 1)).toEqual([event('first-edit', `/${ed.slug}`, { state: 'existing' })]);
});

test('first-edit: once per document in a tab, reloads included; another document has its own',
  async ({ ed, page }) => {
    const tracker = await openWithTracker(ed, page);
    await ed.type('one');
    await sentEvents(tracker, 1);
    await ed.reload();
    await trackerReady(page);
    await ed.root.click();
    await ed.type(' two');
    const first = ed.slug;
    await ed.open();
    await trackerReady(page);
    await ed.type('other');
    expect(await sentEvents(tracker, 2)).toEqual([
      event('first-edit', `/${first}`, { state: 'new' }),
      event('first-edit', `/${ed.slug}`, { state: 'new' }),
    ]);
  });

test('first-edit: opening documents with code, equations, tables and lists sends nothing', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, {
    content: doc(
      p('text ', equation('x^2'), ' more'),
      // Linked as the document opens (Lexical's autolink)
      p('see https://example.com and www.example.org'),
      equation('\\sum_i i', false),
      code('const a = 1;\nlet b = 2;', 'javascript'),
      code('plain', null),
      table([['a', 'b'], ['c', 'd']]),
      list('check', li(1, 'task')),
    ),
  });
  await quiet();
  await ed.reload();
  await trackerReady(page);
  await quiet();
  expect(tracker.events).toEqual([]);
});

test('first-edit: typing on the info page (read-only) sends nothing', async ({ ed, page }) => {
  const tracker = await withTracker(page);
  await page.goto('/info');
  await ed.ready();
  await trackerReady(page);
  await ed.root.click();
  await ed.type('typed on the info page ');
  await ed.type('/');
  await ed.press('Escape');
  await ed.enter();
  await ed.pick('2x2');
  await quiet();
  expect(tracker.events).toEqual([]);
});

test('first-edit: a locked document (read-only) sends nothing', async ({ ed, page }) => {
  const tracker = await withTracker(page);
  await ed.open({ content: doc(p('locked')), row: { read_only: true } });
  await trackerReady(page);
  await ed.caretAfter('locked');
  await ed.type(' typed');
  await quiet();
  expect(tracker.events).toEqual([]);
});

test('first-edit: an edit recovered from a crashed tab, merged on opening, sends nothing', async ({ ed, page, context }) => {
  await context.addInitScript(() => {
    for (const type of ['pagehide', 'visibilitychange', 'beforeunload', 'unload']) {
      window.addEventListener(type, (event) => {
        const { crashing } = window as unknown as { crashing?: boolean };
        if (crashing) event.stopImmediatePropagation();
      }, true);
    }
  });
  await ed.open({ content: doc(p('kept')) });
  await page.route('**/api/documents', (route) => (
    route.request().method() === 'POST' ? route.abort('connectionrefused') : route.fallback()));
  await ed.caretAfter('kept');
  await ed.enter();
  await ed.pick('2x2');
  await ed.type('cell');
  await page.waitForTimeout(3000);
  await page.evaluate(() => { (window as unknown as { crashing?: boolean }).crashing = true; });
  await page.close();

  const reopened = new Editor(await context.newPage());
  const tracker = await withTracker(reopened.page);
  await reopened.open({ slug: ed.slug });
  await expect(reopened.root).toContainText('cell');
  await trackerReady(reopened.page);
  await expect.poll(() => storedText(ed.slug), { timeout: 8000 }).toContain('cell');
  await quiet();
  expect(tracker.events).toEqual([]);
});

test('first-edit: content merged from another tab (a conflict) sends no event of its own', async ({ ed, page }) => {
  const trackerA = await openWithTracker(ed, page, { content: doc(p('shared')) });
  const b = new Editor(await page.context().newPage());
  const trackerB = await withTracker(b.page);
  await b.open({ slug: ed.slug });
  await trackerReady(b.page);
  // B writes first, so its first edit is already sent
  await b.page.bringToFront();
  await b.caretAfter('shared');
  await b.type(' by B');
  await b.saved();
  // A adds a table and a check list, and saves
  await page.bringToFront();
  await ed.caretAfter('shared');
  await ed.type(' by A');
  await ed.enter();
  await ed.pick('2x2');
  await ed.press('ArrowDown', 3);
  await ed.type('[] from A');
  await expect.poll(() => storedText(ed.slug), { timeout: 12_000 }).toContain('from A');
  // B writes again: its save merges A's table in
  await b.page.bringToFront();
  await b.caretAfter('by B');
  await b.type(' again');
  await expect(b.root.locator('table')).toHaveCount(1, { timeout: 12_000 });
  await expect(b.root).toContainText('from A');
  await quiet();
  expect(names(trackerB)).toEqual(['first-edit']);
  expect(events(trackerA).filter((one) => one.name === 'feature-use').map((one) => one.data?.kind).sort())
    .toEqual(['checklist', 'slash-menu', 'table']);
});

// long-session ---------------------------------------------------------------------------------------

test('long-session: an edit 4:59 after the first sends nothing; at 5:00, once', async ({ ed, page }) => {
  await page.clock.install();
  const tracker = await openWithTracker(ed, page);
  await ed.type('a');
  await sentEvents(tracker, 1);
  // The first edit's time, then 4:59 later (minus the time the test took since)
  const since = await page.evaluate(() => Number(sessionStorage.getItem(
    Object.keys(sessionStorage).find((key) => key.includes('first-edit'))!,
  )));
  const now = await page.evaluate(() => Date.now());
  await page.clock.fastForward(FIVE_MINUTES - 1000 - (now - since));
  await ed.type('b');
  await quiet();
  expect(names(tracker)).toEqual(['first-edit']);
  await page.clock.fastForward(1000);
  await ed.type('c');
  await ed.type('d');
  await page.clock.fastForward(FIVE_MINUTES);
  await ed.type('e');
  expect(await sentEvents(tracker, 2)).toEqual([
    event('first-edit', `/${ed.slug}`, { state: 'new' }),
    event('long-session', `/${ed.slug}`),
  ]);
});

test('long-session: no edit, no event, however long the page stays open', async ({ ed, page }) => {
  await page.clock.install();
  const tracker = await openWithTracker(ed, page);
  await ed.type('a');
  await sentEvents(tracker, 1);
  await page.clock.fastForward(3 * FIVE_MINUTES);
  await quiet();
  expect(names(tracker)).toEqual(['first-edit']);
});

test('long-session: counts from the first edit, across a reload', async ({ ed, page }) => {
  await page.clock.install();
  const tracker = await openWithTracker(ed, page);
  await ed.type('a');
  await sentEvents(tracker, 1);
  await page.clock.fastForward(FIVE_MINUTES);
  await ed.reload();
  await trackerReady(page);
  await quiet();
  expect(names(tracker)).toEqual(['first-edit']);
  // The first edit after the reload is 5 minutes after the first: the session is long
  await ed.root.click();
  await ed.type('b');
  expect(await sentEvents(tracker, 2)).toEqual([
    event('first-edit', `/${ed.slug}`, { state: 'new' }),
    event('long-session', `/${ed.slug}`),
  ]);
});

// feature-use ----------------------------------------------------------------------------------------

/** Every way a user adds each feature: [kind, path, steps] */
const PATHS: Array<[string, string, (ed: Editor) => Promise<void>]> = [
  ['equation', 'slash menu', async (ed) => { await ed.pick('display'); await ed.type('a+b'); await ed.enter(); }],
  ['equation', 'markdown $$', async (ed) => { await ed.type('$$x^2$$'); }],
  ['inline-equation', 'slash menu', async (ed) => { await ed.pick('inline'); await ed.type('a'); await ed.enter(); }],
  ['inline-equation', 'markdown $', async (ed) => { await ed.type('$x$'); }],
  ['table', 'slash menu size', async (ed) => { await ed.pick('2x2'); }],
  ['table', 'slash menu widget', async (ed) => {
    await ed.pick('table');
    await ed.type('2');
    await ed.press('Tab');
    await ed.type('3');
    await ed.enter();
  }],
  ['table', 'paste', async (ed) => {
    await ed.paste({ 'text/html': '<table><tr><td>a</td><td>b</td></tr></table>', 'text/plain': 'a\tb' });
  }],
  ['code', 'slash menu', async (ed) => { await ed.pick('codeblock'); }],
  ['code', 'markdown ```', async (ed) => { await ed.type('```'); }],
  ['code', 'markdown ```js and space', async (ed) => { await ed.type('```js x'); }],
  ['code', 'paste', async (ed) => {
    await ed.paste({ 'text/html': '<pre><code>let a = 1;</code></pre>', 'text/plain': 'let a = 1;' });
  }],
  ['checklist', 'slash menu', async (ed) => { await ed.pick('check'); }],
  ['checklist', 'markdown []', async (ed) => { await ed.type('[] task'); }],
  ['checklist', 'markdown [ ]', async (ed) => { await ed.type('[ ] task'); }],
  ['checklist', 'markdown [x]', async (ed) => { await ed.type('[x] task'); }],
  ['checklist', 'a bullet list turned into one', async (ed) => {
    await ed.type('- item ');
    await ed.pick('check');
  }],
];

for (const [kind, way, steps] of PATHS) {
  test(`feature-use: ${kind} by ${way}`, async ({ ed, page }) => {
    const tracker = await openWithTracker(ed, page);
    await steps(ed);
    const sent = await sentEvents(tracker, 2);
    const features = sent.filter((one) => one.name === 'feature-use');
    expect(features.filter((one) => one.data?.kind !== 'slash-menu'))
      .toEqual([event('feature-use', `/${ed.slug}`, { kind })]);
    // The slash menu is a feature of its own
    const slash = way.startsWith('slash') || (kind === 'checklist' && way.includes('turned'));
    expect(features.some((one) => one.data?.kind === 'slash-menu')).toBe(slash);
  });
}

test('feature-use: opening the slash menu, once per document', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page);
  await ed.type('/');
  await ed.press('Escape');
  await ed.type(' /');
  await ed.press('Escape');
  expect(await sentEvents(tracker, 2)).toEqual([
    event('first-edit', `/${ed.slug}`, { state: 'new' }),
    event('feature-use', `/${ed.slug}`, { kind: 'slash-menu' }),
  ]);
});

test('feature-use: each kind once per document, reloads included; again in another document', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page);
  // Ends in a new paragraph, after the code block
  const all = async () => {
    await ed.type('$x$ ');
    await ed.enter();
    await ed.pick('2x2');
    await ed.press('ArrowDown', 3);
    await ed.type('```');
    await ed.type('code');
    await ed.press('ArrowDown', 2);
    await ed.enter();
  };
  await all();
  await sentEvents(tracker, 5);
  const first = ed.slug;
  await ed.reload();
  await trackerReady(page);
  await ed.root.click();
  await ed.press('ControlOrMeta+End');
  await all();
  await quiet();
  expect(tracker.events).toHaveLength(5);
  await ed.open();
  await trackerReady(page);
  await all();
  const sent = await sentEvents(tracker, 10);
  const kinds = (slug: string) => sent.filter((one) => one.url === `/${slug}` && one.name === 'feature-use')
    .map((one) => one.data?.kind).sort();
  expect(kinds(first)).toEqual(['code', 'inline-equation', 'slash-menu', 'table']);
  expect(kinds(ed.slug)).toEqual(['code', 'inline-equation', 'slash-menu', 'table']);
});

const CHECK_LIST = doc(list('check', li(1, 'one'), li(2, ''), li(3, 'three')), p('after'));

for (const [what, steps] of [
  ['indenting an item', async (ed: Editor) => { await ed.caretAfter('three'); await ed.press('Tab'); }],
  ['outdenting an item', async (ed: Editor) => {
    await ed.caretAfter('three');
    await ed.press('Tab');
    await ed.press('Shift+Tab');
  }],
  ['Enter on its empty middle item (the list splits)', async (ed: Editor) => {
    await ed.caretAfter('one');
    await ed.press('ArrowDown');
    await ed.enter();
  }],
  ['deleting everything', async (ed: Editor) => {
    await ed.caretAfter('after');
    await ed.selectAll();
    await ed.press('Backspace');
  }],
] as const) {
  test(`feature-use: ${what} in a check list the document had is not adding one`, async ({ ed, page }) => {
    const tracker = await openWithTracker(ed, page, { content: CHECK_LIST });
    await steps(ed);
    expect(await sentEvents(tracker, 1)).toEqual([event('first-edit', `/${ed.slug}`, { state: 'existing' })]);
  });
}

test('feature-use: undoing and redoing is not adding', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('text')) });
  await ed.caretAfter('text');
  await ed.type(' $x$');
  await sentEvents(tracker, 2);
  await ed.pause();
  await ed.undo();
  await ed.redo();
  await quiet();
  expect(names(tracker)).toEqual(['first-edit', 'feature-use']);
});

test('feature-use: loading a document that has every feature sends nothing', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, {
    content: doc(
      p(equation('x')), equation('y', false), table([['a']]), code('c', 'javascript'), list('check', li(1, 'x')),
    ),
  });
  await quiet();
  expect(tracker.events).toEqual([]);
});

// address-open -----------------------------------------------------------------------------------------

for (const [where, path] of [['info', '/info'], ['404', '/humans.txt']] as const) {
  for (const how of ['typed', 'random'] as const) {
    test(`address-open: on the ${where} page, a ${how} name`, async ({ page }) => {
      const tracker = await withTracker(page);
      await openAddressForm(page, path);
      await trackerReady(page);
      const slug = newSlug();
      await submitAddress(page, how === 'typed' ? slug : '');
      await page.waitForURL(how === 'typed' ? `**/${slug}` : /\/[a-z]+(-[a-z]+)+$/);
      expect(await sentEvents(tracker, 1)).toEqual([event('address-open', path, { page: where, how })]);
    });
  }
}

test('address-open: a name the form refuses sends nothing', async ({ page }) => {
  const tracker = await withTracker(page);
  await openAddressForm(page, '/info');
  await trackerReady(page);
  await submitAddress(page, 'a/b');
  await quiet();
  expect(tracker.events).toEqual([]);
});

// info-link --------------------------------------------------------------------------------------------

const INFO_LINKS: Record<string, string> = {
  'https://www.openleaf.xyz': 'home',
  'https://www.openleaf.xyz/anything-you-want': 'example',
  'https://openleaf.xyz': 'home',
  'https://katex.org/docs/supported.html': 'katex',
  'https://github.com/AashishRichhariya/openleaf/releases': 'releases',
  'https://github.com/AashishRichhariya/openleaf/issues': 'issues',
  'https://www.gnu.org/licenses/agpl-3.0.html': 'license',
};

test('info-link: the info page has the 8 links mapped (content/info.json)', async ({ ed, page }) => {
  await page.goto('/info');
  await ed.ready();
  const hrefs = await infoLinks(page);
  expect(hrefs).toHaveLength(8);
  expect(hrefs.map((href) => infoLinkTarget(href))).toEqual(hrefs.map((href) => INFO_LINKS[href.replace(/\/$/, '')]));
});

test('info-link: to comes from the href; unknown openleaf paths are example, other sites other', () => {
  for (const [href, to] of Object.entries(INFO_LINKS)) expect(infoLinkTarget(href), href).toBe(to);
  expect(infoLinkTarget('https://www.openleaf.xyz/')).toBe('home');
  expect(infoLinkTarget('https://OPENLEAF.xyz/Some-Page')).toBe('example');
  expect(infoLinkTarget('https://example.com/openleaf.xyz')).toBe('other');
  expect(infoLinkTarget('mailto:someone@example.com')).toBe('other');
  expect(infoLinkTarget('not a url')).toBe('other');
});

test('info-link: each link sends where it leads, and still opens, unchanged, in a new tab',
  async ({ ed, page, context }) => {
    const tracker = await withTracker(page);
    await page.goto('/info');
    await ed.ready();
    await trackerReady(page);
    const hrefs = await infoLinks(page);
    for (const [index, href] of hrefs.entries()) {
      const tab = context.waitForEvent('page');
      await page.locator('.editor-input a[href]').nth(index).click();
      const opened = await tab;
      await expect.poll(() => opened.url()).toBe(new URL(href).href);
      await opened.close();
      expect(await page.locator('.editor-input a[href]').nth(index).getAttribute('href')).toBe(href);
    }
    // The info page stayed where it was
    expect(new URL(page.url()).pathname).toBe('/info');
    expect(await sentEvents(tracker, 8)).toEqual(hrefs.map((href) => event('info-link', '/info', {
      to: INFO_LINKS[href.replace(/\/$/, '')],
    })));
  });

test('info-link: a middle click counts too; other links on the page do not', async ({ ed, page, context }) => {
  const tracker = await withTracker(page);
  await page.goto('/info');
  await ed.ready();
  await trackerReady(page);
  const tab = context.waitForEvent('page');
  await page.locator('.editor-input a[href*="releases"]').click({ button: 'middle' });
  await (await tab).close();
  // A link outside the content, the navbar's: its own event only
  const navTab = context.waitForEvent('page');
  await page.locator('a[aria-label="How does it work?"]').click();
  await (await navTab).close();
  const sent = await sentEvents(tracker, 2);
  expect(sent).toHaveLength(2);
  expect(sent).toEqual(expect.arrayContaining([
    event('info-link', '/info', { to: 'releases' }),
    event('nav-info', '/info', {}),
  ]));
});

// navbar -------------------------------------------------------------------------------------------------

const NAV = [
  ['nav-logo', '.navbar-logo a'],
  ['nav-info', 'a[aria-label="How does it work?"]'],
  ['nav-github', 'a[aria-label="openleaf on GitHub"]'],
] as const;

test('navbar: its three links carry their event, open a new tab, on every kind of page', async ({ page }) => {
  for (const path of [`/${newSlug()}`, '/info', '/humans.txt']) {
    await page.goto(path);
    for (const [name, selector] of NAV) {
      const link = page.locator(selector);
      await expect(link, `${path} ${name}`).toHaveAttribute('data-umami-event', name);
      await expect(link, `${path} ${name}`).toHaveAttribute('target', '_blank');
    }
    // No other element of the page has one
    await expect(page.locator('[data-umami-event]')).toHaveCount(NAV.length);
  }
});

test('navbar: a click sends its event and still opens the link in a new tab', async ({ ed, page, context }) => {
  const tracker = await openWithTracker(ed, page);
  for (const [, selector] of NAV) {
    const tab = context.waitForEvent('page');
    await page.locator(selector).click();
    const opened = await tab;
    await opened.waitForLoadState('domcontentloaded');
    expect(opened.url()).not.toBe('about:blank');
    await opened.close();
  }
  // The tracker sends what the attributes name, with no properties
  expect(await sentEvents(tracker, 3)).toEqual(NAV.map(([name]) => event(name, `/${ed.slug}`, {})));
});

// save-pdf ---------------------------------------------------------------------------------------------

/**
 * window.print as browsers run it: beforeprint, then afterprint, before it returns (a real one would
 * block the test). `announces: false` is a browser that runs no events around its prints. Each call
 * records which event was being handled then (the button's click), and the page's title.
 */
async function stubPrintIn(page: Page, { announces = true } = {}): Promise<void> {
  await page.evaluate((announce) => {
    const record = window as unknown as { printCalls: Array<string | null> };
    record.printCalls = [];
    window.print = () => {
      record.printCalls.push(window.event ? window.event.type : null);
      if (!announce) return;
      window.dispatchEvent(new Event('beforeprint'));
      window.dispatchEvent(new Event('afterprint'));
    };
  }, announces);
}

const saveButton = (page: Page) => page.locator('nav button.save-pdf-button');

/** What the browser runs around a print it started itself (Ctrl/Cmd+P, its menu) */
const browserPrint = (page: Page) => page.evaluate(() => {
  window.dispatchEvent(new Event('beforeprint'));
  window.dispatchEvent(new Event('afterprint'));
});

test('save-pdf: a print from the button sends how button, once', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('to print')) });
  await stubPrintIn(page);
  await saveButton(page).click();
  expect(await sentEvents(tracker, 1)).toEqual([event('save-pdf', `/${ed.slug}`, { how: 'button' })]);
});

test('save-pdf: a print from the browser (Ctrl/Cmd+P, its menu) sends how browser, once', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('to print')) });
  await ed.root.click();
  await page.keyboard.press('ControlOrMeta+p');
  await browserPrint(page);
  expect(await sentEvents(tracker, 1)).toEqual([event('save-pdf', `/${ed.slug}`, { how: 'browser' })]);
});

test('save-pdf: one event per print, never two: the button\'s, the browser\'s, and one announced twice',
  async ({ ed, page }) => {
    const tracker = await openWithTracker(ed, page, { content: doc(p('to print')) });
    await stubPrintIn(page);
    await saveButton(page).click();
    await browserPrint(page);
    await saveButton(page).click();
    // Announced twice before it ends: still one print
    await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeprint'));
      window.dispatchEvent(new Event('beforeprint'));
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(await sentEvents(tracker, 4)).toEqual(['button', 'browser', 'button', 'browser'].map((how) =>
      event('save-pdf', `/${ed.slug}`, { how })));
  });

test('save-pdf: a browser that runs no print events still counts the button\'s print', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('to print')) });
  await stubPrintIn(page, { announces: false });
  await saveButton(page).click();
  expect(await sentEvents(tracker, 1)).toEqual([event('save-pdf', `/${ed.slug}`, { how: 'button' })]);
});

test('save-pdf: on the info page too, and nothing for printing the 404 page', async ({ ed, page }) => {
  const tracker = await withTracker(page);
  await page.goto('/info');
  await ed.ready();
  await trackerReady(page);
  await stubPrintIn(page);
  await saveButton(page).click();
  expect(await sentEvents(tracker, 1)).toEqual([event('save-pdf', '/info', { how: 'button' })]);
  await openAddressForm(page, '/humans.txt');
  await trackerReady(page);
  await browserPrint(page);
  await quiet();
  expect(names(tracker)).toEqual(['save-pdf']);
});

test(`save-pdf: a tab sends at most ${MAX_OF_A_KIND} (printed ${MAX_OF_A_KIND + 1} times)`, async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page, { content: doc(p('to print')) });
  await stubPrintIn(page);
  for (let i = 0; i <= MAX_OF_A_KIND; i += 1) await saveButton(page).click();
  const sent = await sentEvents(tracker, MAX_OF_A_KIND);
  expect(sent).toHaveLength(MAX_OF_A_KIND);
  expect(new Set(sent.map((one) => one.name))).toEqual(new Set(['save-pdf']));
});

test('save-pdf: with the variables empty (the e2e build), printing sends nothing and logs no error',
  async ({ ed, page, problems }) => {
    const analytics = watchAnalytics(page);
    await ed.open({ content: doc(p('to print')) });
    await stubPrintIn(page);
    await saveButton(page).click();
    await browserPrint(page);
    await quiet();
    expect(analytics).toEqual([]);
    expect(problems).toEqual([]);
  });

test('no latency: the button prints inside its click, and a tracker that busy-waits 200 ms runs outside it',
  async ({ ed, page }) => {
    await withTracker(page);
    await busyTracker(page);
    await ed.open({ content: doc(p('to print')) });
    await trackerReady(page);
    await stubPrintIn(page);
    // How long the click's handlers take, from the first listener to the last
    await page.evaluate(() => {
      const record = window as unknown as { clickMs: number[] };
      record.clickMs = [];
      let start = 0;
      window.addEventListener('click', () => { start = performance.now(); }, true);
      window.addEventListener('click', () => { record.clickMs.push(performance.now() - start); });
    });
    await saveButton(page).click();
    type Calls = Array<string | null>;
    type Recorded = { busyCalls?: Calls; printCalls: Calls; clickMs: number[] };
    const recorded = () => page.evaluate(() => {
      const { busyCalls, printCalls, clickMs } = window as unknown as Recorded;
      return { busyCalls, printCalls, clickMs };
    });
    const busyCount = async () => (await recorded()).busyCalls?.length ?? 0;
    await expect.poll(busyCount, { timeout: 10_000 }).toBe(1);
    const { busyCalls, printCalls, clickMs } = await recorded();
    // window.print() runs in the click, where browsers allow it; the event is sent outside it
    expect(printCalls).toEqual(['click']);
    expect(busyCalls).toEqual([null]);
    expect(clickMs).toHaveLength(1);
    expect(clickMs[0]).toBeLessThan(200);
  });

// Never any content ---------------------------------------------------------------------------------------

test('no content: what is typed or pasted never reaches Umami, in any field', async ({ ed, page }) => {
  const tracker = await openWithTracker(ed, page);
  const typed = 'zqxjv-typed-marker-4417';
  const pasted = 'wkpfm-pasted-marker-9023';
  await ed.type(`${typed} `);
  await ed.type(`$${typed}$ `);
  await ed.paste({ 'text/plain': pasted, 'text/html': `<p>${pasted}</p><table><tr><td>${pasted}</td></tr></table>` });
  await ed.enter();
  await ed.pick('2x2');
  await ed.type(typed);
  await ed.press('ArrowDown', 3);
  await ed.type(`\`\`\`${typed}`);
  await sentEvents(tracker, 4);
  await ed.saved();
  await ed.reload();
  await trackerReady(page);
  await quiet();
  expect(tracker.sent.length).toBeGreaterThan(4);
  for (const { body } of tracker.sent) {
    expect(body).not.toContain(typed);
    expect(body).not.toContain(pasted);
  }
  // Only the properties of section 6, with fixed values
  for (const sent of events(tracker)) {
    expect(Object.keys(sent.data ?? {}).every((key) => ['state', 'kind'].includes(key)), JSON.stringify(sent)).toBe(true);
  }
});

// beforeSend and the first pageview ---------------------------------------------------------------------

test('events pass through before-send unchanged, and the first pageview still has the address as it arrived',
  async ({ ed, page }) => {
    // Every call to before-send, with whether it returned the very payload it got
    await page.addInitScript((name) => {
      const calls: Array<{ type: string; name?: string; same: boolean }> = [];
      (window as unknown as { beforeSendCalls: typeof calls }).beforeSendCalls = calls;
      let wrapped: unknown;
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => wrapped,
        set: (original: (type: string, payload: { name?: string }) => unknown) => {
          wrapped = (type: string, payload: { name?: string }) => {
            const result = original(type, payload);
            calls.push({ type, name: payload.name, same: result === payload });
            return result;
          };
        },
      });
    }, BEFORE_SEND);
    const tracker = await withTracker(page);
    const slug = newSlug();
    await page.goto(`/${slug}?${TAGS}`);
    await ed.ready();
    await ed.type('right away');
    await trackerReady(page);
    await expect.poll(() => tracker.pageviews.length).toBe(1);
    await sentEvents(tracker, 1);
    expect(tracker.pageviews.map((view) => view.url)).toEqual([new URL(`/${slug}?${TAGS}`, page.url()).href]);
    const calls = await page.evaluate(
      () => (window as unknown as { beforeSendCalls: unknown[] }).beforeSendCalls,
    );
    expect(calls).toEqual(expect.arrayContaining([{ type: 'event', name: 'first-edit', same: true }]));
    expect(events(tracker)).toEqual([event('first-edit', `/${slug}`, { state: 'new' })]);
  });

// No latency ---------------------------------------------------------------------------------------------
//
// What "busy 200 ms" can't cover: a tracker that blocks the page for 200 ms at an idle moment would
// delay an unrelated action that comes during it. The real tracker's call takes about a millisecond
// (the test after the scenarios), so these tests check that no action waits for Umami: its own send,
// or one still waiting, never runs in it.
//
// Navigation is timed from the test, from the key press or click to the new page (or tab) being
// there, RUNS times per case, the three cases taking turns (none, hanging, busy, none, ...) so that
// the machine's load weighs on all of them alike. A case with Umami must take no longer than the
// same case without any tracker, plus NAVIGATION_SLACK_MS on the median: a send that waited for
// Umami would add the whole hang (never answered: forever) or the busy-wait (200 ms) to it.

const RUNS = 5;
const CASES = ['none', 'never answers', 'busy 200 ms'] as const;
const NAVIGATION_SLACK_MS = 150;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

type Umami = 'none' | 'never answers' | 'busy 200 ms';

/** A context of its own, per case, that reaches nothing outside the machine (as the suite's own) */
async function isolatedContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL: ENV.baseURL,
    proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost' },
  });
  // Pages' own routes (the tracker's, support/umami.ts) come first; the rest is answered here
  await context.route((url) => !isLoopback(url.href), (route) => route.fulfill({
    contentType: 'text/html', body: '<title>external</title>',
  }));
  return context;
}

/** Makes umami.track hold the page for 200 ms before sending, in every page the test opens */
async function busyTracker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const busy = () => {
      type Umami = { track: (...args: unknown[]) => unknown };
      const { umami } = window as unknown as { umami?: Umami };
      if (!umami) {
        setTimeout(busy, 20);
        return;
      }
      const original = umami.track;
      const calls: Array<string | null> = [];
      (window as unknown as { busyCalls: typeof calls }).busyCalls = calls;
      umami.track = (...args) => {
        calls.push(window.event ? window.event.type : null);
        const until = performance.now() + 200;
        while (performance.now() < until) { /* busy */ }
        return original.apply(umami, args);
      };
    };
    busy();
  });
}

async function withUmami(page: Page, umami: Umami): Promise<Tracker | null> {
  if (umami === 'none') return null;
  const tracker = await withTracker(page, { answer: umami === 'never answers' ? 'never' : 'ok' });
  if (umami === 'busy 200 ms') await busyTracker(page);
  return tracker;
}

interface Case {
  page: Page;
  ed: Editor;
  tracker: Tracker | null;
}

/** A context and page of its own per case, with its tracker */
async function cases(browser: Browser): Promise<Record<Umami, Case>> {
  const made = {} as Record<Umami, Case>;
  for (const umami of CASES) {
    const page = await (await isolatedContext(browser)).newPage();
    made[umami] = { page, ed: new Editor(page), tracker: await withUmami(page, umami) };
  }
  return made;
}

/** Ready to be timed: the tracker loaded, and the slow one in place */
async function trackerInPlace({ page, tracker }: Case, umami: Umami): Promise<void> {
  if (tracker) await trackerReady(page);
  if (umami === 'busy 200 ms') await page.waitForFunction(() => 'busyCalls' in window);
}

test('no latency: the address form opens a page as fast with a Umami that hangs or busy-waits as with none',
  async ({ browser }) => {
    test.setTimeout(240_000);
    const all = await cases(browser);
    const results: Record<string, number[]> = { none: [], 'never answers': [], 'busy 200 ms': [] };
    for (let run = 0; run < RUNS; run += 1) {
      for (const umami of CASES) {
        const { page, ed } = all[umami];
        await openAddressForm(page, '/info');
        await trackerInPlace(all[umami], umami);
        const slug = newSlug();
        await addressInput(page).click();
        await page.keyboard.type(slug, { delay: 5 });
        const start = Date.now();
        await page.keyboard.press('Enter');
        await page.waitForURL(`**/${slug}`);
        await ed.ready();
        results[umami].push(Date.now() - start);
      }
      // Sent before the next page load: nothing is sent as a page is left
      await new Promise((done) => setTimeout(done, QUIET));
    }
    console.log(`address form, ms: ${JSON.stringify(results)}`);
    test.info().annotations.push({ type: 'timings', description: JSON.stringify(results) });
    // The tracker tried to send (hanging sends fill the browser's connections to its host, so not all
    // reach the route); with the busy one, every address-open was sent
    expect(all['never answers'].tracker!.sent.length).toBeGreaterThanOrEqual(1);
    expect(names(all['busy 200 ms'].tracker!).filter((name) => name === 'address-open')).toHaveLength(RUNS);
    expect(median(results['never answers'])).toBeLessThanOrEqual(median(results.none) + NAVIGATION_SLACK_MS);
    expect(median(results['busy 200 ms'])).toBeLessThanOrEqual(median(results.none) + NAVIGATION_SLACK_MS);
    for (const { page } of Object.values(all)) await page.context().close();
  });

test('no latency: each kind of info link opens its tab as fast with a Umami that never answers or busy-waits',
  async ({ browser }) => {
    test.setTimeout(240_000);
    const all = await cases(browser);
    for (const umami of CASES) {
      await all[umami].page.goto('/info');
      await all[umami].ed.ready();
      await trackerInPlace(all[umami], umami);
    }
    const hrefs = await infoLinks(all.none.page);
    const kinds = [...new Set(Object.values(INFO_LINKS))];
    // A tab's own caps: 20 info-links, so 3 runs of 6 kinds
    const runs = Math.min(RUNS, Math.floor(20 / kinds.length));
    const times: Record<string, Record<string, number[]>> = { none: {}, 'never answers': {}, 'busy 200 ms': {} };
    for (const kind of kinds) {
      const index = hrefs.findIndex((href) => INFO_LINKS[href.replace(/\/$/, '')] === kind);
      for (let run = 0; run < runs; run += 1) {
        for (const umami of CASES) {
          const { page } = all[umami];
          const tab = page.context().waitForEvent('page');
          const start = Date.now();
          await page.locator('.editor-input a[href]').nth(index).click();
          const opened = await tab;
          await opened.waitForURL(new URL(hrefs[index]).href);
          (times[umami][kind] ??= []).push(Date.now() - start);
          await opened.close();
        }
        // The round's sends done before the next: a busy-wait sent at an idle moment would otherwise
        // fall on the next click, which a test makes far sooner than a person
        await new Promise((done) => setTimeout(done, QUIET));
      }
    }
    const results = Object.fromEntries(CASES.map((umami) => [umami, Object.fromEntries(
      kinds.map((kind) => [kind, median(times[umami][kind])]),
    )]));
    console.log(`info links, median ms: ${JSON.stringify(results)}`);
    test.info().annotations.push({ type: 'timings', description: JSON.stringify(results) });
    expect(all['never answers'].tracker!.sent.length).toBeGreaterThanOrEqual(1);
    // Every click sent (busy), each outside any event handler
    const busy = all['busy 200 ms'];
    await expect.poll(() => names(busy.tracker!).filter((name) => name === 'info-link').length)
      .toBe(kinds.length * runs);
    const busyCalls = await busy.page.evaluate(
      () => (window as unknown as { busyCalls: unknown[] }).busyCalls,
    );
    expect(busyCalls).toHaveLength(kinds.length * runs);
    // The event being handled at each call, if any: none
    expect(busyCalls.filter((type) => type !== null), JSON.stringify(busyCalls)).toEqual([]);
    for (const kind of kinds) {
      expect(results['never answers'][kind], kind).toBeLessThanOrEqual(results.none[kind] + NAVIGATION_SLACK_MS);
      expect(results['busy 200 ms'][kind], kind).toBeLessThanOrEqual(results.none[kind] + NAVIGATION_SLACK_MS);
    }
    for (const { page } of Object.values(all)) await page.context().close();
  });

test('no latency: with a send that never answers, typing and saving work, and navigation too', async ({ ed, page }) => {
  const tracker = await withTracker(page, { answer: 'never' });
  await ed.open();
  await trackerReady(page);
  await ed.type('typed while Umami hangs');
  await ed.enter();
  await ed.pick('2x2');
  await ed.saved();
  expect(await storedText(ed.slug)).toContain('typed while Umami hangs');
  expect(tracker.events.length).toBeGreaterThanOrEqual(1);
  await openAddressForm(page, '/info');
  await trackerReady(page);
  const slug = newSlug();
  await submitAddress(page, slug);
  await page.waitForURL(`**/${slug}`);
  ed.slug = slug;
  await ed.ready();
  await ed.root.click();
  await ed.type('and here');
  await ed.saved();
  expect(await storedText(slug)).toBe('and here');
});

test('no latency: a tracker that busy-waits 200 ms never runs inside a key press, and no key press waits for it',
  async ({ ed, page }) => {
    // How long each key press's handlers take: from the first listener (window, capture) to the last
    // (window, bubble, added after the app's)
    await page.addInitScript(() => {
      const durations: number[] = [];
      (window as unknown as { keyDurations: number[] }).keyDurations = durations;
      let start = 0;
      window.addEventListener('keydown', () => { start = performance.now(); }, true);
      window.addEventListener('load', () => {
        window.addEventListener('keydown', () => { durations.push(performance.now() - start); });
      });
    });
    await withTracker(page);
    await busyTracker(page);
    await ed.open();
    await trackerReady(page);
    await ed.type('busy tracker ');
    await ed.type('$x$ ');
    await ed.type('/');
    await ed.press('Escape');
    await ed.enter();
    await ed.pick('2x2');
    await ed.type('cell');
    await quiet();
    await ed.saved();
    expect(await storedText(ed.slug)).toContain('busy tracker');
    const { busyCalls, keyDurations } = await page.evaluate(() => ({
      busyCalls: (window as unknown as { busyCalls: Array<string | null> }).busyCalls,
      keyDurations: (window as unknown as { keyDurations: number[] }).keyDurations,
    }));
    const slowest = Math.max(...keyDurations).toFixed(1);
    console.log(`busy calls: ${JSON.stringify(busyCalls)}; slowest key press: ${slowest} ms`);
    // first-edit, inline-equation, slash-menu, table: all sent outside any event handler
    expect(busyCalls.length).toBeGreaterThanOrEqual(4);
    expect(busyCalls.filter((type) => type !== null), JSON.stringify(busyCalls)).toEqual([]);
    expect(keyDurations.length).toBeGreaterThan(20);
    expect(Math.max(...keyDurations)).toBeLessThan(200);
  });
