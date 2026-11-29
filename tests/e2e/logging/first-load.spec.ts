/*
 * The first load (0.6.0): logging adds only the inline stub to it. The sender reaches the browser
 * after the page has loaded, as Umami does. The measurement here is what the 0.6.0 PR compared
 * with 0.5.0: the compressed bytes of every script a fresh document page requests before its
 * load event, median of 5 loads.
 */
import fs from 'node:fs';
import path from 'node:path';

import { getRow, newSlug } from '../support/db';
import { isLoopback } from '../support/env';
import { expect, test } from '../support/test';

import type { Browser, Page } from '@playwright/test';

/** Code only the sender holds: the URL it sends to */
const SENDER_MARK = '/api/log';

interface Script {
  url: string;
  /** Milliseconds from navigation start to the request */
  start: number;
  /** Bytes as sent, compressed */
  encoded: number;
  /** Bytes once decompressed */
  decoded: number;
  sender: boolean;
}

interface Load {
  loadEventStart: number;
  scripts: Script[];
  documentEncoded: number;
}

/**
 * Opens a document page in a fresh context, and reports every script it requested, until the
 * sender has loaded, or for 3 s after the load event (the measurement, which also runs on builds
 * without a sender)
 */
async function loadOnce(browser: Browser, baseURL: string, sender: boolean): Promise<Load> {
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  await context.route((url) => !isLoopback(url.href), (route) => route.abort());
  const page = await context.newPage();
  type Size = { encoded: number; decoded: number; sender: boolean };
  // A response still being read when the context closes is left out
  const sizes = new Map<string, Promise<Size | null>>();
  let documentEncoded = 0;
  page.on('response', (response) => {
    const type = response.request().resourceType();
    if (type === 'document') {
      void response.request().sizes().then((size) => { documentEncoded = size.responseBodySize; });
    }
    if (type !== 'script') return;
    sizes.set(response.url(), (async () => {
      const [size, body] = await Promise.all([response.request().sizes(), response.body()]);
      return {
        encoded: size.responseBodySize,
        decoded: body.byteLength,
        sender: body.toString('utf8').includes(SENDER_MARK),
      };
    })().catch(() => null));
  });
  await page.goto(`/${newSlug()}`, { waitUntil: 'load' });
  if (sender) await waitForSender(page);
  else await page.waitForTimeout(3000);
  const timing = await page.evaluate(() => ({
    loadEventStart: (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)
      .loadEventStart,
    resources: performance.getEntriesByType('resource')
      .map((entry) => ({ url: entry.name, start: entry.startTime })),
  }));
  const scripts: Script[] = [];
  for (const [url, pending] of [...sizes]) {
    const entry = timing.resources.find((resource) => resource.url === url);
    const size = await pending;
    if (size) scripts.push({ url, start: entry?.start ?? Number.NaN, ...size });
  }
  await context.close();
  return { loadEventStart: timing.loadEventStart, scripts, documentEncoded };
}

/** Until the sender has loaded and taken the stub's queue over */
function waitForSender(page: Page): Promise<unknown> {
  return page.waitForFunction(() => {
    const queue = (window as unknown as { __olLog?: unknown[] }).__olLog;
    return !!queue && queue.push !== Array.prototype.push;
  }, undefined, { timeout: 30_000 });
}

test('the logging sender is requested only after the page has loaded', async ({ browser, baseURL }) => {
  const { loadEventStart, scripts } = await loadOnce(browser, baseURL!, true);
  const senders = scripts.filter((script) => script.sender);
  expect(senders, 'one script holds the sender').toHaveLength(1);
  expect(senders[0].start).toBeGreaterThanOrEqual(loadEventStart);
  // Every other script with the page
  const before = scripts.filter((script) => script.start < loadEventStart);
  expect(before.length).toBeGreaterThan(0);
  expect(before.some((script) => script.sender)).toBe(false);
});

const LOADS = 5;
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

test('first load: the compressed JS a document page loads before its load event', async ({ browser, baseURL }, info) => {
  test.setTimeout(180_000);
  const loads: Load[] = [];
  for (let round = 0; round < LOADS; round += 1) {
    loads.push(await loadOnce(browser, baseURL!, false));
  }
  const before = loads.map((load) =>
    load.scripts.filter((script) => script.start < load.loadEventStart));
  const totals = before.map((scripts) => scripts.reduce((sum, script) => sum + script.encoded, 0));
  const decoded = before.map((scripts) => scripts.reduce((sum, script) => sum + script.decoded, 0));
  const result = {
    browser: info.project.name,
    method: 'Compressed bytes (Playwright responseBodySize) of every script a fresh /[slug] page '
      + 'requested before loadEventStart (Resource Timing startTime), each load in a new context; '
      + `median of ${LOADS} loads`,
    medianEncodedBytes: median(totals),
    medianDecodedBytes: median(decoded),
    medianDocumentEncodedBytes: median(loads.map((load) => load.documentEncoded)),
    scriptsBeforeLoad: median(before.map((scripts) => scripts.length)),
    perLoadEncodedBytes: totals,
    // The scripts of the load whose total is the median
    scripts: before[totals.indexOf(median(totals))].map(({ url, encoded, decoded: size }) =>
      ({ file: new URL(url).pathname, encoded, decoded: size })),
  };
  const file = path.join(info.project.outputDir, `first-load-${info.project.name}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result, null, 2));
  await info.attach('first-load', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
  info.annotations.push({ type: 'first load', description: `${result.medianEncodedBytes} bytes` });

  // Every load measured something. Which lazy chunks start before the load event varies from load
  // to load (Firefox starts one more, now and then), hence the median
  for (const total of totals) expect(total).toBeGreaterThan(10_000);
});

test('a sender that fails to load, as when the page is left meanwhile, raises no error', async ({ ed, page, problems }) => {
  let refused = 0;
  // The sender's chunk fails, as a request cut short by leaving the page does
  await page.route('**/_next/static/chunks/*.js', async (route) => {
    const response = await route.fetch();
    if ((await response.text()).includes(SENDER_MARK)) {
      refused += 1;
      return route.abort();
    }
    return route.fulfill({ response });
  });
  await ed.open();
  await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(problems.filter((problem) => problem.startsWith('pageerror'))).toEqual([]);
  // The editor still saves
  await ed.type('still saved');
  await expect.poll(async () => JSON.stringify((await getRow(ed.slug))?.content ?? null))
    .toContain('still saved');
});
