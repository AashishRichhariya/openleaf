/*
 * Browser logs (0.6.0): errors, editor errors and failed, stuck and recovered saves, kept by the
 * inline stub from the first byte, and sent to /api/log by the sender that loads after the page
 * (app/components/telemetry). The sender sends every 10 s, so these tests wait that long.
 */
import { newSlug } from '../support/db';
import { doc, p } from '../support/doc';
import { Editor } from '../support/editor';
import { LogRecord, records, shape, waitForRecords } from '../support/logs';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

import type { Page, Route } from '@playwright/test';

// The sender sends every 10 s, after loading once the page is idle
const SENT_WITHIN = 30_000;

function waitForEvent(slug: string, event: string, count = 1): Promise<LogRecord[]> {
  return waitForRecords({ slug, event }, { count, timeout: SENT_WITHIN });
}

/** Throws in the page, outside any handler, as a bug would */
function throwInPage(page: Page, message: string): Promise<void> {
  return page.evaluate((text) => {
    setTimeout(function failing() {
      throw new Error(text);
    });
  }, message);
}

/** Until the sender has loaded and taken the stub's queue over */
function waitForSender(page: Page): Promise<unknown> {
  return page.waitForFunction(() => {
    const queue = (window as unknown as { __olLog?: unknown[] }).__olLog;
    return !!queue && queue.push !== Array.prototype.push;
  }, undefined, { timeout: SENT_WITHIN });
}

async function noteOf(slug: string, events: string[], keep: string[]): Promise<string> {
  const found = (await records({ slug })).filter((record) => events.includes(record.event));
  return [...new Set(found.map((record) => shape(record, keep)))].sort().join('\n');
}

/** Saves fail without reaching the server, until the returned function is called */
async function failSaves(
  page: Page,
  answer: (route: Route) => Promise<void> = (route) => route.abort(),
) {
  let failed = 0;
  await page.route('**/api/documents', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    failed += 1;
    return answer(route);
  });
  return {
    failed: () => failed,
    stop: () => page.unroute('**/api/documents'),
  };
}

const BROWSER = { chromium: 'Chrome', firefox: 'Firefox', webkit: 'Safari' };

// Scenarios ---------------------------------------------------------------------------------------

scenario('logging: a page error is sent as client.error once the page has loaded', async (ed) => {
  await throwInPage(ed.page, 'openleaf e2e page error');
  await waitForEvent(ed.slug, 'client.error');
  return noteOf(ed.slug, ['client.error'], []);
}, { persist: false });

scenario('logging: an editor error is sent as editor.error', async (ed) => {
  await ed.page.evaluate(() => {
    const editor = (document.querySelector('.editor-input') as any).__lexicalEditor;
    editor.update(() => {
      throw new Error('openleaf e2e editor error');
    });
  });
  await waitForEvent(ed.slug, 'editor.error');
  return noteOf(ed.slug, ['editor.error'], ['message']);
}, { persist: false });

scenario('logging: saves that fail and then recover send save.failed and save.recovered', async (ed) => {
  const saves = await failSaves(ed.page);
  await ed.type('offline words');
  await waitForEvent(ed.slug, 'save.failed');
  await saves.stop();
  await waitForEvent(ed.slug, 'save.recovered');
  return noteOf(ed.slug, ['save.failed', 'save.recovered'], ['reason', 'online']);
});

// Rules ------------------------------------------------------------------------------------------

test('client.error carries the message, stack, place, document and browser', async ({ ed }, info) => {
  await ed.open();
  await throwInPage(ed.page, 'openleaf e2e error with a stack');
  const [record] = await waitForEvent(ed.slug, 'client.error');
  expect(record.level).toBe('ERROR');
  const fields = record.attributes;
  expect(Object.keys(fields).sort()).toEqual(
    ['col', 'event', 'line', 'message', 'path', 'slug', 'source', 'stack', 'ua']);
  expect(fields.message).toContain('openleaf e2e error with a stack');
  expect(fields.stack).toContain('failing');
  expect(fields).toMatchObject({ slug: ed.slug, path: `/${ed.slug}` });
  expect(typeof fields.line).toBe('number');
  expect(typeof fields.col).toBe('number');
  // The family and major version only
  const family = BROWSER[info.project.name as keyof typeof BROWSER];
  expect(fields.ua).toMatch(new RegExp(`^${family} \\d+$`));
});

