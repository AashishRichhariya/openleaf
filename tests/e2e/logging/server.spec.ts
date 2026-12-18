/*
 * Server logs (0.6.0): the events server/log.ts sends for saves, page loads, new slugs, old tabs
 * and errors, as the local receiver gets them (support/logs.ts). Errors of the database itself,
 * and how many calls a request makes, are in dynamo.spec.ts.
 */
import { compress, newSlug, putRow } from '../support/db';
import { doc, p } from '../support/doc';
import { LogRecord, records, shape, waitForRecords } from '../support/logs';
import { legacySave, postSave, send } from '../support/requests';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

/**
 * A save of content nested deeper than a document may be: refused as too large, before any
 * database call. As text: too deep for Playwright to hand to the page as an object
 */
function tooDeepSave(slug: string): string {
  let node: object = { type: 'text', text: 'deep', format: 0 };
  for (let level = 0; level < 120; level += 1) node = { type: 'paragraph', children: [node] };
  return JSON.stringify({ slug, tab: 'logging-tab', seq: 1, revision: null, content: doc(node) });
}

// Who made the request (0.11.0): checked by every scenario below, and left out of its note, which
// records the fields each event had before
const VISITOR_FIELDS = ['agent', 'user_agent'];
const VISITOR_EVENTS = ['document.load', 'slug.create', 'page.not_found', 'document.save', 'legacy-save'];

/**
 * The shapes of a slug's records of these events, once each, for a scenario's note. These requests
 * come from the test's own browser, so each record says `agent` browser, without its user agent
 */
async function noteOf(slug: string, events: string[], keep: string[]): Promise<string> {
  const found = (await records({ slug })).filter((record) => events.includes(record.event));
  for (const record of found.filter(({ event }) => VISITOR_EVENTS.includes(event))) {
    expect(record.attributes.agent, record.event).toBe('browser');
    expect(record.attributes, record.event).not.toHaveProperty('user_agent');
  }
  // Only these events' new fields are left out: one on any other event still shows in the note
  const before = found.map((record) => (VISITOR_EVENTS.includes(record.event) ? {
    ...record,
    attributes: Object.fromEntries(Object.entries(record.attributes)
      .filter(([key]) => !VISITOR_FIELDS.includes(key))),
  } : record));
  return [...new Set(before.map((record) => shape(record, keep)))].sort().join('\n');
}

const KEEP = ['status', 'kind', 'found', 'read_only', 'result', 'fallback', 'op', 'name'];

// Scenarios: what users do, and the records it gives ---------------------------------------------

scenario('logging: opening a document and typing log document.load and document.save', async (ed) => {
  await ed.type('logged words');
  await waitForRecords({ slug: ed.slug, event: 'document.save' });
  return noteOf(ed.slug, ['document.load', 'document.save'], KEEP);
});

scenario('logging: a save refused as too large is logged as a warning', async (ed) => {
  const { result } = await postSave(ed.page, tooDeepSave(ed.slug));
  expect(result).toEqual({ status: 'too-large' });
  await waitForRecords({ slug: ed.slug, event: 'document.save' });
  return noteOf(ed.slug, ['document.save'], KEEP);
}, { persist: false });

scenario('logging: opening the home page logs slug.create for the new document', async (ed) => {
  await ed.page.goto('/');
  await ed.ready();
  const slug = new URL(ed.page.url()).pathname.slice(1);
  await waitForRecords({ slug, event: 'slug.create' });
  await waitForRecords({ slug, event: 'document.load' });
  return noteOf(slug, ['slug.create', 'document.load'], KEEP);
}, { persist: false });

scenario('logging: a save from a tab of 0.3.0 logs legacy-save', async (ed) => {
  const request = legacySave(new URL(ed.page.url()).origin, 'x'.repeat(42),
    [ed.slug, doc(p('from an old tab')), false, true]);
  expect(await send(ed.page, request)).toBe(204);
  await waitForRecords({ slug: ed.slug, event: 'legacy-save' });
  return noteOf(ed.slug, ['legacy-save'], KEEP);
}, { persist: false });

