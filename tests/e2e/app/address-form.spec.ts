/*
 * The address form (app/components/address-form, 0.8.0) on the info page: openleaf.xyz/[name] →
 * under "Welcome to openleaf". Example names type themselves into the empty box in a loop, the box
 * empties when focused, and it opens the visitor's own document in a new tab (an empty box: a new
 * document with a random name). The 404 page's use of the same form is in not-found.spec.ts, and
 * the rules on names both share are here.
 */

import { EXAMPLE_NAMES, TYPING } from '../../../app/components/address-form/examples';
import {
  typewriterStart, typewriterStep, typewriterWait,
} from '../../../app/components/address-form/useTypewriter';
import { newSlug } from '../support/db';
import { Editor } from '../support/editor';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

import type { BrowserContext, Page } from '@playwright/test';

const input = (page: Page) => page.locator('.address-form-input');
const go = (page: Page) => page.getByRole('button', { name: 'Open' });
const hint = (page: Page) => page.locator('.address-form-hint');

const ENTER_TIP = 'Type any name, or press Enter for a random page.';
const RANDOM_NAME = /^\/[a-z]+(-[a-z]+)+$/;

async function openInfo(page: Page): Promise<void> {
  await page.goto('/info');
  await new Editor(page).ready();
}

/** The tab `act` opens, once its editor is ready */
async function newTab(context: BrowserContext, act: () => Promise<void>): Promise<Editor> {
  const [tab] = await Promise.all([context.waitForEvent('page'), act()]);
  const ed = new Editor(tab);
  await ed.ready();
  return ed;
}

// Scenario: what a user does ----------------------------------------------------------------------

scenario('info: a name typed in the address box opens its document in a new tab, which saves', async (ed) => {
  const { page } = ed;
  await openInfo(page);
  const name = newSlug();
  await input(page).click();
  await page.keyboard.type(name);
  const mine = await newTab(page.context(), () => page.keyboard.press('Enter'));
  await mine.root.click();
  await mine.type('written after the info page');
  await mine.saved();
  const opened = new URL(mine.page.url()).pathname === `/${name}` ? 'the name typed' : mine.page.url();
  await mine.page.close();
  await page.bringToFront();
  return `new tab: ${opened}; this tab: ${new URL(page.url()).pathname}`;
}, { persist: false });

// The names ---------------------------------------------------------------------------------------

test('address form: 20 example names, give-it-a-try first and anything-you-like last, two in a row never sharing a word',
  () => {
    expect(EXAMPLE_NAMES).toHaveLength(20);
    expect(EXAMPLE_NAMES[0]).toBe('give-it-a-try');
    expect(EXAMPLE_NAMES.at(-1)).toBe('anything-you-like');
    expect(new Set(EXAMPLE_NAMES).size).toBe(20);
    const sharing = EXAMPLE_NAMES.flatMap((name, index) => {
      const next = EXAMPLE_NAMES[(index + 1) % EXAMPLE_NAMES.length];
      const words = new Set(name.split('-'));
      return next.split('-').some((word) => words.has(word)) ? [`${name} → ${next}`] : [];
    });
    expect(sharing).toEqual([]);
    for (const name of EXAMPLE_NAMES) expect(name).toMatch(/^[a-z]+(-[a-z]+)+$/);
  });

