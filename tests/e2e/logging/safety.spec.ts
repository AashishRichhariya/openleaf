/*
 * What logging must never do (0.6.0): carry document content, send anywhere but where the
 * settings say (only loopback in tests), send anything when no endpoint is set, or make a save
 * wait for, or fail with, the log backend.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { getRow, newSlug, putRow } from '../support/db';
import { doc, p } from '../support/doc';
import { Editor } from '../support/editor';
import { ENV, localOtlpEndpoint } from '../support/env';
import { decode, received, records, waitForRecords } from '../support/logs';
import { postSave } from '../support/requests';
import { App, freePort, startApp } from '../support/servers';
import { expect, test } from '../support/test';

const VERSION = JSON.parse(fs.readFileSync(path.join(ENV.appDir, 'package.json'), 'utf8')).version;
// The runner sets OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic%20<base64 of fake:fake>, in the
// format production uses. Servers started with other settings send other headers
const RUNNER_AUTHORIZATION = `Basic ${Buffer.from('fake:fake').toString('base64')}`;

test('no log record ever holds document content', async ({ ed, page }) => {
  test.setTimeout(120_000);
  // Text no event could hold, unless it carried content
  const marker = `content${randomUUID().replaceAll('-', '')}`;
  await ed.open();
  await ed.type(`${marker} typed`);
  await expect.poll(async () => JSON.stringify((await getRow(ed.slug))?.content ?? null))
    .toContain(marker);
  await ed.reload();
  // A conflict answers with the stored content; a refused save sends content
  await postSave(page, {
    slug: ed.slug, tab: 'safety-tab', seq: 1, revision: '2020-01-01T00:00:00.000Z',
    content: doc(p(`${marker} conflicting`)),
  });
  let deep: object = { type: 'text', text: marker };
  for (let level = 0; level < 120; level += 1) deep = { type: 'paragraph', children: [deep] };
  // As text: too deep for Playwright to hand to the page as an object
  await postSave(page, JSON.stringify(
    { slug: ed.slug, tab: 'safety-tab', seq: 2, revision: null, content: doc(deep) }));
  // A failed save, and a page error, from the browser
  await page.route('**/api/documents', (route) => route.abort());
  await ed.caretAfter('typed');
  await ed.type(` ${marker} offline`);
  await page.evaluate(() => setTimeout(() => {
    throw new Error('openleaf e2e error without content');
  }));
  await waitForRecords({ slug: ed.slug, event: 'save.failed' }, { timeout: 30_000 });
  await waitForRecords({ slug: ed.slug, event: 'client.error' }, { timeout: 30_000 });
  const events = new Set((await records({ slug: ed.slug })).map((record) => record.event));
  expect([...events].sort()).toEqual(
    ['client.error', 'document.load', 'document.save', 'save.failed']);

  // Every byte the receiver got, from every test so far
  const everything = (await received()).map((request) => request.body).join('\n');
  expect(everything.length).toBeGreaterThan(0);
  expect(everything).not.toContain(marker);
  // Nor the console lines
  if (ENV.appLog) expect(fs.readFileSync(ENV.appLog, 'utf8')).not.toContain(marker);
});

test('every record carries the service, its version and the environment', async ({ ed }) => {
  await ed.open();
  await waitForRecords({ slug: ed.slug, event: 'document.load' });
  const fromRunner = (await received())
    .filter((request) => request.headers.authorization === RUNNER_AUTHORIZATION);
  const all = decode(fromRunner);
  expect(all.some((record) => record.attributes.slug === ed.slug)).toBe(true);
  const resources = new Set(all.map((record) => JSON.stringify(record.resource)));
  // No VERCEL_* settings here, so neither a commit nor a region
  expect([...resources]).toEqual([JSON.stringify({
    'service.name': 'openleaf',
    'service.version': VERSION,
    'deployment.environment.name': 'local',
  })]);
  for (const record of all) {
    expect(['INFO', 'WARN', 'ERROR']).toContain(record.level);
    expect(record.timeUnixNano).toMatch(/^\d{19}$/);
  }
});

test('logs are sent with the header OTEL_EXPORTER_OTLP_HEADERS describes, as compact JSON', async ({ ed }) => {
  await ed.open();
  const [record] = await waitForRecords({ slug: ed.slug, event: 'document.load' });
  expect(record.request.path).toBe('/v1/logs');
  expect(record.request.headers.authorization).toBe(RUNNER_AUTHORIZATION);
  expect(record.request.headers['content-type']).toBe('application/json');
  // On one line, every request: Grafana Cloud's gateway refused the same JSON over several lines.
  // Every integer a plain string of digits, as OTLP JSON writes int64: "1e+21" would be refused
  const integers = /"intValue":"([^"]*)"/g;
  for (const request of await received()) {
    expect(request.body).not.toContain('\n');
    for (const [, value] of request.body.matchAll(integers)) expect(value).toMatch(/^-?\d{1,16}$/);
  }
});

