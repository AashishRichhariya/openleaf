/*
 * /api/log (0.6.0): what the browser's logs may send. Same site, JSON, 16 KB and 20 known events
 * at most; each field checked and cut; the country and the browser added by the server.
 */
import { newSlug } from '../support/db';
import { records, waitForRecords } from '../support/logs';
import { expect, test } from '../support/test';

const JSON_TYPE = { 'content-type': 'application/json' };

function event(slug: string, extra: object = {}) {
  return { event: 'client.error', message: 'openleaf e2e api', slug, ...extra };
}

test('a page\'s events are answered 204 and logged with the browser and country added', async ({ request }) => {
  const slug = newSlug();
  const response = await request.post('/api/log', {
    headers: {
      ...JSON_TYPE,
      'user-agent': 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) '
        + 'Chrome/142.0.7444.59 Safari/537.36',
      'x-vercel-ip-country': 'IN',
    },
    data: { events: [event(slug), { event: 'save.recovered', slug, outage_ms: 4200.4, attempts: 3 }] },
  });
  expect(response.status()).toBe(204);
  const [error] = await waitForRecords({ slug, event: 'client.error' });
  expect(error.level).toBe('ERROR');
  expect(error.attributes).toEqual({
    event: 'client.error', message: 'openleaf e2e api', slug, ua: 'Chrome 142', country: 'IN',
  });
  const [recovered] = await waitForRecords({ slug, event: 'save.recovered' });
  expect(recovered.level).toBe('INFO');
  expect(recovered.attributes).toMatchObject({ outage_ms: 4200, attempts: 3 });
});

test('each event keeps only its own fields, of the right type, cut to 1 KB', async ({ request }) => {
  const slug = newSlug();
  const stack = ['Error: deep', ...Array.from({ length: 40 }, (_, i) => `    at f${i} (x.js:${i}:1)`)];
  const response = await request.post('/api/log', {
    headers: { ...JSON_TYPE, 'x-vercel-ip-country': 'not a country' },
    data: {
      events: [
        event(slug, {
          message: 'm'.repeat(3000),
          stack: stack.join('\n'),
          source: 'http://127.0.0.1:4200/_next/static/chunks/a.js?secret=1#frag',
          path: `/${slug}?q=hidden`,
          line: '12',
          col: 3.7,
          content: 'never logged',
          ua: 'sent by the page',
          level: 'info',
        }),
        { event: 'save.failed', slug: slug.toUpperCase(), reason: 'made up', attempt: 1, online: 'yes' },
      ],
    },
  });
  expect(response.status()).toBe(204);
  const [error] = await waitForRecords({ slug, event: 'client.error' });
  const fields = error.attributes;
  expect(Object.keys(fields).sort()).toEqual(
    ['col', 'event', 'message', 'path', 'slug', 'source', 'stack', 'ua']);
  expect(error.level).toBe('ERROR');
  expect(String(fields.message)).toHaveLength(1024);
  // The message line and 20 frames
  expect(String(fields.stack).split('\n')).toHaveLength(21);
  expect(fields.source).toBe('http://127.0.0.1:4200/_next/static/chunks/a.js');
  expect(fields.path).toBe(`/${slug}`);
  expect(fields.col).toBe(4);
  // From the request's user agent, not from the body
  expect(fields.ua).not.toBe('sent by the page');

  const [failed] = await waitForRecords({ slug, event: 'save.failed' });
  expect(failed.level).toBe('WARN');
  expect(failed.attributes).toMatchObject({ slug, reason: 'other', attempt: 1 });
  expect(failed.attributes.online).toBeUndefined();
});

