/*
 * The address form (app/components/address-form, 0.8.0): openleaf.xyz/[name] →, under "Welcome to
 * openleaf" on the info page and on the 404 page. Example names type themselves into the empty box
 * in a loop, with a caret, the box empties when focused, and an empty box opens a new document with
 * a random name. On the info page it opens in a new tab, on the 404 page in the same tab. What only
 * the 404 page does is in not-found.spec.ts.
 */

import { EXAMPLE_NAMES, TYPING } from '../../../app/components/address-form/examples';
import {
  typewriterStart, typewriterStep, typewriterWait,
} from '../../../app/components/address-form/useTypewriter';
import { newSlug } from '../support/db';
import { Editor } from '../support/editor';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

const input = (page: Page) => page.locator('.address-form-input');
const go = (page: Page) => page.getByRole('button', { name: 'Open' });
const hint = (page: Page) => page.locator('.address-form-hint');
/** The example names while they move, drawn over the empty box, and their caret */
const example = (page: Page) => page.locator('.address-form-example');
const caret = (page: Page) => page.locator('.address-form-caret');

const TIP = 'Type any name, or press Enter for a random page.';
const RANDOM_NAME = /^\/[a-z]+(-[a-z]+)+$/;
const [FIRST, SECOND] = EXAMPLE_NAMES;

/** The pages with the form, and whether it opens a new tab there */
const PAGES = {
  info: { path: '/info', newTab: true },
  '404': { path: '/humans.txt', newTab: false },
};

type Where = keyof typeof PAGES;

/** Opens the page once React has the form (the names move then, unless motion is reduced) */
async function openForm(page: Page, where: Where, { still = false } = {}): Promise<void> {
  await page.goto(PAGES[where].path);
  if (where === 'info') await new Editor(page).ready();
  await expect(input(page)).toBeVisible();
  if (!still) await expect(example(page)).toBeVisible();
}

/** The document `act` opens: in a new tab on the info page, in this one on the 404 page */
async function opened(page: Page, where: Where, act: () => Promise<void>): Promise<Editor> {
  let tab = page;
  if (PAGES[where].newTab) {
    [tab] = await Promise.all([page.context().waitForEvent('page'), act()]);
  } else {
    const from = page.url();
    await act();
    await page.waitForURL((url) => url.href !== from);
  }
  const ed = new Editor(tab);
  await ed.ready();
  // The document's name, as Editor.open sets it
  ed.slug = decodeURIComponent(new URL(tab.url()).pathname.slice(1));
  return ed;
}

// Scenario: what a user does ----------------------------------------------------------------------

scenario('info: a name typed in the address box opens its document in a new tab, which saves', async (ed) => {
  const { page } = ed;
  // Still, so that what is recorded doesn't depend on where the example names are
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openForm(page, 'info', { still: true });
  const name = newSlug();
  await input(page).click();
  await page.keyboard.type(name);
  const mine = await opened(page, 'info', () => page.keyboard.press('Enter'));
  await mine.root.click();
  await mine.type('written after the info page');
  await mine.saved();
  const where = new URL(mine.page.url()).pathname === `/${name}` ? 'the name typed' : mine.page.url();
  await mine.page.close();
  await page.bringToFront();
  // The name is new on every run: the box is recorded empty
  await expect(input(page)).toHaveValue(name);
  await input(page).fill('');
  return `new tab: ${where}; this tab: ${new URL(page.url()).pathname}`;
}, { persist: false });

// The names ---------------------------------------------------------------------------------------

test('address form: 20 example names, give-it-a-try first and anything-you-like last, two in a row never sharing a word',
  () => {
    expect(EXAMPLE_NAMES).toHaveLength(20);
    expect(FIRST).toBe('give-it-a-try');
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
    const shown: string[] = [FIRST];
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
    expect(shown).toEqual([...words, FIRST]);

    const wait = (label: string) => waits.find(([what]) => what === label)?.[1];
    expect(wait('shown give-it-a-try')).toBe(TYPING.holdTyped);
    expect(wait('erasing give-it-a-tr')).toBe(TYPING.erasePerChar);
    expect(wait('typing grocery-lis')).toBe(TYPING.typePerChar);
    // Every name shown for holdTyped, but the last one, shown longer before the loop starts again
    const holds = waits.filter(([what]) => what.startsWith('shown ')).map(([, ms]) => ms);
    const others = Array(words.length - 1).fill(TYPING.holdTyped);
    expect(holds).toEqual([...others, TYPING.holdLastTyped]);
    expect(TYPING.holdLastTyped).toBeGreaterThan(TYPING.holdTyped);
    // The box empty for holdErased between every two names, the last and the first included
    const empties = waits.filter(([what]) => what === 'empty ').map(([, ms]) => ms);
    expect(empties).toEqual(Array(words.length).fill(TYPING.holdErased));
    expect(TYPING.holdTyped).toBeGreaterThan(TYPING.holdErased);
  });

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