test('the suite refuses a log endpoint that is not loopback', async () => {
  const grafana = 'https://otlp-gateway-prod-ap-south-1.grafana.net/otlp';
  expect(() => localOtlpEndpoint(grafana)).toThrow(/only talks to loopback/);
  expect(() => localOtlpEndpoint('http://10.0.0.1:4318')).toThrow(/only talks to loopback/);
  expect(localOtlpEndpoint('http://127.0.0.1:4318')).toBe('http://127.0.0.1:4318');
  expect(localOtlpEndpoint(undefined)).toBeUndefined();
  // The app under test was given a loopback endpoint
  expect(ENV.otlpEndpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  await expect(startApp({ OTEL_EXPORTER_OTLP_ENDPOINT: grafana })).rejects.toThrow(/loopback/);
});

// Servers of the same build, each with other log settings -----------------------------------------

test.describe('with other log settings', () => {
  test.describe.configure({ mode: 'default' });

  let app: App | undefined;
  test.afterEach(async () => {
    await app?.stop();
    app = undefined;
  });

  /** Saves a new document on `app`, and how long the answer took */
  async function timedSave(slug: string): Promise<{ status: string; ms: number }> {
    const started = performance.now();
    const response = await fetch(`${app!.url}/api/documents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug, tab: 'safety-tab', seq: 1, revision: null, content: doc(p('kept')) }),
    });
    const { status } = await response.json();
    return { status, ms: performance.now() - started };
  }

  test('with no endpoint set, nothing is sent, and the app works as before', async ({ page }) => {
    test.setTimeout(120_000);
    app = await startApp({ OTEL_EXPORTER_OTLP_ENDPOINT: '', OTEL_EXPORTER_OTLP_HEADERS: '' });
    const slug = newSlug();
    await page.goto(`${app.url}/${slug}`);
    const ed = new Editor(page);
    await ed.ready();
    await ed.type('saved without logs');
    await expect.poll(async () => JSON.stringify((await getRow(slug))?.content ?? null))
      .toContain('saved without logs');
    await page.evaluate(() => setTimeout(() => {
      throw new Error('openleaf e2e unsent error');
    }));
    // Longer than the browser's sender takes to send
    await page.waitForTimeout(15_000);
    await ed.reload();
    expect(await records({ slug })).toEqual([]);
    // Still on the console, where Vercel's runtime logs see them
    expect(app.output()).toContain('"event":"document.save"');
    expect(app.output()).toContain('"event":"client.error"');
  });

  test('with the log backend down, saves are as quick and land', async () => {
    app = await startApp({ OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${await freePort()}` });
    await timedSave(newSlug());
    const slug = newSlug();
    const { status, ms } = await timedSave(slug);
    expect(status).toBe('saved');
    expect(ms).toBeLessThan(1500);
    expect(await getRow(slug)).not.toBeNull();
    // Dropped, and said so on the console
    await expect.poll(() => app!.output()).toContain('"event":"log.dropped"');
  });

  test('with the log backend hanging, saves never wait for it', async () => {
    app = await startApp({ OTEL_EXPORTER_OTLP_ENDPOINT: `${ENV.otlpURL}/slow` });
    await timedSave(newSlug());
    const slug = newSlug();
    const { status, ms } = await timedSave(slug);
    expect(status).toBe('saved');
    // The backend answers after 5 s, and the app gives up after 2 s
    expect(ms).toBeLessThan(1500);
    const [record] = await waitForRecords({ slug, event: 'document.save' });
    expect(record.request.path).toBe('/slow/v1/logs');
    await expect.poll(() => app!.output(), { timeout: 10_000 }).toContain('"event":"log.dropped"');
  });

  test('with the log backend hanging, an error answer never waits for it either', async () => {
    app = await startApp({ OTEL_EXPORTER_OTLP_ENDPOINT: `${ENV.otlpURL}/slow` });
    await timedSave(newSlug());
    const slug = newSlug();
    await putRow({ slug, content_gz: Buffer.from('damaged') });
    const started = performance.now();
    const response = await fetch(`${app.url}/${slug}`);
    await response.text();
    expect(response.status).toBe(500);
    // Next awaits onRequestError before answering: it must not wait for the 5 s backend
    expect(performance.now() - started).toBeLessThan(1500);
    await expect.poll(async () => (await records({ event: 'request.error' }))
      .some((record) => record.attributes.path === `/${slug}`), { timeout: 15_000 }).toBe(true);
  });

  test('headers are parsed as the OpenTelemetry spec says, and VERCEL_* become labels', async () => {
    app = await startApp({
      OTEL_EXPORTER_OTLP_ENDPOINT: `${ENV.otlpURL}/`,
      OTEL_EXPORTER_OTLP_HEADERS:
        ' Authorization = Basic%20Zm9vOmJhcg== ,X-Scope-OrgID=tenant%2C1,broken,=empty,X-Bad=%E0%A4%A,'
        // Names and values fetch would refuse, failing every send
        + 'bad%20name=1,X-Injected=a%0D%0Ab',
      VERCEL_GIT_COMMIT_SHA: '0123456789abcdef0123',
      VERCEL_REGION: 'bom1',
    });
    const slug = newSlug();
    expect((await timedSave(slug)).status).toBe('saved');
    const [record] = await waitForRecords({ slug, event: 'document.save' });
    const { path: sentTo, headers } = record.request;
    expect(sentTo).toBe('/v1/logs');
    expect(headers.authorization).toBe('Basic Zm9vOmJhcg==');
    expect(headers['x-scope-orgid']).toBe('tenant,1');
    expect(headers['x-bad']).toBeUndefined();
    expect(headers.broken).toBeUndefined();
    expect(headers['x-injected']).toBeUndefined();
    expect(Object.keys(headers).some((name) => name.includes(' '))).toBe(false);
    expect(app.output()).not.toContain('"event":"log.dropped"');
    expect(record.resource).toEqual({
      'service.name': 'openleaf',
      'service.version': VERSION,
      'deployment.environment.name': 'local',
      'vcs.ref.head.revision': '0123456',
      'cloud.region': 'bom1',
    });
  });
});
