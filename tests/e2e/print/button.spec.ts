/*
 * Save as PDF (0.10.0): the navbar's button (components/print). Where it shows, how it looks next to
 * the other icons, what a click or a key does, and the page's title while printing, which browsers
 * name the PDF after. window.print is replaced by a stand-in (support/print.ts): a real one would
 * block the test. Umami's save-pdf event is in app/umami-events.spec.ts, the print styles in
 * print.spec.ts and pdf.spec.ts.
 */

import { INFO_TITLE } from '../../../app/utils/site';
import { newSlug } from '../support/db';
import { doc, p } from '../support/doc';
import { printTitles, stubPrint, stubPrintNow } from '../support/print';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

const button = (page: Page) => page.locator('nav button.save-pdf-button');

/** Prints started since the page loaded, as the stand-in counts them */
const prints = async (page: Page) => (await printTitles(page)).length;

/** What the browser does around its own print (Ctrl/Cmd+P, its menu), which headless can't open */
const browserPrint = (page: Page) => page.evaluate(() => {
  window.dispatchEvent(new Event('beforeprint'));
  const title = document.title;
  window.dispatchEvent(new Event('afterprint'));
  return title;
});

// Scenarios: what a user does ---------------------------------------------------------------------

scenario('save-pdf: printing a document with the button', async (ed) => {
  const { page } = ed;
  await stubPrintNow(page);
  await button(page).click();
  const titles = await printTitles(page);
  return `prints: ${titles.length}; the title while printing is the name: ${titles[0] === ed.slug}; `
    + `after: ${await page.title() === `openleaf | ${ed.slug}`}`;
}, { content: doc(p('A page to keep as a PDF.')) });

scenario('save-pdf: printing a document with Ctrl/Cmd+P', async (ed) => {
  const { page } = ed;
  await ed.root.click();
  // Headless browsers open no print dialog for the keys: the page gets them, then what the browser
  // does around a print follows
  await page.keyboard.press('ControlOrMeta+p');
  const title = await browserPrint(page);
  return `the title while printing is the name: ${title === ed.slug}; `
    + `after: ${await page.title() === `openleaf | ${ed.slug}`}`;
}, { content: doc(p('A page to keep as a PDF.')) });

// Rules --------------------------------------------------------------------------------------------

test('save-pdf: the button is first in the navbar, before the info and GitHub links', async ({ ed, page }) => {
  await ed.open();
  const order = await page.locator('.navbar-links > *').evaluateAll((items) =>
    items.map((item) => item.querySelector('button, a')!.getAttribute('aria-label')));
  expect(order).toEqual(['Save as PDF', 'How does it work?', 'openleaf on GitHub']);
  await expect(button(page)).toHaveAttribute('type', 'button');
});

test('save-pdf: labelled Save as PDF, with the tooltip Save as PDF, read once', async ({ ed, page }) => {
  await ed.open();
  await expect(button(page)).toHaveAccessibleName('Save as PDF');
  // The tooltip only repeats the label, so it doesn't describe the button too
  await expect(button(page)).toHaveAccessibleDescription('');
  await button(page).hover();
  await expect(page.locator('[role="tooltip"]', { hasText: 'Save as PDF' })).toBeVisible();
});

