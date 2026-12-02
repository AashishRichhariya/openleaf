/* URLs and slugs: what opens which document, and under which key it is stored. */

import { getRow, newSlug, putRow } from '../support/db';
import { doc, p } from '../support/doc';
import { expect, test } from '../support/test';
import { plainText } from '../support/tree';

import type { APIRequestContext } from '@playwright/test';

test('app: / redirects to a new random document', async ({ ed, page }) => {
  await page.goto('/');
  await ed.ready();
  const slug = new URL(page.url()).pathname.slice(1);
  expect(slug).toMatch(/^[a-z]+(-[a-z]+)+$/);
  await expect(ed.root).toBeFocused();
  await expect(page.locator('.editor-placeholder')).toHaveText('Scribble away...');
});

test('app: / gives a different slug each time', async ({ request }) => {
  const seen = new Set<string>();
  for (let i = 0; i < 6; i += 1) {
    const response = await request.get('/', { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    seen.add(response.headers().location);
  }
  expect(seen.size).toBeGreaterThan(4);
});

// Ad links land on /: the campaign tags and ad click IDs must reach the new document's URL, where Umami reads them
async function redirectOf(request: APIRequestContext, query: string): Promise<URL> {
  const response = await request.get(`/${query}`, { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  const url = new URL(response.headers().location, 'http://localhost');
  expect(url.pathname).toMatch(/^\/[a-z]+(-[a-z]+)+$/);
  return url;
}

test('app: / with no query redirects to a bare document URL', async ({ request }) => {
  const location = (await request.get('/', { maxRedirects: 0 })).headers().location;
  expect(location).toMatch(/^\/[a-z]+(-[a-z]+)+$/);
  expect(location).not.toContain('?');
});

test('app: / keeps the UTM tags on the new document URL', async ({ request }) => {
  const query =
    'utm_source=reddit&utm_medium=paid&utm_campaign=launch-1&utm_content=math-students&utm_term=latex-editor';
  const url = await redirectOf(request, `?${query}`);
  expect(url.search).toBe(`?${query}`);
});

test('app: / keeps the ad click IDs on the new document URL', async ({ request }) => {
  const query = 'gclid=g1&fbclid=f1&msclkid=m1&ttclid=t1&li_fat_id=l1&twclid=x1&rdt_cid=r1';
  const url = await redirectOf(request, `?${query}`);
  expect(url.search).toBe(`?${query}`);
});

test('app: / drops every other query parameter', async ({ request }) => {
  const url = await redirectOf(
    request,
    '?foo=1&utm_source=x&redirect=https%3A%2F%2Fevil.example&gclid=g&utm_x=1&UTM_SOURCE=y',
  );
  expect([...url.searchParams.keys()]).toEqual(['utm_source', 'gclid']);
  expect(url.search).toBe('?utm_source=x&gclid=g');
  // Only unknown parameters: no query at all
  const bare = await redirectOf(request, '?foo=1&bar=2');
  expect(bare.search).toBe('');
});

test('app: / keeps tag values that need encoding intact', async ({ request }) => {
  const values = { utm_campaign: 'spring sale & more', utm_content: 'équation ∑ 数学', utm_term: 'a=b?c#d+e' };
  const url = await redirectOf(request, `?${new URLSearchParams(values)}`);
  expect(Object.fromEntries(url.searchParams)).toEqual(values);
});

test('app: / keeps a repeated tag, in order', async ({ request }) => {
  const url = await redirectOf(request, '?utm_content=a&utm_content=b');
  expect(url.searchParams.getAll('utm_content')).toEqual(['a', 'b']);
});

// The tags then leave the address bar once the page is up (clean-addresses.spec.ts: Umami still gets them)
test('app: an ad link opens a working editor at a clean address', async ({ ed, page }) => {
  await page.goto('/?utm_source=reddit&utm_campaign=launch-1&gclid=g1&foo=1');
  await ed.ready();
  await expect.poll(() => page.url()).not.toContain('?');
  expect(new URL(page.url()).pathname).toMatch(/^\/[a-z]+(-[a-z]+)+$/);
  await expect(ed.root).toBeFocused();
  await ed.type('hello');
  await expect(ed.root).toHaveText('hello');
});

test('app: an uppercase URL opens the lowercase document', async ({ ed }) => {
  const slug = newSlug();
  await putRow({ slug, content: doc(p('same document')) });
  await ed.open({ slug: slug.toUpperCase() });
  await expect(ed.root).toHaveText('same document');
  await ed.caretAfter('same document');
  await ed.type('!');
  await expect.poll(async () => plainText((await getRow(slug))?.content)).toBe('same document!');
});

test('app: the title keeps the URL as typed', async ({ ed, page }) => {
  await ed.open({ slug: `Mixed-${newSlug()}` });
  await expect(page).toHaveTitle(`openleaf | ${ed.slug}`);
});

// [as in the URL bar, as stored]. A changed key would orphan every such document.
const SLUGS = [
  ['My-Doc_1.2', 'my-doc_1.2'],
  ['With Space', 'with%20space'],
  ['café', 'caf%c3%a9'],
  ['CAFÉ', 'caf%c3%89'],
  ['日本語', '%e6%97%a5%e6%9c%ac%e8%aa%9e'],
  ['a+b', 'a%2bb'],
  ['a@b', 'a%40b'],
  ['a:b', 'a%3ab'],
  ['it\'s~', 'it\'s~'],
  ['UPPER', 'upper'],
];

for (const [typed, stored] of SLUGS) {
  test(`app: slug ${typed} is stored under the same key`, async ({ ed, page }) => {
    const unique = newSlug();
    await page.goto(`/${unique}${typed}`);
    await ed.ready();
    await ed.type('keyed');
    await expect
      .poll(async () => plainText((await getRow(`${unique}${stored}`))?.content), { timeout: 8000 })
      .toBe('keyed');
    await ed.reload();
    await expect(ed.root).toHaveText('keyed');
  });

  test(`app: slug ${typed} opens an existing row`, async ({ ed, page }) => {
    const unique = newSlug();
    await putRow({ slug: `${unique}${stored}`, content: doc(p('existing row')) });
    await page.goto(`/${unique}${typed}`);
    await ed.ready();
    await expect(ed.root).toHaveText('existing row');
  });
}