scenario('logging: a document whose content can\'t be read logs save.unreadable and request.error', async (ed) => {
  const broken = newSlug();
  await putRow({ slug: broken, content_gz: Buffer.from('not gzip at all') });
  const status = await ed.page.evaluate(async (slug) => (await fetch(`/${slug}`)).status, broken);
  expect(status).toBe(500);
  await waitForRecords({ slug: broken, event: 'save.unreadable' });
  const [error] = await waitForErrorOf(`/${broken}`);
  const unreadable = await noteOf(broken, ['save.unreadable'], KEEP);
  return `${unreadable}\n${shape(error, ['method', 'route_type', 'name', 'message'])}`;
}, { persist: false });

/** The request.error records of a path */
async function waitForErrorOf(path: string): Promise<LogRecord[]> {
  let found: LogRecord[] = [];
  await expect.poll(async () => {
    found = (await records({ event: 'request.error' }))
      .filter((record) => record.attributes.path === path);
    return found.length;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  return found;
}

// Rules ------------------------------------------------------------------------------------------

/** A save of a new document from the page, as a tab sends its first one */
function firstSave(page: Page, slug: string, text = 'saved text') {
  return postSave(page, { slug, tab: 'logging-tab', seq: 1, revision: null, content: doc(p(text)) });
}

test.describe('document.save', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/robots.txt');
  });

  test('a saved document logs every field, as info', async ({ page }) => {
    const slug = newSlug();
    expect((await firstSave(page, slug)).result.status).toBe('saved');
    const [record] = await waitForRecords({ slug, event: 'document.save' });
    expect(record.level).toBe('INFO');
    expect(record.severityNumber).toBe(9);
    expect(record.body).toBe('document.save');
    const fields = record.attributes;
    expect(fields).toMatchObject({ slug, status: 'saved', kind: 'content', attempts: 1 });
    expect(Object.keys(fields).sort()).toEqual([
      'agent', 'attempts', 'bytes_in', 'bytes_stored', 'cold_start', 'duration_ms', 'event', 'kind',
      'rcu', 'slug', 'status', 'wcu',
    ]);
    expect(fields.agent).toBe('browser');
    expect(fields.bytes_in).toBeGreaterThan(50);
    // The compressed content written
    expect(fields.bytes_stored).toBeGreaterThan(20);
    for (const name of ['rcu', 'wcu', 'duration_ms']) {
      expect(typeof fields[name], name).toBe('number');
      expect(fields[name] as number, name).toBeGreaterThanOrEqual(0);
    }
    expect(typeof fields.cold_start).toBe('boolean');
  });

  test('a save of changed blocks is logged with kind changes', async ({ page }) => {
    const slug = newSlug();
    const { result } = await firstSave(page, slug, 'one');
    await postSave(page, {
      slug, tab: 'logging-tab', seq: 2, revision: result.revision,
      changes: { count: 1, ranges: [{ start: 0, deleteCount: 1, blocks: [p('two')] }] },
    });
    await expect.poll(async () => (await records({ slug, event: 'document.save' }))
      .map((record) => `${record.attributes.kind} ${record.attributes.status}`))
      .toEqual(['content saved', 'changes saved']);
  });

  // A length no other test sends, as an invalid body carries no slug to be found by
  const notJson = `not json ${'n'.repeat(3000 + Math.floor(Math.random() * 5000))}`;
  for (const [name, body, status] of [
    ['not JSON', notJson, 'invalid'],
    ['too deep', null, 'too-large'],
  ] as const) {
    test(`a save refused as ${status} (${name}) is a warning`, async ({ page }) => {
      const slug = newSlug();
      const sent = body ?? tooDeepSave(slug);
      const { result } = await postSave(page, sent);
      expect(result.status).toBe(status);
      const found = body === null
        ? await waitForRecords({ slug, event: 'document.save' })
        : await waitForSaveWith(status, 'bytes_in', Buffer.byteLength(body));
      expect(found[0].level).toBe('WARN');
      expect(found[0].severityNumber).toBe(13);
      expect(found[0].attributes.status).toBe(status);
    });
  }

  test('a save of a read-only document is a warning with status read-only', async ({ page }) => {
    const slug = newSlug();
    await putRow({ slug, content: doc(p('locked')), read_only: true });
    expect((await firstSave(page, slug)).result.status).toBe('read-only');
    const [record] = await waitForRecords({ slug, event: 'document.save' });
    expect(record.level).toBe('WARN');
    expect(record.attributes.status).toBe('read-only');
  });

  test('a save on an old revision is logged as a conflict, as info', async ({ page }) => {
    const slug = newSlug();
    await putRow({ slug, content: doc(p('stored')) });
    const { result } = await postSave(page, {
      slug, tab: 'logging-tab', seq: 1, revision: '2020-01-01T00:00:00.000Z', content: doc(p('mine')),
    });
    expect(result.status).toBe('conflict');
    const [record] = await waitForRecords({ slug, event: 'document.save' });
    expect(record.level).toBe('INFO');
    expect(record.attributes.status).toBe('conflict');
  });

  test('a cross-site save is logged as forbidden, and a non-JSON one as unsupported', async ({ request }) => {
    // Neither says which document: they are found by their size
    const marker = 'x'.repeat(1234);
    const forbidden = await request.post('/api/documents', {
      headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' },
      // As bytes: a string would be sent as JSON
      data: Buffer.from(marker),
    });
    expect(forbidden.status()).toBe(403);
    const unsupported = await request.post('/api/documents', {
      headers: { 'content-type': 'text/plain' },
      data: Buffer.from(`${marker}y`),
    });
    expect(unsupported.status()).toBe(415);
    const [refused] = await waitForSaveWith('forbidden', 'bytes_in', 1234);
    expect(refused.level).toBe('WARN');
    const [other] = await waitForSaveWith('unsupported', 'bytes_in', 1235);
    expect(other.level).toBe('WARN');
  });
});