// The PoC's final icon (decision 3 of the brief): a rounded arrow into a tray, cut out of a circle
test('save-pdf: the icon is the agreed drawing', async ({ ed, page }) => {
  await ed.open();
  const svg = await button(page).locator('svg').evaluate((icon) => {
    const mask = icon.querySelector('mask')!;
    const group = mask.querySelector('g')!;
    return {
      viewBox: icon.getAttribute('viewBox'),
      ariaHidden: icon.getAttribute('aria-hidden'),
      fill: icon.getAttribute('fill'),
      maskUsed: icon.querySelector(':scope > circle')!.getAttribute('mask') === `url(#${mask.id})`,
      circles: [...icon.querySelectorAll('circle')].map((c) => [c.getAttribute('cx'), c.getAttribute('cy'), c.getAttribute('r')]),
      transform: group.getAttribute('transform'),
      stroke: [group.getAttribute('stroke'), group.getAttribute('stroke-width'),
        group.getAttribute('stroke-linecap'), group.getAttribute('stroke-linejoin')],
      paths: [...group.querySelectorAll('path')].map((path) => path.getAttribute('d')),
    };
  });
  expect(svg).toEqual({
    viewBox: '0 0 280 280',
    ariaHidden: 'true',
    fill: 'currentColor',
    maskUsed: true,
    circles: [['140', '140', '140'], ['140', '140', '140']],
    transform: 'translate(140 140) scale(0.9) translate(-140 -140)',
    stroke: ['#000', '34', 'round', 'round'],
    paths: [
      'M140 65.75V158.6',
      'M101 119.6L140 158.6L179 119.6',
      'M83.25 175.56V196.75Q83.25 214.25 100.75 214.25H179.25Q196.75 214.25 196.75 196.75V175.56',
    ],
  });
});

test('save-pdf: the button has the size, colour and hover colour of the links next to it', async ({ ed, page }) => {
  await ed.open();
  const looks = async () => page.locator('.navbar-links > *').evaluateAll((items) => items.map((item) => {
    const control = item.querySelector('button, a')!;
    const icon = control.querySelector('svg')!.getBoundingClientRect();
    return { color: getComputedStyle(control).color, width: icon.width, height: icon.height };
  }));
  const [pdf, info, github] = await looks();
  expect(pdf).toEqual(info);
  expect(pdf).toEqual(github);
  await button(page).hover();
  await page.waitForTimeout(300);
  const hovered = await button(page).evaluate((control) => getComputedStyle(control).color);
  await page.locator('nav a[href="/info"]').hover();
  await page.waitForTimeout(300);
  const infoHovered = await page.locator('nav a[href="/info"]').evaluate((link) => getComputedStyle(link).color);
  expect(hovered).toBe(infoHovered);
  expect(hovered).not.toBe(pdf.color);
});

test('save-pdf: keyboard focus shows its tooltip, as on the links', async ({ ed, page }) => {
  await ed.open({ content: doc(p('text')) });
  await button(page).focus();
  await expect(page.locator('[role="tooltip"]', { hasText: 'Save as PDF' })).toBeVisible();
});

test('save-pdf: shown on a document, an empty one and a read-only one', async ({ ed, page }) => {
  for (const options of [{ content: doc(p('text')) }, {}, { content: doc(p('locked')), row: { read_only: true } }]) {
    await ed.open(options);
    await expect(button(page)).toBeVisible();
  }
});

test('save-pdf: shown on the info page, from its HTML before the editor takes over, and after', async ({ ed, page }) => {
  const scripts = (url: URL) => url.pathname.startsWith('/_next/') && url.pathname.endsWith('.js');
  await page.route(scripts, (route) => route.abort());
  await page.goto('/info');
  await expect(page.locator('.editor-input[contenteditable]')).toBeHidden();
  await expect(button(page)).toBeVisible();
  await page.unroute(scripts);
  await page.goto('/info');
  await ed.ready();
  await expect(button(page)).toBeVisible();
});

test('save-pdf: hidden on the 404 page, and the other icons stay where they are', async ({ ed, page }) => {
  const boxes = () => page.locator('nav a[href="/info"], nav a[href*="github.com"]').evaluateAll((links) =>
    links.map((link) => link.getBoundingClientRect().toJSON()));
  await ed.open();
  const onDocument = await boxes();
  await page.goto('/humans.txt');
  await expect(page.locator('.address-form-input')).toBeVisible();
  await expect(button(page)).toBeHidden();
  expect(await boxes()).toEqual(onDocument);
});

