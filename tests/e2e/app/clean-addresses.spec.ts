/*
 * Clean addresses: once a page is up, every query parameter not in KEPT_PARAMS (none today) leaves the
 * address bar, ad tags included, and Umami still gets the address as it arrived, once, on the visit's
 * first pageview (components/analytics/AddressCleanup).
 *
 * The e2e build has no Umami, so these tests add the real tracker to the page themselves
 * (support/umami.ts: a copy in fixtures/umami-script.js, with the attributes app/layout.tsx gives it),
 * and catch what it sends. Nothing leaves the machine. Which of the two loads first, the app or the
 * tracker, is forced by holding back the other one.
 */
import { BEFORE_SEND } from '../../../app/components/analytics/umami';
import { cleanAddress, KEPT_PARAMS } from '../../../app/utils/queryParams';
import { newSlug } from '../support/db';
import { expect, test } from '../support/test';
import { settled, withTracker } from '../support/umami';

import type { Page } from '@playwright/test';

const REFERRER = 'https://www.reddit.com/';
const TAGS = 'utm_source=reddit&utm_medium=paid&utm_campaign=launch-1&gclid=g1&rdt_cid=r1';

const bare = (page: Page) => new URL(page.url());

for (const first of ['app', 'tracker'] as const) {
  test(`app: an ad link's tags leave the address bar and reach Umami once (${first} first)`, async ({ ed, page }) => {
    const tracker = await withTracker(page, { first });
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

/** Calls the page's before-send function as the tracker does, and says whether it returned the payload itself */
async function beforeSendIn(page: Page, type: string, payload: Record<string, unknown>) {
  return page.evaluate(({ name, type, payload }) => {
    type BeforeSend = (type: string, payload: unknown) => unknown;
    const beforeSend = (window as unknown as Record<string, BeforeSend>)[name];
    const result = beforeSend(type, payload);
    return { same: result === payload, result };
  }, { name: BEFORE_SEND, type, payload });
}

test('app: before-send passes every request that is not a pageview unchanged, even before the first pageview',
  async ({ ed, page }) => {
    // No tracker: the cleanup's state stays as it is until a pageview comes
    const slug = newSlug();
    await page.goto(`/${slug}?${TAGS}`);
    await ed.ready();
    await expect.poll(() => page.url()).not.toContain('?');
    const clean = page.url();
    const tagged = new URL(`/${slug}?${TAGS}`, clean).href;
    for (const [type, payload] of [
      ['event', { url: clean, referrer: '', name: 'some-event', data: { kind: 'x' } }],
      ['event', { url: tagged, name: 'some-event' }],
      ['identify', { url: clean, referrer: '', data: { id: 'x' } }],
      ['performance', { url: clean, referrer: '', lcp: 1 }],
      ['error', { url: clean, message: 'x' }],
    ] as const) {
      expect(await beforeSendIn(page, type, payload), `${type} ${JSON.stringify(payload)}`)
        .toEqual({ same: true, result: payload });
    }
    // None of them took the first pageview's place: it still gets the address as it arrived
    expect((await beforeSendIn(page, 'event', { url: clean, referrer: '' })).result).toEqual({ url: tagged, referrer: '' });
    // And only once
    expect(await beforeSendIn(page, 'event', { url: clean, referrer: '' })).toEqual({
      same: true, result: { url: clean, referrer: '' },
    });
  });