test('an unhandled rejection is sent as client.rejection', async ({ ed }) => {
  await ed.open();
  await ed.page.evaluate(() => {
    void Promise.reject(new Error('openleaf e2e rejection'));
  });
  const [record] = await waitForEvent(ed.slug, 'client.rejection');
  expect(record.level).toBe('ERROR');
  expect(record.attributes.message).toBe('openleaf e2e rejection');
  expect(typeof record.attributes.stack).toBe('string');
});

test('an error thrown while the page is still loading is kept, and sent after', async ({ ed, page }) => {
  const slug = newSlug();
  // A script that throws as soon as it is parsed, right after the inline stub
  await page.route(`**/${slug}`, async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    const html = await response.text();
    const stub = html.indexOf('__olLog');
    expect(stub).toBeGreaterThan(-1);
    const after = html.indexOf('</script>', stub) + '</script>'.length;
    const early = '<script>throw new Error("openleaf e2e early error")</script>';
    await route.fulfill({ response, body: html.slice(0, after) + early + html.slice(after) });
  });
  await ed.open({ slug });
  const [record] = await waitForEvent(slug, 'client.error');
  expect(record.attributes.message).toContain('openleaf e2e early error');
});

test('the inline stub runs before any script of the bundle, and is small', async ({ page }) => {
  // Notes which runs first: the stub (it sets __olLog) or a chunk of the bundle (every Turbopack
  // chunk starts with TURBOPACK). Only watched, nothing delayed
  await page.addInitScript(() => {
    const order: string[] = [];
    (window as unknown as { firstRun: string[] }).firstRun = order;
    for (const name of ['__olLog', 'TURBOPACK']) {
      let value: unknown;
      Object.defineProperty(window, name, {
        configurable: true,
        get() {
          if (!order.includes(name)) order.push(name);
          return value;
        },
        set(next) {
          if (!order.includes(name)) order.push(name);
          value = next;
        },
      });
    }
  });
  const response = await page.goto(`/${newSlug()}`);
  await new Editor(page).ready();
  expect(await page.evaluate(() => (window as unknown as { firstRun: string[] }).firstRun))
    .toEqual(['__olLog', 'TURBOPACK']);

  // The only inline script before the page's content, and no script that blocks it. The noModule
  // polyfills run only in browsers too old for the rest
  const html = await response!.text();
  const head = html.slice(0, html.indexOf('</head>'));
  const inline = [...head.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  expect(inline).toHaveLength(1);
  expect(inline[0][1]).toContain('__olLog');
  const blocking = [...head.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g)]
    .filter(([tag]) => !/\basync\b|\bdefer\b|\bnoModule\b/i.test(tag));
  expect(blocking).toEqual([]);
  // Small: it is in every page
  expect(Buffer.byteLength(inline[0][1])).toBeLessThan(600);
});

for (const [reason, answer] of [
  ['network', (route: Route) => route.abort()],
  ['http-500', (route: Route) => route.fulfill({ status: 500, body: 'failed' })],
  ['too-large', (route: Route) => route.fulfill({ status: 413, body: '' })],
  ['invalid', (route: Route) => route.fulfill({ status: 400, json: { status: 'invalid' } })],
] as const) {
  test(`save.failed says why a save failed: ${reason}`, async ({ ed }) => {
    await ed.open();
    await failSaves(ed.page, answer);
    await ed.type('not saved');
    const [record] = await waitForEvent(ed.slug, 'save.failed');
    expect(record.level).toBe('WARN');
    expect(record.attributes).toMatchObject({ slug: ed.slug, reason, attempt: 1, online: true });
  });
}

