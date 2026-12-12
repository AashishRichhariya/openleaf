/*
 * The 404 page (app/not-found): names that are never documents (reserved, too long) and paths no
 * route serves. It says the page isn't available, offers another address (openleaf.xyz/[name] →, the
 * address form shared with the info page: what it does on both pages is in address-form.spec.ts) and
 * the info page. Pages open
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
  // React has the form once the example names move
  await expect(page.locator('.address-form-example')).toBeVisible();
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

// 0.8.0: the random suggestion drawn on every load (Tab or → put it in, an empty box opened it, a
// tip said so while focused with a keyboard) gave way to the example names typed in a loop, the same
// on both pages: address-form.spec.ts. Tab with a name typed still moves on as usual.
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

// 0.8.0: the "Give me a blank page" link is gone, as an empty box and Enter opens a new document
// with a random name (address-form.spec.ts)
test('not found: the only link under the box is "What is openleaf?", centred under it', async ({ page }) => {
  await openNotFound(page);
  const links = page.locator('.not-found-links a');
  await expect(links).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Give me a blank page' })).toHaveCount(0);
  const link = (await links.first().boundingBox())!;
  const row = (await page.locator('.address-form-row').boundingBox())!;
  expect(Math.abs((link.x + link.width / 2) - (row.x + row.width / 2))).toBeLessThanOrEqual(1);
});

test('not found: "What is openleaf?" opens the info page', async ({ ed, page }) => {
  await openNotFound(page);
  await page.getByRole('link', { name: 'What is openleaf?' }).click();
  await page.waitForURL('**/info');
  await ed.ready();
});