/** The document.save records with a status and a field's value */
async function waitForSaveWith(
  status: string,
  field: string,
  value: unknown,
): Promise<LogRecord[]> {
  let found: LogRecord[] = [];
  await expect.poll(async () => {
    found = (await records({ event: 'document.save' }))
      .filter(({ attributes }) => attributes.status === status && attributes[field] === value);
    return found.length;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  return found;
}

test('document.load logs every field, for a stored and a new document', async ({ ed }) => {
  await ed.open({ content: doc(p('stored text')), compressed: true });
  const stored = ed.slug;
  await ed.open();
  const [found] = await waitForRecords({ slug: stored, event: 'document.load' });
  expect(found.level).toBe('INFO');
  expect(Object.keys(found.attributes).sort()).toEqual([
    'agent', 'bytes_stored', 'cold_start', 'duration_ms', 'event', 'found', 'rcu', 'read_only', 'slug',
  ]);
  expect(found.attributes.agent).toBe('browser');
  expect(found.attributes).toMatchObject({ found: true, read_only: false });
  expect(found.attributes.bytes_stored).toBe(compress(doc(p('stored text'))).byteLength);
  expect(typeof found.attributes.rcu).toBe('number');
  expect(found.attributes.duration_ms).toBeGreaterThanOrEqual(0);

  const [fresh] = await waitForRecords({ slug: ed.slug, event: 'document.load' });
  expect(fresh.attributes).toMatchObject({ found: false, read_only: false, bytes_stored: 0 });
});

test('document.load says when a document is read-only', async ({ ed }) => {
  await ed.open({ content: doc(p('locked')), row: { read_only: true } });
  const [record] = await waitForRecords({ slug: ed.slug, event: 'document.load' });
  expect(record.attributes.read_only).toBe(true);
});

test('document.load logs the slug lowercase, as documents are stored', async ({ ed }) => {
  const slug = `E2E-Upper-${newSlug().slice(4)}`;
  await ed.open({ slug });
  const [record] = await waitForRecords({ slug: slug.toLowerCase(), event: 'document.load' });
  expect(record.attributes.slug).toBe(slug.toLowerCase());
});

test('slug.create logs how many slugs were tried, and the slug', async ({ page }) => {
  await page.goto('/');
  await page.waitForURL(/\/[a-z-]+$/);
  const slug = new URL(page.url()).pathname.slice(1);
  const [record] = await waitForRecords({ slug, event: 'slug.create' });
  expect(record.level).toBe('INFO');
  expect(record.attributes).toMatchObject({ slug, fallback: false });
  expect(record.attributes.attempts).toBeGreaterThanOrEqual(1);
  expect(typeof record.attributes.rcu).toBe('number');
});

test('page.not_found logs a reserved name, lowercase, and why', async ({ request }) => {
  const filter = { slug: 'humans.txt', event: 'page.not_found' };
  // Other tests open it too: this one waits for one more record
  const before = (await records(filter)).length;
  expect((await request.get('/HUMANS.txt')).status()).toBe(404);
  const found = await waitForRecords(filter, { count: before + 1 });
  const record = found[found.length - 1];
  expect(record.level).toBe('INFO');
  expect(record.attributes).toMatchObject({ slug: 'humans.txt', reason: 'reserved', bytes: 10 });
});

test('page.not_found logs the start of a name too long to be a document, and its size', async ({ request }) => {
  const slug = `${newSlug()}${'a'.repeat(2100)}`;
  expect((await request.get(`/${slug}`)).status()).toBe(404);
  const [record] = await waitForRecords({ slug: slug.slice(0, 200), event: 'page.not_found' });
  expect(record.attributes).toMatchObject({ reason: 'too_long', bytes: slug.length });
});

test('page.not_found is not logged for a path no route serves, nor for a document', async ({ ed, request }) => {
  const slug = newSlug();
  expect((await request.get(`/${slug}/more`)).status()).toBe(404);
  await ed.open({ slug });
  await waitForRecords({ slug, event: 'document.load' });
  expect(await records({ slug, event: 'page.not_found' })).toEqual([]);
});

test.describe('legacy-save', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/robots.txt');
  });

  test('every old-tab request is a warning with its slug and result', async ({ page }) => {
    const slug = newSlug();
    const origin = new URL(page.url()).origin;
    expect(await send(page, legacySave(origin, 'x'.repeat(42), [slug, doc(p('old')), false, true])))
      .toBe(204);
    const [record] = await waitForRecords({ slug, event: 'legacy-save' });
    expect(record.level).toBe('WARN');
    expect(record.attributes).toMatchObject({ slug, result: 'saved' });
  });

  test('an old-tab request that is refused is logged with why', async ({ page }) => {
    const slug = newSlug();
    const origin = new URL(page.url()).origin;
    const request = legacySave(origin, 'x'.repeat(42), [slug, { not: 'content' }, false, true]);
    expect(await send(page, request)).toBe(400);
    const [record] = await waitForRecords({ slug, event: 'legacy-save' });
    expect(record.attributes.result).toBe('invalid');
  });
});