test('address form: the typing erases and types every name in order, letter by letter, and comes back to the first',
  () => {
    const words = EXAMPLE_NAMES;
    let at = typewriterStart(words);
    const shown: string[] = [words[0]];
    const waits: [string, number][] = [];
    for (let step = 0; step < 2000 && !(shown.length > 1 && at.index === 0 && at.phase === 'shown'); step += 1) {
      const text = words[at.index].slice(0, at.length);
      waits.push([`${at.phase} ${text}`, typewriterWait(at, words)]);
      const next = typewriterStep(at, words);
      const nextText = words[next.index].slice(0, next.length);
      // One letter at a time
      expect(Math.abs(nextText.length - text.length), `${text} → ${nextText}`).toBe(1);
      if (next.phase === 'shown') shown.push(nextText);
      at = next;
    }
    expect(shown).toEqual([...words, words[0]]);

    const wait = (label: string) => waits.find(([what]) => what === label)?.[1];
    expect(wait('shown give-it-a-try')).toBe(TYPING.holdTyped);
    expect(wait('erasing give-it-a-tr')).toBe(TYPING.erasePerChar);
    expect(wait('typing grocery-lis')).toBe(TYPING.typePerChar);
    // The box empty: a short gap between names, a longer one before the loop starts again
    const empties = waits.filter(([what]) => what === 'empty ').map(([, ms]) => ms);
    const between = Array(words.length - 1).fill(TYPING.holdErased);
    expect(empties).toEqual([...between, TYPING.holdBeforeLoop]);
    expect(TYPING.holdBeforeLoop).toBeGreaterThan(TYPING.holdErased);
    expect(TYPING.holdTyped).toBeGreaterThan(TYPING.holdErased);
  });

// On the info page --------------------------------------------------------------------------------

test('info: the HTML has the title, then the address box showing give-it-a-try, above the editor', async ({ request }) => {
  const html = await (await request.get('/info')).text();
  const title = html.indexOf('<h1 id="info-title"');
  const box = html.search(/<input[^>]*placeholder="give-it-a-try"/);
  const editor = html.indexOf('class="editor-input"');
  expect(title).toBeGreaterThan(-1);
  expect(html.match(/<h1\b/g)).toHaveLength(1);
  expect(html).toMatch(/<h1 id="info-title"[^>]*>Welcome to openleaf<\/h1>/);
  expect(box).toBeGreaterThan(title);
  expect(editor).toBeGreaterThan(box);
});

test('info: the example names type themselves into the box, one after the other', async ({ page }) => {
  // Every placeholder the box shows, noted in the page as it changes
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as any).__placeholders = seen;
    new MutationObserver((changes) => {
      for (const change of changes) {
        const target = change.target as HTMLElement;
        if (!target.classList?.contains('address-form-input')) continue;
        seen.push(target.getAttribute('placeholder') ?? '');
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['placeholder'] });
  });
  await openInfo(page);
  await expect(input(page)).toHaveValue('');
  await expect(input(page)).not.toBeFocused();
  const seen = () => page.evaluate(() => (window as any).__placeholders as string[]);
  const reachedSecond = async () => (await seen()).includes(EXAMPLE_NAMES[1]);
  await expect.poll(reachedSecond, { timeout: 10_000 }).toBe(true);

  // From the first name, erased letter by letter, to the second, typed letter by letter
  const [first, second] = EXAMPLE_NAMES;
  const shown = await seen();
  const upTo = shown.indexOf(second);
  const expected = [
    ...Array.from({ length: first.length }, (_, index) => first.slice(0, first.length - 1 - index)),
    ...Array.from({ length: second.length }, (_, index) => second.slice(0, index + 1)),
  ];
  expect(shown.slice(0, upTo + 1)).toEqual(expected);
});

test('info: focusing the box empties it and stops the typing, and leaving it empty starts it again', async ({ page }) => {
  await openInfo(page);
  await input(page).focus();
  await expect(input(page)).toHaveAttribute('placeholder', '');
  await page.waitForTimeout(TYPING.holdTyped + 500);
  await expect(input(page)).toHaveAttribute('placeholder', '');
  // Focus on → is still focus in the form
  await page.keyboard.press('Tab');
  await expect(go(page)).toBeFocused();
  await expect(input(page)).toHaveAttribute('placeholder', '');

  await page.locator('#info-title').click();
  const after = await input(page).getAttribute('placeholder');
  await expect.poll(() => input(page).getAttribute('placeholder'), { timeout: 5000 }).not.toBe(after);
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('info: with reduced motion, the box shows give-it-a-try, still', async ({ page }) => {
    await openInfo(page);
    for (let i = 0; i < 6; i += 1) {
      await expect(input(page)).toHaveAttribute('placeholder', 'give-it-a-try');
      await page.waitForTimeout(400);
    }
  });
});

