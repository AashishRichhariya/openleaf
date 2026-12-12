/*
 * The 404 page (app/not-found): names that are never documents (reserved, too long) and paths no
 * route serves. It says the page isn't available, offers another address (openleaf.xyz/[name] →,
 * with a random suggestion as the placeholder: the shared address form, see address-form.spec.ts),
 * a blank page and the info page. Pages open
 * /humans.txt, not /favicon.ico: browsers abort their own requests for /favicon.ico.
 */

import { newSlug } from '../support/db';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

const TOO_LONG = 'a'.repeat(2049);

/** One URL of each kind that answers 404 */
const NOT_FOUND = {
  reserved: '/humans.txt',
  'reserved, uppercase': '/ADS.TXT',
  'too long': `/${TOO_LONG}`,
  'no route': '/a/b',
};

const input = (page: Page) => page.locator('.address-form-input');
const go = (page: Page) => page.getByRole('button', { name: 'Open' });
const hint = (page: Page) => page.locator('.address-form-hint');

async function openNotFound(page: Page, path = '/humans.txt'): Promise<void> {
  await page.goto(path);
  await expect(input(page)).toBeVisible();
}

// Scenario: what a user does ----------------------------------------------------------------------

scenario('not found: a name typed in the address box opens its document, which saves', async (ed) => {
  await openNotFound(ed.page);
  await input(ed.page).click();
  await ed.page.keyboard.type(ed.slug);
  await ed.page.keyboard.press('Enter');
  await ed.page.waitForURL(`**/${ed.slug}`);
  await ed.ready();
  await ed.root.click();
  await ed.type('written after a 404');
});

// Rules --------------------------------------------------------------------------------------------

for (const [kind, path] of Object.entries(NOT_FOUND)) {
  test(`not found: ${kind} answers 404 with the openleaf page, not indexed`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page isn\'t available.');
    await expect(page).toHaveTitle('openleaf | not available');
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute('content', /noindex/);
    // The site's navbar, as on every page
    await expect(page.locator('.navbar-logo a')).toHaveAttribute('href', '/');
    await expect(input(page)).toBeVisible();
    await expect(page.locator('.editor-input')).toHaveCount(0);
  });
}

test('not found: the suggestion is a random name, new on every load', async ({ page }) => {
  for (const path of ['/a/b', '/humans.txt']) {
    const seen = new Set<string>();
    for (let i = 0; i < 4; i += 1) {
      await openNotFound(page, path);
      const suggestion = await input(page).getAttribute('placeholder');
      expect(suggestion, path).toMatch(/^[a-z]+(-[a-z]+)+$/);
      seen.add(suggestion!);
    }
    expect(seen.size, path).toBeGreaterThan(2);
  }
});

// 0.8.0: → was disabled until a name was typed; an empty box now opens the suggestion
test('not found: the box starts empty and unfocused, and → is enabled: an empty box opens the suggestion', async ({ page }) => {
  await openNotFound(page);
  await expect(input(page)).toHaveValue('');
  await expect(input(page)).not.toBeFocused();
  await expect(go(page)).toBeEnabled();
  await input(page).fill('   ');
  await expect(go(page)).toBeEnabled();
  await input(page).fill('my-notes');
  await expect(go(page)).toBeEnabled();
});

test('not found: Enter in the empty box opens the suggestion, in the same tab', async ({ context, ed, page }) => {
  await openNotFound(page, '/a/b');
  const suggestion = await input(page).getAttribute('placeholder');
  await input(page).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(`**/${suggestion}`);
  await ed.ready();
  expect(context.pages()).toHaveLength(1);
});

