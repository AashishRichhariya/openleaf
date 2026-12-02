/*
 * Clean addresses: once a page is up, every query parameter not in KEPT_PARAMS (none today) leaves the
 * address bar, ad tags included, and Umami still gets the address as it arrived, once, on the visit's
 * first pageview (components/analytics/AddressCleanup).
 *
 * The e2e build has no Umami, so these tests add the real tracker to the page themselves (a copy in
 * fixtures/umami-script.js), with the attributes app/layout.tsx gives it, and catch what it sends.
 * Nothing leaves the machine. Which of the two loads first, the app or the tracker, is forced by
 * holding back the other one.
 */
import fs from 'node:fs';
import path from 'node:path';

import { BEFORE_SEND } from '../../../app/components/analytics/umami';
import { cleanAddress, KEPT_PARAMS } from '../../../app/utils/queryParams';
import { newSlug } from '../support/db';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

const TRACKER_URL = 'https://umami.e2e.invalid/script.js';
const SEND_URL = 'https://gateway.umami.is/api/send';
const TRACKER = fs.readFileSync(path.join(__dirname, '../fixtures/umami-script.js'), 'utf8');
const REFERRER = 'https://www.reddit.com/';
const TAGS = 'utm_source=reddit&utm_medium=paid&utm_campaign=launch-1&gclid=g1&rdt_cid=r1';

interface Payload {
  url: string;
  referrer?: string;
  name?: string;
}

interface Tracker {
  /** Every pageview the tracker sent (events have a name, pageviews don't) */
  pageviews: Payload[];
}

/**
 * Adds Umami's tracker to every page the test opens, in <head> as soon as it exists, and records
 * what it sends. `first` forces the order: 'app' holds the tracker until the address is clean;
 * 'tracker' runs it inline while the page loads, and holds the app's code until it has sent its
 * first pageview.
 */