const REFUSED: Array<[string, number, () => { headers: Record<string, string>; data: unknown }]> = [
  ['a cross-site request', 403, () => ({
    headers: { ...JSON_TYPE, origin: 'https://elsewhere.example' }, data: { events: [event('x')] },
  })],
  ['a request a browser marks cross-site', 403, () => ({
    headers: { ...JSON_TYPE, 'sec-fetch-site': 'cross-site' }, data: { events: [event('x')] },
  })],
  ['a body that is not JSON', 415, () => ({
    headers: { 'content-type': 'text/plain' }, data: JSON.stringify({ events: [event('x')] }),
  })],
  ['a body over 16 KB', 413, () => ({
    headers: JSON_TYPE, data: { events: [event('x', { message: 'x'.repeat(17_000) })] },
  })],
  ['more than 20 events', 400, () => ({
    headers: JSON_TYPE, data: { events: Array.from({ length: 21 }, () => event('x')) },
  })],
  ['no events', 400, () => ({ headers: JSON_TYPE, data: { events: [], slug: 'x' } })],
  ['broken JSON', 400, () => ({
    headers: JSON_TYPE, data: '{"events": [{"event": "client.error", "slug": "x"}',
  })],
  ['an unknown event', 400, () => ({
    headers: JSON_TYPE, data: { events: [event('x'), { event: 'document.save', slug: 'x' }] },
  })],
  ['an event that is not an object', 400, () => ({ headers: JSON_TYPE, data: { events: ['x'] } })],
  ['an inherited name as an event', 400, () => ({
    headers: JSON_TYPE, data: { events: [{ event: 'constructor', slug: 'x' }] },
  })],
];

for (const [name, status, build] of REFUSED) {
  test(`/api/log refuses ${name} (${status}), and logs nothing of it`, async ({ request }) => {
    const slug = newSlug();
    const { headers, data } = build();
    // The slug goes in every body, so that anything logged of it would be found
    const body = (typeof data === 'string' ? data : JSON.stringify(data)).replaceAll('"x"', `"${slug}"`);
    expect(body).toContain(slug);
    const response = await request.post('/api/log', { headers, data: body });
    expect(response.status()).toBe(status);
    // A valid request after it is logged, so the refused one would have been by then
    const marker = newSlug();
    await request.post('/api/log', { headers: JSON_TYPE, data: { events: [event(marker)] } });
    await waitForRecords({ slug: marker, event: 'client.error' });
    expect(await records({ slug })).toEqual([]);
  });
}

test('numbers beyond a safe integer are dropped, and strings are kept well formed', async ({ request }) => {
  const slug = newSlug();
  const response = await request.post('/api/log', {
    headers: JSON_TYPE,
    data: {
      events: [
        event(slug, { message: '\ud800 a lone surrogate', line: 1e300, col: 1e20 }),
        { event: 'client.rejection', slug, message: `${'x'.repeat(1023)}\u{1F600}` },
      ],
    },
  });
  expect(response.status()).toBe(204);
  const [error] = await waitForRecords({ slug, event: 'client.error' });
  // Neither could be written as an OTLP integer: kept, they would make the backend refuse the batch
  expect(error.attributes.line).toBeUndefined();
  expect(error.attributes.col).toBeUndefined();
  expect(error.attributes.message).toBe('\ufffd a lone surrogate');
  const [rejection] = await waitForRecords({ slug, event: 'client.rejection' });
  // Cut through the emoji's surrogate pair: its first half becomes U+FFFD
  expect(String(rejection.attributes.message)).toBe(`${'x'.repeat(1023)}\ufffd`);
  // Every integer the receiver got is a plain string of digits, as OTLP JSON writes int64
  for (const sent of [error, rejection]) {
    expect(JSON.parse(sent.request.body).resourceLogs[0].scopeLogs[0].logRecords
      .flatMap((record: { attributes: Array<{ value: { intValue?: string } }> }) =>
        record.attributes)
      .map(({ value }: { value: { intValue?: string } }) => value.intValue)
      .filter((value: string | undefined) => value !== undefined)
      .every((value: string) => /^-?\d{1,16}$/.test(value))).toBe(true);
  }
});
