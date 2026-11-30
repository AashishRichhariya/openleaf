/*
 * Reserved names (0.7.0): names that are never documents. Those a route serves (info, robots.txt,
 * sitemap.xml, llms.txt) redirect to their lowercase URL in other spellings; those crawlers and
 * browsers ask for, which no route serves, answer 404. Saves to any of them are refused.
 */

import { getStoredItem, newSlug } from '../support/db';
import { doc, p } from '../support/doc';
import { records, waitForRecords } from '../support/logs';
import { legacySave, postSave } from '../support/requests';
import { App, DynamoProxy, startApp, startDynamoProxy } from '../support/servers';
import { expect, test } from '../support/test';

const SERVED = ['info', 'robots.txt', 'sitemap.xml', 'llms.txt'];
const NEVER_DOCUMENTS = [
  'ads.txt', 'app-ads.txt', 'humans.txt', 'security.txt', 'llms-full.txt', 'favicon.ico',
  'apple-touch-icon.png', 'apple-touch-icon-precomposed.png', 'browserconfig.xml', 'site.webmanifest',
  'manifest.json',
];

/** The name as given, in uppercase, and with only its first letter uppercase */
const spellings = (name: string) => [
  name, name.toUpperCase(), name[0].toUpperCase() + name.slice(1),
];

for (const name of NEVER_DOCUMENTS) {
  test(`reserved: /${name} is not a document, in any spelling (404, nothing read)`, async ({ ed, request }) => {
    for (const spelling of spellings(name)) {
      const response = await request.get(`/${spelling}`, { maxRedirects: 0 });
      expect(response.status(), spelling).toBe(404);
      expect(await response.text(), spelling).not.toContain('editor-input');
    }
    // A document opened after them logs its load, so a load of one of them would have been logged by then
    await ed.open();
    await waitForRecords({ slug: ed.slug, event: 'document.load' });
    expect(await records({ slug: name, event: 'document.load' })).toEqual([]);
  });
}

for (const name of SERVED) {
  test(`reserved: /${name.toUpperCase()} redirects permanently to /${name}`, async ({ request }) => {
    for (const spelling of spellings(name).slice(1)) {
      const response = await request.get(`/${spelling}`, { maxRedirects: 0 });
      expect(response.status(), spelling).toBe(308);
      expect(response.headers().location, spelling).toBe(`/${name}`);
    }
  });
}

const SERVED_CONTENT: [string, string, string][] = [
  ['robots.txt', 'text/plain', 'Sitemap: https://www.openleaf.xyz/sitemap.xml'],
  ['sitemap.xml', 'xml', '<loc>https://www.openleaf.xyz/info</loc>'],
  ['llms.txt', 'text/plain', '# openleaf'],
];

for (const [name, type, text] of SERVED_CONTENT) {
  test(`reserved: /${name} still serves its content`, async ({ request }) => {
    const response = await request.get(`/${name}`);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain(type);
    expect(await response.text()).toContain(text);
  });
}

test('reserved: a document whose name only contains a reserved name opens and saves', async ({ ed }) => {
  for (const slug of [`my-ads.txt-notes-${newSlug()}`, `${newSlug()}-robots.txt`, `info-${newSlug()}`]) {
    await ed.open({ slug });
    await ed.root.click();
    await ed.type('an ordinary document');
    await ed.saved();
    expect((await ed.row())?.read_only).toBe(false);
  }
});

// One server and DynamoDB proxy for the save tests, which count the database calls ----------------

test.describe('database calls', () => {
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

  for (const name of [...SERVED, ...NEVER_DOCUMENTS]) {
    test(`reserved: a forged save to ${name} is refused as read-only, before any database call`,
      async ({ page, request }) => {
        await page.goto(`${app.url}/robots.txt`);
        const before = proxy.all().length;
        for (const slug of [name, name.toUpperCase()]) {
          const answer = await postSave(page, {
            slug, tab: `forged-${newSlug()}`, seq: 1, revision: null, content: doc(p('forged')),
          });
          expect(answer, slug).toEqual({ status: 200, result: { status: 'read-only' } });
          // As for a locked document: 0.3.0 tabs take it as saved, and nothing is written. Sent from
          // outside the page: browsers fail a page's own fetch of /favicon.ico before it is answered
          const legacy = legacySave(app.url, 'forged-action', [slug, doc(p('forged')), false, true]);
          const response = await request.fetch(legacy.url, {
            method: legacy.method, headers: legacy.headers, data: legacy.body, maxRedirects: 0,
          });
          expect(response.status(), slug).toBe(204);
        }
        expect(proxy.all().slice(before)).toEqual([]);
        expect(await getStoredItem(name)).toBeNull();
      });
  }
});
