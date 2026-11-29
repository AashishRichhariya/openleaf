/*
 * DynamoDB and the logs (0.6.0): the units each call used reach the events, no request makes
 * more calls than before, and the database's errors are logged as dynamo.error. A second server
 * of the build reaches DynamoDB Local through a proxy that counts calls and fails some of them
 * (support/servers.ts), so that the app holds no code for tests.
 */
import { newSlug } from '../support/db';
import { doc, p } from '../support/doc';
import { ENV } from '../support/env';
import { LogRecord, records, waitForRecords } from '../support/logs';
import {
  ALWAYS_CHANGED,
  App,
  DynamoProxy,
  SLOW,
  startApp,
  startDynamoProxy,
  THROTTLED,
} from '../support/servers';
import { expect, test } from '../support/test';

// One server and proxy for the file, used by one test at a time
test.describe.configure({ mode: 'default' });

let proxy: DynamoProxy;
let app: App;

test.beforeAll(async () => {
  proxy = await startDynamoProxy();
  app = await startApp({ AWS_ENDPOINT_URL: proxy.url, AWS_ENDPOINT_URL_DYNAMODB: proxy.url });
});

test.afterAll(async () => {
  await app?.stop();
  await proxy?.close();
});

function load(slug: string): Promise<Response> {
  return fetch(`${app.url}/${slug}`);
}

async function save(body: object): Promise<{ status: number; result: any }> {
  const response = await fetch(`${app.url}/api/documents`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let result: unknown = text;
  try {
    result = JSON.parse(text);
  } catch {
    // An error page
  }
  return { status: response.status, result };
}

const firstSave = (slug: string, text = 'saved') =>
  save({ slug, tab: 'dynamo-tab', seq: 1, revision: null, content: doc(p(text)) });

/** What DynamoDB Local itself reports for a call, if it reports units at all */
async function unitsReported(operation: string, body: object): Promise<number | undefined> {
  const response = await fetch(ENV.dbURL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': `DynamoDB_20120810.${operation}`,
      authorization: 'AWS4-HMAC-SHA256 Credential=local/20260101/ap-south-1/dynamodb/aws4_request'
        + ', SignedHeaders=host, Signature=0',
    },
    body: JSON.stringify({ TableName: ENV.table, ReturnConsumedCapacity: 'TOTAL', ...body }),
  });
  const data = await response.json();
  return data.ConsumedCapacity?.CapacityUnits;
}

test('the first request a server handles is logged as a cold start, later ones are not', async () => {
  const [first, second] = [newSlug(), newSlug()];
  expect((await load(first)).status).toBe(200);
  expect((await load(second)).status).toBe(200);
  const [cold] = await waitForRecords({ slug: first, event: 'document.load' });
  const [warm] = await waitForRecords({ slug: second, event: 'document.load' });
  expect(cold.attributes.cold_start).toBe(true);
  expect(warm.attributes.cold_start).toBe(false);
});

test('each request makes the same DynamoDB calls as before, each asking for its units', async () => {
  const slug = newSlug();
  const ops = () => proxy.calls(slug).map((call) => call.op);

  // A new document's page: one read
  expect((await load(slug)).status).toBe(200);
  expect(ops()).toEqual(['GetItem']);
  // Its first save: a read, then a write that creates it
  const { result } = await firstSave(slug);
  expect(result.status).toBe('saved');
  expect(ops()).toEqual(['GetItem', 'GetItem', 'PutItem']);
  // A save of changes: a read, then an update
  const changed = await save({
    slug, tab: 'dynamo-tab', seq: 2, revision: result.revision,
    changes: { count: 1, ranges: [{ start: 0, deleteCount: 1, blocks: [p('changed')] }] },
  });
  expect(changed.result.status).toBe('saved');
  expect(ops()).toEqual(['GetItem', 'GetItem', 'PutItem', 'GetItem', 'UpdateItem']);
  // Its page again: one read
  expect((await load(slug)).status).toBe(200);
  expect(ops()).toHaveLength(6);
  expect(proxy.calls(slug).map((call) => call.returnConsumedCapacity))
    .toEqual(Array(6).fill('TOTAL'));
});

test('a new slug takes one read, and the browser\'s logs none', async () => {
  const before = proxy.all().length;
  const home = await fetch(app.url, { redirect: 'manual' });
  expect([303, 307, 308]).toContain(home.status);
  const made = proxy.all().slice(before);
  expect(made.map((call) => call.op)).toEqual(['GetItem']);
  expect(made[0].returnConsumedCapacity).toBe('TOTAL');

  const logged = proxy.all().length;
  const sent = await fetch(`${app.url}/api/log`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ events: [{ event: 'client.error', message: 'no database here' }] }),
  });
  expect(sent.status).toBe(204);
  expect(proxy.all().length).toBe(logged);
});