test('save.recovered says how long saves failed, and how many times', async ({ ed }) => {
  await ed.open();
  const saves = await failSaves(ed.page);
  await ed.type('kept');
  await expect.poll(saves.failed, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await saves.stop();
  const [record] = await waitForEvent(ed.slug, 'save.recovered');
  expect(record.level).toBe('INFO');
  expect(record.attributes.attempts as number).toBeGreaterThanOrEqual(2);
  expect(record.attributes.outage_ms as number).toBeGreaterThan(2000);
  const failures = await records({ slug: ed.slug, event: 'save.failed' });
  expect(failures.map((failure) => failure.attributes.attempt))
    .toEqual(Array.from({ length: failures.length }, (_, index) => index + 1));
});

test('save.stuck is sent once when saves have failed for over 2 minutes', async ({ ed, page }) => {
  await page.clock.install();
  await ed.open();
  const saves = await failSaves(page);
  await ed.type('stuck');
  await expect.poll(saves.failed, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await page.clock.runFor(125_000);
  const [stuck] = await waitForEvent(ed.slug, 'save.stuck');
  expect(stuck.level).toBe('ERROR');
  expect(stuck.attributes.since_ms as number).toBeGreaterThanOrEqual(120_000);
  expect(stuck.attributes.attempts as number).toBeGreaterThanOrEqual(1);

  // Once until it recovers
  await page.clock.runFor(125_000);
  await saves.stop();
  // A retry comes within 30 s, then the sender within 10 s: time runs on until it does
  let recovered: LogRecord | undefined;
  await expect.poll(async () => {
    await page.clock.runFor(5000);
    [recovered] = await records({ slug: ed.slug, event: 'save.recovered' });
    return !!recovered;
  }, { timeout: 60_000 }).toBe(true);
  expect(recovered!.attributes.outage_ms as number).toBeGreaterThan(240_000);
  expect(await records({ slug: ed.slug, event: 'save.stuck' })).toHaveLength(1);
});

test('a tab sends at most 20 events in all', async ({ ed }) => {
  await ed.open();
  // Before, the stub keeps 20 events whatever their kind
  await waitForSender(ed.page);
  // 12 of each of three kinds: 10 of a kind would allow 30
  await ed.page.evaluate(() => {
    const editor = (document.querySelector('.editor-input') as any).__lexicalEditor;
    for (let index = 0; index < 12; index += 1) {
      editor.update(() => {
        throw new Error(`openleaf e2e editor ${index}`);
      });
      void Promise.reject(new Error(`openleaf e2e rejected ${index}`));
      setTimeout(function failing() {
        throw new Error(`openleaf e2e error ${index}`);
      });
    }
  });
  await waitForRecords({ slug: ed.slug, event: /^(client|editor)\./ }, { count: 20, timeout: SENT_WITHIN });
  // Anything over the limit would have gone with the same batches, or the next one
  await ed.page.waitForTimeout(11_000);
  const sent = await records({ slug: ed.slug, event: /^(client|editor)\./ });
  expect(sent).toHaveLength(20);
  for (const kind of ['client.error', 'client.rejection', 'editor.error']) {
    expect(sent.filter((record) => record.event === kind).length, kind).toBeLessThanOrEqual(10);
  }
});

test('a tab sends at most 10 events of a kind, each error once, cut to 1 KB', async ({ ed }) => {
  await ed.open();
  await waitForSender(ed.page);
  await ed.page.evaluate(() => {
    const fail = (message: string) => setTimeout(function repeated() {
      throw new Error(message);
    });
    for (let index = 0; index < 3; index += 1) fail('openleaf e2e repeated');
    fail(`openleaf e2e long ${'x'.repeat(3000)}`);
    for (let index = 0; index < 14; index += 1) fail(`openleaf e2e distinct ${index}`);
  });
  await waitForEvent(ed.slug, 'client.error', 10);
  await ed.page.waitForTimeout(11_000);
  const errors = await records({ slug: ed.slug, event: 'client.error' });
  expect(errors).toHaveLength(10);
  expect(errors.filter((record) => String(record.attributes.message).includes('repeated')))
    .toHaveLength(1);
  const long = errors.find((record) => String(record.attributes.message).includes('long'))!;
  expect(String(long.attributes.message)).toHaveLength(1024);
});

test('the sender leaves the keepalive budget to saves: small, one at a time, only on leaving', async ({ ed, page }) => {
  // Notes each send to /api/log: whether it asked for keepalive, and its size
  await page.addInitScript(() => {
    const original = window.fetch;
    const sends: Array<{ keepalive: boolean; bytes: number }> = [];
    (window as unknown as { logSends: typeof sends }).logSends = sends;
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      if (String(input).includes('/api/log')) {
        sends.push({ keepalive: !!init?.keepalive, bytes: new Blob([String(init?.body ?? '')]).size });
      }
      return original.call(this, input, init);
    };
  });
  await ed.open();
  await waitForSender(page);
  const sends = () => page.evaluate(() =>
    (window as unknown as { logSends: Array<{ keepalive: boolean; bytes: number }> }).logSends);
  // About 12 KB of errors, sent by the 10 s interval: no keepalive
  await page.evaluate(() => {
    for (let index = 0; index < 10; index += 1) {
      setTimeout(() => {
        throw new Error(`openleaf e2e interval ${index} ${'i'.repeat(1000)}`);
      });
    }
  });
  await expect.poll(async () => (await sends()).length, { timeout: SENT_WITHIN })
    .toBeGreaterThan(0);
  expect((await sends()).every((send) => !send.keepalive)).toBe(true);
  const before = (await sends()).length;

  // About 12 KB more, then the page is hidden: one keepalive request of 4 KB at most, then
  // the rest without
  await page.evaluate(() => {
    for (let index = 0; index < 10; index += 1) {
      void Promise.reject(new Error(`openleaf e2e hidden ${index} ${'h'.repeat(1000)}`));
    }
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await sends()).length).toBeGreaterThan(before + 1);
  const leaving = (await sends()).slice(before);
  expect(leaving[0].keepalive).toBe(true);
  expect(leaving[0].bytes).toBeLessThanOrEqual(4096);
  expect(leaving.slice(1).every((send) => !send.keepalive)).toBe(true);
  // And all of them arrived
  await waitForEvent(ed.slug, 'client.rejection', 10);
});

test('save.stuck is not sent for a document that was locked after a failed save', async ({ ed, page }) => {
  await page.clock.install();
  await ed.open();
  let answered = 0;
  await page.route('**/api/documents', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    answered += 1;
    // One failure, then the answer for a document locked meanwhile: it never saves again
    return answered === 1 ? route.abort() : route.fulfill({ json: { status: 'read-only' } });
  });
  await ed.type('locked later');
  await expect.poll(() => answered, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await page.clock.runFor(125_000);
  await page.clock.runFor(11_000);
  await waitForEvent(ed.slug, 'save.failed');
  await page.waitForTimeout(2000);
  expect(await records({ slug: ed.slug, event: 'save.stuck' })).toEqual([]);
});

test('the browser\'s benign ResizeObserver notice is never sent', async ({ ed }) => {
  await ed.open();
  await ed.page.evaluate(() => {
    const notice = 'ResizeObserver loop completed with undelivered notifications.';
    window.dispatchEvent(new ErrorEvent('error', { message: notice }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'openleaf e2e after the notice' }));
  });
  await waitForEvent(ed.slug, 'client.error');
  const sent = await records({ slug: ed.slug, event: 'client.error' });
  expect(sent.map((record) => record.attributes.message)).toEqual(['openleaf e2e after the notice']);
});

test('nothing is sent from a page without events', async ({ ed, page }) => {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/log')) sent.push(request.method());
  });
  await ed.open({ content: doc(p('quiet')) });
  await page.waitForTimeout(12_000);
  await ed.reload();
  expect(sent).toEqual([]);
});
