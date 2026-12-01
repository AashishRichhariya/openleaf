/*
 * The info page (0.7.0): built from content/info.json as static HTML that holds the whole content,
 * then taken over by the editor. Visitors can type and play, and nothing is ever sent or saved.
 */

import fs from 'node:fs';
import path from 'node:path';

import { getStoredItem, newSlug } from '../support/db';
import { doc, p } from '../support/doc';
import { ENV } from '../support/env';
import { KEYS } from '../support/keys';
import { records, waitForRecords } from '../support/logs';
import { legacySave, postSave, send } from '../support/requests';
import { App, DynamoProxy, startApp, startDynamoProxy } from '../support/servers';
import { expect, test } from '../support/test';

import type { Page, Request } from '@playwright/test';

const CONTENT = JSON.parse(fs.readFileSync(path.join(ENV.appDir, 'content', 'info.json'), 'utf8'));

const INLINE = new Set(['text', 'link', 'autolink', 'code-highlight', 'linebreak', 'tab']);
const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The text of every heading, paragraph, quote, list item and table cell, as one line each */
function blockTexts(content: any): string[] {
  const inline = (node: any): string => {
    if (node.type === 'linebreak' || node.type === 'tab') return ' ';
    return node.text ?? (node.children ?? []).map(inline).join('');
  };
  const found: string[] = [];
  const walk = (node: any) => {
    const children: any[] = node.children ?? [];
    if (children.some((child) => INLINE.has(child.type))) {
      const text = collapse(children.filter((child) => INLINE.has(child.type)).map(inline).join(''));
      if (text) found.push(text);
    }
    children.filter((child) => !INLINE.has(child.type)).forEach(walk);
  };
  walk(content.root);
  return found;
}

const BLOCKS = blockTexts(CONTENT);
/**
 * Where the tests type: the end of the last paragraph of the page itself (not in a list or table)
 * that ends with a plain text run, given as that run's last 20 characters
 */
const TYPE_AFTER = CONTENT.root.children
  .filter((block: any) => block.type === 'paragraph' && block.children.at(-1)?.type === 'text'
    && block.children.at(-1).text.length >= 20)
  .at(-1)!.children.at(-1).text.slice(-20) as string;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };

/** What a crawler that runs no JavaScript reads: the HTML's text, without scripts */
function crawlerText(html: string): string {
  const text = html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name[0] === '#') {
        return String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
      }
      return ENTITIES[name.toLowerCase()] ?? entity;
    });
  return collapse(text);
}

test('info: the HTML holds every heading, paragraph, list item and table cell of the content', async ({ request }) => {
  expect(BLOCKS.length).toBeGreaterThan(40);
  const response = await request.get('/info');
  expect(response.status()).toBe(200);
  const text = crawlerText(await response.text());
  expect(BLOCKS.filter((block) => !text.includes(block))).toEqual([]);
});

// The site is served from www: a link to openleaf.xyz would go through one more redirect (308) first.
// A link whose text is an address (the autolink examples) goes where its text says, as the editor makes it.
test('info: its links to openleaf go straight to www.openleaf.xyz', async ({ ed, page, request }) => {
  const wrong = (links: { href: string; text: string }[]) => {
    const ours = links.filter((link) => new URL(link.href, 'https://www.openleaf.xyz').hostname.endsWith('openleaf.xyz'));
    expect(ours.length).toBeGreaterThanOrEqual(3);
    return ours.filter(({ href, text }) => {
      const url = new URL(href, 'https://www.openleaf.xyz');
      if (/^(https?:\/\/|www\.)/.test(text)) return url.href !== new URL(text.startsWith('www.') ? `https://${text}` : text).href;
      return url.hostname !== 'www.openleaf.xyz';
    });
  };
  // In the HTML, as crawlers and the first paint have it (the navbar's links included)
  const html = await (await request.get('/info')).text();
  const inHtml = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((match) => ({ href: match[1], text: match[2].replace(/<[^>]+>/g, '') }));
  expect(wrong(inHtml)).toEqual([]);
  // Once the editor has taken over
  await page.goto('/info');
  await ed.ready();
  const inEditor = await page.locator('.editor-input a[href]').evaluateAll(
    (links) => links.map((link) => ({ href: link.getAttribute('href') ?? '', text: link.textContent ?? '' })),
  );
  expect(wrong(inEditor)).toEqual([]);
  // The call to try it out is one of them
  expect(inEditor).toContainEqual({ href: 'https://www.openleaf.xyz', text: 'openleaf.xyz' });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('info: with JavaScript off, the page shows the whole content', async ({ page }) => {
    await page.goto('/info');
    const shown = collapse(await page.locator('main').innerText());
    expect(BLOCKS.filter((block) => !shown.includes(block))).toEqual([]);
    await expect(page.locator('.editor-input').first()).toBeVisible();
  });
});

/** Every request that could save, made while `steps` run and for 3 seconds after (a save waits 2) */
async function savesDuring(page: Page, steps: () => Promise<void>): Promise<string[]> {
  const sent: string[] = [];
  const listen = (request: Request) => {
    const { pathname } = new URL(request.url());
    if (request.method() !== 'GET' && pathname !== '/api/log') sent.push(`${request.method()} ${pathname}`);
  };
  page.on('request', listen);
  await steps();
  await page.waitForTimeout(3000);
  page.off('request', listen);
  return sent;
}