// On both pages -----------------------------------------------------------------------------------

for (const where of Object.keys(PAGES) as Where[]) {
  const label = where === 'info' ? 'info' : 'not found';
  const tab = PAGES[where].newTab ? 'in a new tab' : 'in the same tab';

  test(`${label}: the example names type themselves into the box, letter by letter, with a caret`, async ({ page }) => {
    // Every text the moving example shows, noted in the page as it changes
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as any).__examples = seen;
      new MutationObserver(() => {
        const shown = document.querySelector('.address-form-example');
        const text = shown?.textContent;
        if (shown && text !== seen.at(-1)) seen.push(text!);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await openForm(page, where);
    await expect(input(page)).toHaveValue('');
    await expect(input(page)).not.toBeFocused();
    // While the names move, the placeholder is empty: they are drawn over the box instead
    await expect(input(page)).toHaveAttribute('placeholder', '');
    await expect(caret(page)).toBeVisible();
    const seen = () => page.evaluate(() => (window as any).__examples as string[]);
    await expect.poll(async () => (await seen()).includes(SECOND), { timeout: 10_000 }).toBe(true);

    // The first name, erased letter by letter down to the caret alone, then the second typed letter
    // by letter
    const expected = [
      FIRST,
      ...Array.from({ length: FIRST.length }, (_, index) => FIRST.slice(0, -1 - index)),
      ...Array.from({ length: SECOND.length }, (_, index) => SECOND.slice(0, index + 1)),
    ];
    const shown = await seen();
    expect(shown.slice(0, shown.indexOf(SECOND) + 1)).toEqual(expected);
  });

  test(`${label}: the caret is drawn right after the last letter, as the box's own caret`, async ({ page }) => {
    await openForm(page, where);
    // Measured while letters show: between two names the caret is alone
    const measure = () => page.evaluate(() => {
      const shown = document.querySelector('.address-form-example');
      if (!(shown?.firstChild instanceof Text)) return null;
      const caretBox = shown.querySelector('.address-form-caret')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(shown.firstChild);
      const text = range.getBoundingClientRect();
      const input = document.querySelector('.address-form-input')!.getBoundingClientRect();
      return {
        gap: caretBox.left - text.right,
        width: caretBox.width,
        height: caretBox.height,
        fontSize: parseFloat(getComputedStyle(shown).fontSize),
        color: getComputedStyle(shown.querySelector('.address-form-caret')!).backgroundColor,
        caretColor: getComputedStyle(document.querySelector('.address-form-input')!).caretColor,
        inInput: caretBox.top >= input.top && caretBox.bottom <= input.bottom,
      };
    });
    let box: Awaited<ReturnType<typeof measure>> = null;
    await expect.poll(async () => (box = await measure()) !== null, { intervals: [20] }).toBe(true);
    box = box!;
    expect(box.gap).toBeGreaterThanOrEqual(0);
    expect(box.gap).toBeLessThanOrEqual(0.5);
    expect(box.width).toBe(1);
    expect(box.height).toBeCloseTo(box.fontSize * 1.3125, 0);
    expect(box.color).toBe(box.caretColor);
    expect(box.inInput).toBe(true);
  });

  test(`${label}: focusing the box empties it and stops the typing, and leaving it empty starts it again`,
    async ({ page }) => {
      await openForm(page, where);
      await input(page).focus();
      await expect(input(page)).toHaveAttribute('placeholder', '');
      await page.waitForTimeout(TYPING.holdTyped + 500);
      await expect(input(page)).toHaveAttribute('placeholder', '');
      // Focus on → is still focus in the form
      await page.keyboard.press('Tab');
      await expect(go(page)).toBeFocused();
      await expect(input(page)).toHaveAttribute('placeholder', '');

      await expect(example(page)).toHaveCount(0);

      await page.locator('h1').click();
      await expect(example(page)).toBeVisible();
      const after = await example(page).textContent();
      const now = () => example(page).textContent();
      await expect.poll(now, { timeout: 5000 }).not.toBe(after);
    });

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test(`${label}: with reduced motion, the box shows give-it-a-try, still, without a caret`, async ({ page }) => {
      await openForm(page, where, { still: true });
      for (let i = 0; i < 6; i += 1) {
        await expect(input(page)).toHaveAttribute('placeholder', FIRST);
        await expect(example(page)).toHaveCount(0);
        await page.waitForTimeout(400);
      }
    });
  });

  test(`${label}: the Enter tip shows while the box is empty, focused or not, and goes once a name is typed`,
    async ({ page }) => {
      await openForm(page, where);
      await expect(hint(page)).toHaveText(TIP);
      await expect(hint(page)).toBeVisible();
      await input(page).focus();
      await expect(hint(page)).toHaveText(TIP);
      await expect(hint(page)).toBeVisible();
      await page.keyboard.type('x');
      await expect(hint(page)).toHaveText('');
      await page.keyboard.press('Backspace');
      await expect(hint(page)).toHaveText(TIP);
    });

  test(`${label}: Enter in the empty box opens a new document with a random name ${tab}`, async ({ context, page }) => {
    await openForm(page, where);
    await expect(go(page)).toBeEnabled();
    await input(page).focus();
    const mine = await opened(page, where, () => page.keyboard.press('Enter'));
    const name = new URL(mine.page.url()).pathname;
    expect(name).toMatch(RANDOM_NAME);
    expect(EXAMPLE_NAMES).not.toContain(name.slice(1));
    await expect(mine.root).toHaveText('');
    if (PAGES[where].newTab) expect(new URL(page.url()).pathname).toBe(PAGES[where].path);
    else expect(context.pages()).toHaveLength(1);
  });

  test(`${label}: → opens the name typed ${tab}, trimmed and encoded`, async ({ context, page }) => {
    const name = `My notes ${newSlug()}`;
    await openForm(page, where);
    await input(page).fill(`  ${name} `);
    const mine = await opened(page, where, () => go(page).click());
    expect(new URL(mine.page.url()).pathname).toBe(`/${encodeURIComponent(name)}`);
    await expect(mine.page).toHaveTitle(`openleaf | ${name}`);
    if (PAGES[where].newTab) {
      expect(new URL(page.url()).pathname).toBe(PAGES[where].path);
      await expect(input(page)).toHaveValue(`  ${name} `);
    } else {
      expect(context.pages()).toHaveLength(1);
    }
  });

  test(`${label}: Tab and → in the empty box put nothing in, and Tab moves on`, async ({ page }) => {
    await openForm(page, where);
    await input(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(input(page)).toHaveValue('');
    await page.keyboard.press('Tab');
    await expect(input(page)).toHaveValue('');
    await expect(go(page)).toBeFocused();
  });

  const REFUSED: [string, string][] = [
    ['robots.txt', 'This name is not available. Try another one.'],
    ['Sitemap.xml', 'This name is not available. Try another one.'],
    ['llms.txt', 'This name is not available. Try another one.'],
    ['favicon.ico', 'This name is not available. Try another one.'],
    ['notes/today', 'A name can\'t contain "/".'],
  ];

  test(`${label}: names for crawlers and broken addresses are refused, → disabled`, async ({ page }) => {
    await openForm(page, where);
    for (const [name, says] of REFUSED) {
      await input(page).fill(name);
      await expect(hint(page), name).toHaveText(says);
      await expect(go(page), name).toBeDisabled();
    }
    await input(page).fill('');
    await expect(go(page)).toBeEnabled();
  });

  test(`${label}: "info", in any case, is allowed and opens the info page ${tab}`, async ({ page }) => {
    await openForm(page, where);
    await input(page).fill('Info');
    await expect(input(page)).toHaveAttribute('aria-invalid', 'false');
    await expect(go(page)).toBeEnabled();
    const info = await opened(page, where, () => input(page).press('Enter'));
    expect(new URL(info.page.url()).pathname).toBe('/info');
  });
}