test('the units DynamoDB reports reach document.save and document.load', async () => {
  const slug = newSlug();
  await firstSave(slug);
  expect((await load(slug)).status).toBe(200);
  const [saved] = await waitForRecords({ slug, event: 'document.save' });
  const [loaded] = await waitForRecords({ slug, event: 'document.load' });

  // What DynamoDB Local reports for the same calls
  const key = { Key: { slug: { S: slug }, version: { N: '1' } } };
  const read = await unitsReported('GetItem', { ...key, ConsistentRead: true }) ?? 0;
  const otherSlug = newSlug();
  const write = await unitsReported('PutItem', {
    Item: { slug: { S: otherSlug }, version: { N: '1' }, content: { NULL: true } },
  }) ?? 0;
  // DynamoDB Local reports units, so the events must carry them
  expect(read).toBeGreaterThan(0);
  expect(write).toBeGreaterThan(0);
  test.info().annotations.push({
    type: 'units',
    description: `DynamoDB Local reports ${read} read and ${write} write units for these calls`,
  });
  // Saving a new document: one read, then one write
  expect(saved.attributes.rcu).toBe(read);
  expect(saved.attributes.wcu).toBeGreaterThanOrEqual(write);
  expect(loaded.attributes.rcu).toBe(read);
});

test('a throttled read is logged as dynamo.error, with the error\'s name', async () => {
  const slug = `${THROTTLED}${newSlug()}`;
  expect((await load(slug)).status).toBe(500);
  const found = await waitForRecords({ slug, event: 'dynamo.error' });
  const [record] = found;
  expect(record.level).toBe('ERROR');
  expect(record.attributes).toMatchObject({
    event: 'dynamo.error',
    op: 'get',
    name: 'ProvisionedThroughputExceededException',
    slug,
  });
  expect(String(record.attributes.message)).toMatch(/provisioned throughput/i);
  // The page failed, and says so
  await expect.poll(async () => (await records({ event: 'request.error' }))
    .some((error) => error.attributes.path === `/${slug}`)).toBe(true);
});

test('a throttled save is logged as dynamo.error and as a save that failed', async () => {
  const slug = `${THROTTLED}${newSlug()}`;
  expect((await firstSave(slug)).status).toBe(500);
  const [error] = await waitForRecords({ slug, event: 'dynamo.error' });
  expect(error.attributes.name).toBe('ProvisionedThroughputExceededException');
  const [saved] = await waitForRecords({ slug, event: 'document.save' });
  expect(saved.level).toBe('WARN');
  expect(saved.attributes.status).toBe('error');
});

test('a document that keeps changing while saved logs save.stale-loop, and no dynamo.error', async () => {
  const slug = `${ALWAYS_CHANGED}${newSlug()}`;
  expect((await firstSave(slug)).status).toBe(500);
  const [loop] = await waitForRecords({ slug, event: 'save.stale-loop' });
  expect(loop.level).toBe('ERROR');
  expect(loop.attributes).toEqual({ event: 'save.stale-loop', slug, attempts: 6 });
  const [saved] = await waitForRecords({ slug, event: 'document.save' });
  expect(saved.attributes).toMatchObject({ status: 'error', attempts: 6 });
  // Units are summed over the rounds: six consistent reads of a document that isn't there. A write
  // refused by its condition costs units too, but DynamoDB's error doesn't say how many
  const missing = { Key: { slug: { S: newSlug() }, version: { N: '1' } }, ConsistentRead: true };
  const oneRead = await unitsReported('GetItem', missing) ?? 0;
  expect(oneRead).toBeGreaterThan(0);
  expect(saved.attributes.rcu).toBe(6 * oneRead);
  expect(saved.attributes.wcu).toBe(0);
  // Six rounds of a read and a write, each refused as changed
  expect(proxy.calls(slug).map((call) => call.op))
    .toEqual(Array(6).fill(['GetItem', 'PutItem']).flat());
  // A failed condition is how DynamoDB says "changed": not an error of the database
  expect(await records({ slug, event: 'dynamo.error' })).toEqual([]);
});

test('a load or a save that takes over a second is a warning', async () => {
  const slug = `${SLOW}${newSlug()}`;
  expect((await load(slug)).status).toBe(200);
  expect((await firstSave(slug)).result.status).toBe('saved');
  const [loaded] = await waitForRecords({ slug, event: 'document.load' });
  const [saved] = await waitForRecords({ slug, event: 'document.save' });
  for (const record of [loaded, saved] as LogRecord[]) {
    expect(record.level, record.event).toBe('WARN');
    expect(record.attributes.duration_ms as number, record.event).toBeGreaterThan(1000);
  }
  expect(saved.attributes.status).toBe('saved');
});