test('content that can\'t be read logs save.unreadable on a page load and on a save', async ({ page }) => {
  await page.goto('/robots.txt');
  const slug = newSlug();
  await putRow({ slug, content_gz: Buffer.from('damaged') });
  expect(await page.evaluate(async (path) => (await fetch(path)).status, `/${slug}`)).toBe(500);
  const save = await postSave(page, { slug, tab: 't', seq: 1, revision: null, content: doc(p('x')) });
  expect(save.status).toBe(500);
  const found = await waitForRecords({ slug, event: 'save.unreadable' }, { count: 2 });
  for (const record of found) {
    expect(record.level).toBe('ERROR');
    expect(record.severityNumber).toBe(17);
    expect(record.attributes).toEqual({ event: 'save.unreadable', slug });
  }
  // The save is logged too, as an error it couldn't finish
  const [saved] = await waitForRecords({ slug, event: 'document.save' });
  expect(saved.attributes.status).toBe('error');
  expect(saved.level).toBe('WARN');
});

test('request.error logs what failed: path, method, route type, error and its stack', async ({ page }) => {
  await page.goto('/robots.txt');
  const slug = newSlug();
  await putRow({ slug, content_gz: Buffer.from('damaged') });
  const path = `/${slug}`;
  expect(await page.evaluate(async (url) => (await fetch(`${url}?with=query`)).status, path)).toBe(500);
  const [record] = await waitForErrorOf(path);
  expect(record.level).toBe('ERROR');
  const fields = record.attributes;
  expect(fields).toMatchObject({ path, method: 'GET', route_type: 'render' });
  expect(fields.name).toBe('UnreadableContentError');
  expect(String(fields.message)).toMatch(/content_gz/);
  // Cut to 20 frames, under the message line
  const stack = String(fields.stack).split('\n');
  expect(stack.length).toBeGreaterThan(1);
  expect(stack.length).toBeLessThanOrEqual(21);
  expect(typeof fields.digest).toBe('string');

  // A route handler's error says so
  await postSave(page, { slug, tab: 't', seq: 1, revision: null, content: doc(p('x')) });
  await expect.poll(async () => (await waitForErrorOf('/api/documents'))
    .some((error) => error.attributes.route_type === 'route' && error.attributes.method === 'POST'))
    .toBe(true);
});