test('info: the Enter tip shows while the box is empty, focused or not, and goes once a name is typed', async ({ page }) => {
  await openInfo(page);
  await expect(hint(page)).toHaveText(ENTER_TIP);
  await expect(hint(page)).toBeVisible();
  await input(page).focus();
  await expect(hint(page)).toHaveText(ENTER_TIP);
  await expect(hint(page)).toBeVisible();
  await page.keyboard.type('x');
  await expect(hint(page)).toHaveText('');
  await page.keyboard.press('Backspace');
  await expect(hint(page)).toHaveText(ENTER_TIP);
});

test('info: Enter in the empty box opens a new document with a random name in a new tab', async ({ context, page }) => {
  await openInfo(page);
  await expect(go(page)).toBeEnabled();
  await input(page).focus();
  const mine = await newTab(context, () => page.keyboard.press('Enter'));
  expect(new URL(mine.page.url()).pathname).toMatch(RANDOM_NAME);
  expect(EXAMPLE_NAMES).not.toContain(new URL(mine.page.url()).pathname.slice(1));
  await expect(mine.root).toHaveText('');
  expect(new URL(page.url()).pathname).toBe('/info');
});

test('info: → opens the name typed in a new tab, trimmed and encoded, and this tab stays', async ({ context, page }) => {
  const name = `My notes ${newSlug()}`;
  await openInfo(page);
  await input(page).fill(`  ${name} `);
  const mine = await newTab(context, () => go(page).click());
  expect(new URL(mine.page.url()).pathname).toBe(`/${encodeURIComponent(name)}`);
  await expect(mine.page).toHaveTitle(`openleaf | ${name}`);
  expect(new URL(page.url()).pathname).toBe('/info');
  await expect(input(page)).toHaveValue(`  ${name} `);
});

test('info: Tab in the empty box puts nothing in and moves on', async ({ page }) => {
  await openInfo(page);
  await input(page).focus();
  await page.keyboard.press('Tab');
  await expect(input(page)).toHaveValue('');
  await expect(go(page)).toBeFocused();
  await input(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(input(page)).toHaveValue('');
});

// Names, on both pages ----------------------------------------------------------------------------

const PAGES = { info: '/info', '404': '/humans.txt' };

const REFUSED: [string, string][] = [
  ['robots.txt', 'This name is not available. Try another one.'],
  ['Sitemap.xml', 'This name is not available. Try another one.'],
  ['llms.txt', 'This name is not available. Try another one.'],
  ['favicon.ico', 'This name is not available. Try another one.'],
  ['notes/today', 'A name can\'t contain "/".'],
];

for (const [where, path] of Object.entries(PAGES)) {
  test(`address form (${where}): names for crawlers and broken addresses are refused, → disabled`, async ({ page }) => {
    await page.goto(path);
    // Once React has taken the box over (the info page's editor is ready by then)
    if (where === 'info') await new Editor(page).ready();
    await expect(input(page)).toBeVisible();
    for (const [name, says] of REFUSED) {
      await input(page).fill(name);
      await expect(hint(page), name).toHaveText(says);
      await expect(go(page), name).toBeDisabled();
    }
    await input(page).fill('');
    await expect(go(page)).toBeEnabled();
  });

  test(`address form (${where}): "info", in any case, is allowed and opens the info page`, async ({ context, page }) => {
    await page.goto(path);
    // Once React has taken the box over (the info page's editor is ready by then)
    if (where === 'info') await new Editor(page).ready();
    await expect(input(page)).toBeVisible();
    await input(page).fill('Info');
    await expect(input(page)).toHaveAttribute('aria-invalid', 'false');
    await expect(go(page)).toBeEnabled();
    if (where === 'info') {
      const info = await newTab(context, () => input(page).press('Enter'));
      expect(new URL(info.page.url()).pathname).toBe('/info');
    } else {
      await input(page).press('Enter');
      await page.waitForURL('**/info');
    }
  });
}