for (const width of [200, 320, 390, 1280]) {
  test(`save-pdf: at ${width}px, the logo and three icons fit, side by side, without overlapping`, async ({ ed, page }) => {
    await page.setViewportSize({ width, height: 640 });
    await ed.open();
    const boxes = await page.locator('.navbar-logo img, .navbar-links svg').evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().toJSON()));
    expect(boxes).toHaveLength(4);
    for (const [index, box] of boxes.entries()) {
      expect(box.left, `item ${index}`).toBeGreaterThanOrEqual(0);
      expect(box.right, `item ${index}`).toBeLessThanOrEqual(width);
      if (index > 0) expect(box.left, `item ${index} after ${index - 1}`).toBeGreaterThanOrEqual(boxes[index - 1].right);
    }
  });
}

test('save-pdf: a click prints, once', async ({ ed, page }) => {
  await stubPrint(page);
  await ed.open({ content: doc(p('text')) });
  await button(page).click();
  expect(await prints(page)).toBe(1);
});

test('save-pdf: Enter and Space on the focused button print, once each', async ({ ed, page }) => {
  await stubPrint(page);
  await ed.open({ content: doc(p('text')) });
  await button(page).focus();
  await page.keyboard.press('Enter');
  expect(await prints(page)).toBe(1);
  await page.keyboard.press('Space');
  expect(await prints(page)).toBe(2);
});

test('save-pdf: while the button prints, the title is the document\'s name, then the page\'s title again',
  async ({ ed, page }) => {
    await stubPrint(page);
    await ed.open({ content: doc(p('text')) });
    await button(page).click();
    expect(await printTitles(page)).toEqual([ed.slug]);
    await expect(page).toHaveTitle(`openleaf | ${ed.slug}`);
  });

test('save-pdf: a print from the browser (Ctrl/Cmd+P, its menu) gets the same name, and the title back',
  async ({ ed, page }) => {
    await ed.open({ content: doc(p('text')) });
    expect(await browserPrint(page)).toBe(ed.slug);
    await expect(page).toHaveTitle(`openleaf | ${ed.slug}`);
  });

test('save-pdf: a print announced twice still gets the page\'s own title back', async ({ ed, page }) => {
  await ed.open({ content: doc(p('text')) });
  const titles = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    window.dispatchEvent(new Event('beforeprint'));
    const during = document.title;
    window.dispatchEvent(new Event('afterprint'));
    return [during, document.title];
  });
  expect(titles).toEqual([ed.slug, `openleaf | ${ed.slug}`]);
});

test('save-pdf: if the browser never says the print ended, the next key or click brings the title back',
  async ({ ed, page }) => {
    await ed.open({ content: doc(p('text')) });
    for (const end of [() => page.keyboard.press('Shift'), () => page.mouse.click(640, 500)]) {
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      await expect(page).toHaveTitle(ed.slug);
      await end();
      await expect(page).toHaveTitle(`openleaf | ${ed.slug}`);
    }
  });

test('save-pdf: the PDF is named as the address has the name, capitals and spaces included', async ({ ed, page }) => {
  const name = `My Notes ${newSlug()}`;
  await ed.open({ slug: name, content: doc(p('text')) });
  expect(await browserPrint(page)).toBe(name);
});

test('save-pdf: the info page\'s PDF is named info', async ({ ed, page }) => {
  await page.goto('/info');
  await ed.ready();
  expect(await browserPrint(page)).toBe('info');
  await expect(page).toHaveTitle(INFO_TITLE);
});

test('save-pdf: printing the 404 page leaves its title alone', async ({ page }) => {
  await page.goto('/humans.txt');
  await expect(page.locator('.address-form-input')).toBeVisible();
  expect(await browserPrint(page)).toBe('openleaf | not available');
});

test('save-pdf: after opening another document in the same tab, its PDF has that one\'s name', async ({ ed, page }) => {
  await page.goto('/info');
  await ed.ready();
  const slug = newSlug();
  await page.locator('.address-form-input').fill(slug);
  await page.locator('.address-form-input').press('Enter');
  await page.waitForURL(`**/${slug}`);
  await ed.ready();
  expect(await browserPrint(page)).toBe(slug);
});