test('not found: Tab in the empty box puts the suggestion in, and the next Tab moves on', async ({ page }) => {
  await openNotFound(page);
  const suggestion = await input(page).getAttribute('placeholder');
  await input(page).focus();
  await page.keyboard.press('Tab');
  await expect(input(page)).toHaveValue(suggestion!);
  await expect(input(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(go(page)).toBeFocused();
});

test('not found: → (right arrow) in the empty box puts the suggestion in', async ({ page }) => {
  await openNotFound(page);
  const suggestion = await input(page).getAttribute('placeholder');
  await input(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(input(page)).toHaveValue(suggestion!);
});

test('not found: Tab with a name typed, and Shift+Tab, move focus as usual', async ({ page }) => {
  await openNotFound(page);
  await input(page).focus();
  await page.keyboard.type('mine');
  await page.keyboard.press('Tab');
  await expect(input(page)).toHaveValue('mine');
  await expect(go(page)).toBeFocused();

  await input(page).fill('');
  await input(page).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(input(page)).toHaveValue('');
  await expect(input(page)).not.toBeFocused();
});

const REFUSED: [string, string][] = [
  ['ads.txt', 'This name is not available. Try another one.'],
  ['ROBOTS.TXT', 'This name is not available. Try another one.'],
  ['notes/today', 'A name can\'t contain "/".'],
  ['..', 'Pick a name with letters or numbers.'],
  [TOO_LONG, 'That name is too long.'],
];

for (const [name, says] of REFUSED) {
  test(`not found: ${name.length > 20 ? 'a name too long' : `"${name}"`} is refused with a hint`, async ({ page }) => {
    await openNotFound(page);
    await input(page).fill(name);
    await expect(hint(page)).toHaveText(says);
    await expect(input(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(go(page)).toBeDisabled();
    await input(page).press('Enter');
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname).toBe('/humans.txt');
  });
}

test('not found: Enter opens the name typed, as typed, trimmed and encoded', async ({ ed, page }) => {
  const name = `My notes ${newSlug()}`;
  await openNotFound(page);
  await input(page).fill(`  ${name} `);
  await input(page).press('Enter');
  await page.waitForURL((url) => url.pathname === `/${encodeURIComponent(name)}`);
  await ed.ready();
  await expect(page).toHaveTitle(`openleaf | ${name}`);
});

test('not found: → opens the suggestion once it is put in', async ({ ed, page }) => {
  await openNotFound(page, '/a/b');
  const suggestion = await input(page).getAttribute('placeholder');
  await input(page).focus();
  await page.keyboard.press('Tab');
  await go(page).click();
  await page.waitForURL(`**/${suggestion}`);
  await ed.ready();
});

test('not found: "Give me a blank page" opens a new empty document in the same tab', async ({ context, ed, page }) => {
  await openNotFound(page);
  const link = page.getByRole('link', { name: 'Give me a blank page' });
  await expect(link).toHaveAttribute('href', '/');
  await expect(link).not.toHaveAttribute('target');
  await link.click();
  await page.waitForURL((url) => /^\/[a-z]+(-[a-z]+)+$/.test(url.pathname));
  await ed.ready();
  await expect(ed.root).toHaveText('');
  expect(context.pages()).toHaveLength(1);
});

test('not found: "What is openleaf?" opens the info page', async ({ ed, page }) => {
  await openNotFound(page);
  await page.getByRole('link', { name: 'What is openleaf?' }).click();
  await page.waitForURL('**/info');
  await ed.ready();
});

// 0.8.0: the hint showed only while the empty box was focused, with a keyboard
test('not found: the Enter tip shows while the box is empty, the Tab tip instead while focused with a keyboard',
  async ({ page }) => {
    await openNotFound(page);
    await expect(hint(page)).toHaveText(/Type any name, or press Enter for a random page\./);
    await expect(page.getByText('Type any name, or press Enter for a random page.')).toBeVisible();
    await expect(page.getByText('Type any name, or press Tab for the suggestion.')).toBeHidden();
    await input(page).focus();
    await expect(page.getByText('Type any name, or press Tab for the suggestion.')).toBeVisible();
    await expect(page.getByText('Type any name, or press Enter for a random page.')).toBeHidden();
    await page.keyboard.type('x');
    await expect(hint(page)).toHaveText('');
    await page.keyboard.press('Backspace');
    await page.locator('#not-found-title').click();
    await expect(page.getByText('Type any name, or press Enter for a random page.')).toBeVisible();
  });

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } });

  test('not found: on a phone, the Enter tip shows also while the box is focused', async ({ browserName, page }) => {
    test.skip(browserName === 'firefox', 'Firefox has no mobile emulation (isMobile)');
    await openNotFound(page);
    await input(page).focus();
    await expect(page.getByText('Type any name, or press Enter for a random page.')).toBeVisible();
    await expect(page.getByText('Type any name, or press Tab for the suggestion.')).toBeHidden();
  });
});
