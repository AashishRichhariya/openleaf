/*
 * What search engines and AI agents read (0.7.0): the sitemap, llms.txt, metadata, structured data,
 * and noindex on documents. robots.txt and the description are checked in page.spec.ts.
 */

import { expect, test } from '../support/test';

import type { APIRequestContext, Page } from '@playwright/test';

const SITE = 'https://www.openleaf.xyz';
const DESCRIPTION = 'openleaf is a free, open-source online notepad and rich text editor. Open any URL and '
  + 'write, no account needed: Markdown, tables, code and LaTeX equations.';
const INFO_TITLE = 'openleaf: free online notepad and rich text editor, no signup';
const GITHUB = 'https://github.com/AashishRichhariya/openleaf';
const REDDIT = 'https://www.reddit.com/r/openleaf_xyz/';
const KEYWORDS = [
  'online notepad', 'online text editor', 'browser notepad', 'no signup notepad', 'markdown editor',
  'rich text editor', 'minimalist editor', 'online scratchpad', 'quick notes', 'temporary notes',
  'shareable notes', 'LaTeX equation editor', 'open source editor',
];

const meta = (page: Page, key: string) => page.locator(`meta[name="${key}"], meta[property="${key}"]`);

test('search: the sitemap lists the info page, and nothing else', async ({ request }) => {
  const response = await request.get('/sitemap.xml');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('xml');
  const body = await response.text();
  expect([...body.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])).toEqual([`${SITE}/info`]);
});

test('search: llms.txt says what openleaf is, as plain text in the llms.txt format', async ({ request }) => {
  const response = await request.get('/llms.txt');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('text/plain; charset=utf-8');
  const body = await response.text();
  expect(body.startsWith(`# openleaf\n\n> ${DESCRIPTION}\n`)).toBe(true);
  expect(body.match(/^## .*/gm)).toEqual(['## How it works', '## Features', '## Links']);
  expect(body).toContain('open source under the GNU AGPL v3');
  for (const url of [`${SITE}/info`, GITHUB, REDDIT]) expect(body).toContain(`](${url})`);
});

test('search: the site metadata names openleaf, with Open Graph and Twitter tags', async ({ ed, page }) => {
  await ed.open();
  await expect(meta(page, 'application-name')).toHaveAttribute('content', 'openleaf');
  await expect(meta(page, 'keywords')).toHaveAttribute('content', KEYWORDS.join(','));
  await expect(meta(page, 'og:type')).toHaveAttribute('content', 'website');
  await expect(meta(page, 'og:site_name')).toHaveAttribute('content', 'openleaf');
  await expect(meta(page, 'og:title')).toHaveAttribute('content', 'openleaf');
  await expect(meta(page, 'og:description')).toHaveAttribute('content', DESCRIPTION);
  await expect(meta(page, 'og:locale')).toHaveAttribute('content', 'en_US');
  await expect(meta(page, 'twitter:card')).toHaveAttribute('content', 'summary');
  // No preview image yet: the owner picks one
  await expect(meta(page, 'og:image')).toHaveCount(0);
});

test('search: documents are noindex, nofollow, with no canonical URL or structured data', async ({ ed, page }) => {
  await ed.open();
  await expect(page).toHaveTitle(`openleaf | ${ed.slug}`);
  await expect(meta(page, 'robots')).toHaveAttribute('content', 'noindex, nofollow');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  await expect(meta(page, 'og:url')).toHaveCount(0);
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
});

test('search: the info page has its title, canonical URL and description, and can be indexed', async ({ page }) => {
  await page.goto('/info');
  await expect(page).toHaveTitle(INFO_TITLE);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${SITE}/info`);
  await expect(meta(page, 'og:url')).toHaveAttribute('content', `${SITE}/info`);
  await expect(meta(page, 'og:title')).toHaveAttribute('content', INFO_TITLE);
  await expect(meta(page, 'description')).toHaveAttribute('content', DESCRIPTION);
  await expect(meta(page, 'og:description')).toHaveAttribute('content', DESCRIPTION);
  await expect(meta(page, 'robots')).toHaveCount(0);
});

test('search: the info page describes openleaf as a WebApplication (schema.org)', async ({ request }) => {
  const html = await (await request.get('/info')).text();
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(1);
  const json = scripts[0][1];
  // "<" is escaped, so that no text can close the script
  expect(json).not.toContain('<');
  expect(JSON.parse(json)).toEqual({
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'openleaf',
    url: `${SITE}/`,
    description: DESCRIPTION,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript and a modern web browser',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    license: 'https://www.gnu.org/licenses/agpl-3.0.html',
    featureList: [
      'Markdown shortcuts', 'Tables', 'Code blocks with syntax highlighting', 'LaTeX equations',
      'Checklists', 'Links',
    ],
    sameAs: [GITHUB, REDDIT],
  });
});

async function expectAllFound(request: APIRequestContext, urls: string[]) {
  const missing = [];
  for (const url of new Set(urls)) {
    const status = (await request.get(url)).status();
    if (status !== 200) missing.push(`${url}: ${status}`);
  }
  expect(missing).toEqual([]);
}

for (const [name, path] of [['a document', ''], ['the info page', '/info']]) {
  test(`search: every icon and the manifest in the head of ${name} answer 200`, async ({ ed, page, request }) => {
    if (path) await page.goto(path);
    else await ed.open();
    const hrefs = await page.locator('head link[rel*="icon"], head link[rel="manifest"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
    expect(hrefs.length).toBeGreaterThanOrEqual(8);
    await expectAllFound(request, hrefs);
  });
}

test('search: the manifest describes openleaf, and its icons answer 200', async ({ request }) => {
  const manifest = await (await request.get('/favicon/manifest.json')).json();
  expect(manifest).toMatchObject({ name: 'openleaf', description: DESCRIPTION, start_url: '/', lang: 'en' });
  expect(manifest.icons.length).toBeGreaterThan(0);
  await expectAllFound(request, manifest.icons.map((icon: { src: string }) => icon.src));
});