async function withTracker(page: Page, first: 'app' | 'tracker' | 'any' = 'any'): Promise<Tracker> {
  const tracker: Tracker = { pageviews: [] };
  let sentOne: () => void = () => undefined;
  const firstSent = new Promise<void>((resolve) => { sentOne = resolve; });
  await page.route(SEND_URL, async (route) => {
    const { type, payload } = route.request().postDataJSON() as { type: string; payload: Payload };
    if (type === 'event' && payload.name === undefined) tracker.pageviews.push(payload);
    sentOne();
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
  await page.addInitScript(({ src, code, beforeSend }) => {
    const add = () => {
      const script = document.createElement('script');
      // Inline, it runs at once, while the page is still loading; from a URL, when the route answers
      if (code) script.textContent = code;
      else script.src = src;
      script.dataset.websiteId = 'e2e-website';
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
  }, { src: TRACKER_URL, code: first === 'tracker' ? TRACKER : '', beforeSend: BEFORE_SEND });
  return tracker;
}

/** Waits until nothing more is sent: the tracker sends a pageview 300 ms after the address changes */
async function settled(tracker: Tracker, count: number): Promise<void> {
  await expect.poll(() => tracker.pageviews.length).toBeGreaterThanOrEqual(count);
  await new Promise((resolve) => setTimeout(resolve, 1500));
}

const bare = (page: Page) => new URL(page.url());

for (const first of ['app', 'tracker'] as const) {
  test(`app: an ad link's tags leave the address bar and reach Umami once (${first} first)`, async ({ ed, page }) => {
    const tracker = await withTracker(page, first);
    const slug = newSlug();
    await page.goto(`/${slug}?${TAGS}`, { referer: REFERRER });
    await ed.ready();
    await expect.poll(() => page.url()).not.toContain('?');
    expect(bare(page).pathname).toBe(`/${slug}`);
    await settled(tracker, 1);
    expect(tracker.pageviews).toHaveLength(1);
    expect(tracker.pageviews[0].url).toBe(new URL(`/${slug}?${TAGS}`, page.url()).href);
    expect(tracker.pageviews[0].referrer).toBe(REFERRER);
  });
}

test('app: a link from / arrives with a clean address, and Umami gets the tags', async ({ ed, page }) => {
  const tracker = await withTracker(page);
  await page.goto(`/?${TAGS}&foo=1`, { referer: REFERRER });
  await ed.ready();
  await expect.poll(() => page.url()).not.toContain('?');
  expect(bare(page).pathname).toMatch(/^\/[a-z]+(-[a-z]+)+$/);
  await settled(tracker, 1);
  expect(tracker.pageviews).toHaveLength(1);
  const sent = new URL(tracker.pageviews[0].url);
  expect(sent.pathname).toBe(bare(page).pathname);
  expect(sent.search).toBe(`?${TAGS}`);
});

test('app: a link without a query is left as it is', async ({ ed, page }) => {
  const tracker = await withTracker(page);
  const slug = newSlug();
  await page.goto(`/${slug}#part`);
  await ed.ready();
  await settled(tracker, 1);
  expect(page.url()).toBe(new URL(`/${slug}#part`, page.url()).href);
  expect(tracker.pageviews.map((view) => view.url)).toEqual([page.url()]);
});

test('app: every parameter leaves the address, not only ad tags; the hash stays, and Umami gets them all',
  async ({ ed, page }) => {
    const tracker = await withTracker(page);
    const slug = newSlug();
    const query = '?ref=producthunt&utm_source=x&si=abc&gclid=g';
    await page.goto(`/${slug}${query}#part`);
    await ed.ready();
    await expect.poll(() => page.url()).not.toContain('?');
    expect(page.url()).toBe(new URL(`/${slug}#part`, page.url()).href);
    await settled(tracker, 1);
    expect(tracker.pageviews.map((view) => view.url)).toEqual([new URL(`/${slug}${query}#part`, page.url()).href]);
  });

test('app: the address keeps no query parameter today', () => {
  expect([...KEPT_PARAMS]).toEqual([]);
});

test('app: a parameter in the kept list stays in the address, in its place; the others go', () => {
  const url = new URL('https://www.openleaf.xyz/a-page?ref=1&keep=yes&utm_source=x&keep=2#part');
  expect(cleanAddress(url, new Set(['keep'])).href).toBe('https://www.openleaf.xyz/a-page?keep=yes&keep=2#part');
  expect(cleanAddress(url).href).toBe('https://www.openleaf.xyz/a-page#part');
  expect(cleanAddress(new URL('https://www.openleaf.xyz/a-page?')).href).toBe('https://www.openleaf.xyz/a-page');
});

test('app: after the cleanup, later pageviews are counted as usual', async ({ ed, page }) => {
  const tracker = await withTracker(page);
  const slug = newSlug();
  await page.goto(`/${slug}?${TAGS}`);
  await ed.ready();
  await settled(tracker, 1);
  // Reloading the clean address is a pageview without tags: the campaign is not counted again
  await page.reload();
  await ed.ready();
  await settled(tracker, 2);
  // A change of address inside the page, as the app's own navigations make
  await page.evaluate(() => history.pushState(null, '', '?section=2'));
  await settled(tracker, 3);
  const origin = new URL(page.url()).origin;
  expect(tracker.pageviews.map((view) => view.url)).toEqual([
    `${origin}/${slug}?${TAGS}`,
    `${origin}/${slug}`,
    `${origin}/${slug}?section=2`,
  ]);
});

test('app: without Umami, the address is still cleaned and the editor works', async ({ ed, page, problems }) => {
  const slug = newSlug();
  await page.goto(`/${slug}?${TAGS}`);
  await ed.ready();
  await expect.poll(() => page.url()).not.toContain('?');
  await expect(ed.root).toBeFocused();
  await ed.type('hello');
  await expect(ed.root).toHaveText('hello');
  expect(problems).toEqual([]);
});

test('app: the cleanup adds no history entry: Back leaves the page', async ({ ed, page }) => {
  const before = `/${newSlug()}`;
  await page.goto(before);
  await ed.ready();
  const entries = await page.evaluate(() => history.length);
  await page.goto(`/${newSlug()}?${TAGS}`);
  await ed.ready();
  await expect.poll(() => page.url()).not.toContain('?');
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  await page.goBack();
  expect(new URL(page.url()).pathname).toBe(before);
});

test('app: the info page loses its query too', async ({ page }) => {
  const tracker = await withTracker(page);
  await page.goto(`/info?${TAGS}`);
  await expect.poll(() => page.url()).not.toContain('?');
  expect(bare(page).pathname).toBe('/info');
  await settled(tracker, 1);
  expect(tracker.pageviews.map((view) => new URL(view.url).search)).toEqual([`?${TAGS}`]);
});

test('app: the Umami script names the function that restores the tags', async ({ page }) => {
  await page.goto(`/${newSlug()}`);
  // The e2e build has no Umami URL, but the tag is rendered all the same, with its attributes
  await expect(page.locator('script#umami-analytics')).toHaveAttribute('data-before-send', BEFORE_SEND);
  await expect.poll(() => page.evaluate(
    (name) => typeof (window as unknown as Record<string, unknown>)[name],
    BEFORE_SEND,
  )).toBe('function');
});