test('info: typing, formatting, a markdown shortcut and a table send nothing, and a reload restores the page',
  async ({ ed, page }) => {
    await page.goto('/info');
    await ed.ready();
    const original = await ed.state();
    const tables = await ed.root.locator('table').count();

    const sent = await savesDuring(page, async () => {
      await ed.select(TYPE_AFTER, { collapse: 'end' });
      await ed.enter();
      await ed.type('typed on info');
      await ed.press(KEYS.selectToLineStart);
      await ed.press('ControlOrMeta+b');
      await ed.press(KEYS.lineEnd);
      await ed.enter();
      await ed.type('## a heading typed on info');
      await ed.enter();
      await ed.pick('2x2');
    });

    expect(sent).toEqual([]);
    await expect(ed.root.locator('strong', { hasText: /^typed on info$/ })).toHaveCount(1);
    await expect(ed.root.locator('h2', { hasText: 'a heading typed on info' })).toHaveCount(1);
    await expect(ed.root.locator('table')).toHaveCount(tables + 1);

    await ed.reload();
    expect(await ed.state()).toEqual(original);
    await expect(ed.root).not.toContainText('typed on info');
  });

for (const spelling of ['Info', 'INFO', 'iNfO']) {
  test(`info: /${spelling} redirects permanently to /info`, async ({ request }) => {
    const response = await request.get(`/${spelling}`, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe('/info');
  });
}

test('info: loading it logs no document.load', async ({ ed, page }) => {
  await page.goto('/info');
  await ed.ready();
  // A document opened after it logs its load, so a load of /info would have been logged by then
  await ed.open();
  await waitForRecords({ slug: ed.slug, event: 'document.load' });
  expect(await records({ slug: 'info', event: 'document.load' })).toEqual([]);
});

test('info: no hydration warning or console error while it loads and the editor takes over',
  async ({ ed, page, problems }) => {
    await page.goto('/info');
    await ed.ready();
    await page.waitForTimeout(500);
    expect(problems).toEqual([]);
  });

/** Where each block of the content is drawn: the first .editor-input's children */
function blockBoxes(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('.editor-input')!;
    return {
      page: document.documentElement.scrollHeight,
      blocks: [...root.children].map((block) => {
        const { x, y, width, height } = block.getBoundingClientRect();
        return [block.tagName, x, y + scrollY, width, height];
      }),
    };
  });
}

test('info: nothing moves when the editor takes over from the HTML', async ({ ed, page }) => {
  // Chromium reports layout shifts; the other browsers don't, and the boxes below cover them all.
  // Shifts of the page's content (main) count. The navbar's logo shifts as it loads on every page,
  // documents included, which is not the info page's doing.
  await page.addInitScript(() => {
    (window as any).__shift = 0;
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as any[]) {
        const inMain = (entry.sources ?? []).some((source: any) => source.node?.closest?.('main')
          || source.node?.parentElement?.closest('main'));
        if (!entry.hadRecentInput && inMain) (window as any).__shift += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  // The HTML alone, as it is drawn before any script runs
  const scripts = (url: URL) => url.pathname.startsWith('/_next/') && url.pathname.endsWith('.js');
  await page.route(scripts, (route) => route.abort());
  await page.goto('/info');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page.locator('.editor-input[contenteditable]')).toBeHidden();
  const html = await blockBoxes(page);
  await page.unroute(scripts);

  await page.goto('/info');
  await ed.ready();
  const editor = await blockBoxes(page);
  expect(html.blocks.length).toBeGreaterThan(40);
  expect(editor).toEqual(html);
  expect(await page.evaluate(() => (window as any).__shift)).toBe(0);
});

// One server and DynamoDB proxy for these tests, which count the database calls ------------------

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

  test('info: loading it makes no DynamoDB request', async ({ ed, page }) => {
    const before = proxy.all().length;
    await page.goto(`${app.url}/info`);
    await ed.ready();
    await page.reload();
    await ed.ready();
    expect(proxy.all().slice(before)).toEqual([]);
  });

  test('info: a forged save to info, Info or INFO is refused as read-only, before any database call',
    async ({ page }) => {
      await page.goto(`${app.url}/robots.txt`);
      const before = proxy.all().length;
      for (const slug of ['info', 'Info', 'INFO']) {
        const answer = await postSave(page, {
          slug, tab: `forged-${newSlug()}`, seq: 1, revision: null, content: doc(p('forged')),
        });
        expect(answer).toEqual({ status: 200, result: { status: 'read-only' } });
        for (const isNew of [true, false]) {
          const status = await send(page, legacySave(app.url, 'forged-action', [slug, doc(p('forged')), false, isNew]));
          // As for a locked document: 0.3.0 tabs take it as saved, and nothing is written
          expect(status).toBe(204);
        }
      }
      expect(proxy.all().slice(before)).toEqual([]);
      expect(await getStoredItem('info')).toBeNull();
    });
});
