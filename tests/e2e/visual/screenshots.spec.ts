/* Screenshots compared pixel by pixel with screenshots/<browser>/, what main shows today. */

import { expectScreenshot } from '../support/baseline';
import {
  code, doc, equation, heading, hr, li, link, list, p, quote, table, text,
} from '../support/doc';
import { Editor, notice } from '../support/editor';
import { expect, test } from '../support/test';

import type { Page, Response } from '@playwright/test';

// The navbar logo blinks forever (an SVG <animate>), which Playwright's animations: 'disabled' does
// not stop. Served without it, the logo shows its first frame in every screenshot. The route is the
// browser context's, so it covers every page of the test: the fixture's, and any the test opens.
test.beforeEach(async ({ context }) => {
  await context.route('**/logo/animated-logo-minified.svg', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<animate\b[^>]*\/>/g, '');
    await route.fulfill({ response, body });
  });
});

const CONTENT: Record<string, object> = {
  text: doc(
    heading(1, 'Heading one'),
    heading(2, 'Heading two'),
    heading(3, 'Heading three'),
    p('Plain ', text('bold', 1), ' ', text('italic', 2), ' ', text('underline', 8), ' ',
      text('code', 16), ' ', link('https://example.com', 'link')),
    quote('A quote'),
    hr(),
  ),
  lists: doc(
    list('bullet', li(1, 'bullet one'), li(2, 'bullet two')),
    list('number', li(1, 'number one'), li(2, 'number two')),
    list('check', li(1, 'open'), { ...li(2, 'done'), checked: true }),
  ),
  code: doc(code('// comment\nfunction f(a) {\n  return "s" + a * 2;\n}', 'javascript')),
  table: doc(table([['Name', 'Value', 'Note'], ['a', '1', 'first'], ['b', '2', 'second']]), p()),
  math: doc(
    p('Inline ', equation('E=mc^2'), ' text'),
    p(equation('\\int_0^1 \\frac{x^2}{2}\\,dx', false)),
    p(equation('\\frac{1}{', true)),
  ),
};

for (const [name, content] of Object.entries(CONTENT)) {
  for (const width of [1280, 390]) {
    test(`visual: ${name} at ${width}px`, async ({ ed, page }) => {
      await page.setViewportSize({ width, height: 640 });
      await ed.open({ content });
      await page.waitForTimeout(300);
      await expectScreenshot(page, `${name}-${width}.png`);
    });
  }
}

// The 404 page (app/not-found). Its suggestion is random, so screenshots show a fixed one
const NOT_FOUND_STATES: Record<string, (page: Page) => Promise<void>> = {
  'empty': async () => {},
  'focused': async (page) => page.locator('.address-form-input').focus(),
  'reserved': async (page) => page.locator('.address-form-input').fill('ads.txt'),
};

for (const [state, steps] of Object.entries(NOT_FOUND_STATES)) {
  for (const width of [1280, 390]) {
    test(`visual: the 404 page ${state} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await page.goto('/humans.txt');
      const input = page.locator('.address-form-input');
      await input.evaluate((element) => element.setAttribute('placeholder', 'curious-green-otter'));
      await steps(page);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(300);
      await expectScreenshot(page, `not-found-${state}-${width}.png`);
    });
  }
}

// The info page (app/info), whole, once the editor has taken over. With reduced motion, its address
// box shows its first example name, still.
for (const width of [1280, 390]) {
  test(`visual: the info page at ${width}px`, async ({ ed, page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/info');
    await ed.ready();
    await page.waitForTimeout(300);
    await expectScreenshot(page, `info-${width}.png`, { fullPage: true });
  });
}

// The info page's address box, focused (empty, the typing stopped) and with a name refused
const INFO_STATES: Record<string, (page: Page) => Promise<void>> = {
  'focused': async (page) => page.locator('.address-form-input').focus(),
  'reserved': async (page) => page.locator('.address-form-input').fill('robots.txt'),
};

for (const [state, steps] of Object.entries(INFO_STATES)) {
  for (const width of [1280, 390]) {
    test(`visual: the info page's address box ${state} at ${width}px`, async ({ ed, page }) => {
      await page.setViewportSize({ width, height: 640 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto('/info');
      await ed.ready();
      await steps(page);
      await page.waitForTimeout(300);
      await expectScreenshot(page, `info-address-${state}-${width}.png`);
    });
  }
}

const OPENED: Record<string, [object | undefined, (ed: Editor) => Promise<void>]> = {
  'empty': [undefined, async () => {}],
  'slash-menu': [undefined, async (ed) => ed.slash('')],
  'table-widget': [undefined, async (ed) => ed.pick('table')],
  'table-menu': [CONTENT.table, async (ed) => {
    await ed.clickCell(1, 1);
    await ed.page.locator('.table-cell-action-button').click();
  }],
  'table-hover': [CONTENT.table, async (ed) => {
    await ed.cell(2, 1).hover();
    await ed.page.waitForTimeout(400);
  }],
  'equation-selected': [CONTENT.math, async (ed) => {
    await ed.root.locator('.equation-wrapper').first().click();
  }],
  'equation-editing': [CONTENT.math, async (ed) => {
    await ed.root.locator('.equation-wrapper').first().dblclick();
  }],
};

for (const [name, [content, open]] of Object.entries(OPENED)) {
  test(`visual: ${name}`, async ({ ed, page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await ed.open(content ? { content } : {});
    await open(ed);
    await ed.settle();
    await page.waitForTimeout(350);
    await expectScreenshot(page, `${name}.png`);
  });
}

/* The navbar's links, hovered and focused, and the notices saving shows. */

const NAV_LINKS: Record<string, string> = {
  info: 'nav a[href="/info"]',
  github: 'nav a[href*="github.com"]',
};

for (const [name, selector] of Object.entries(NAV_LINKS)) {
  test(`visual: navbar ${name} link hovered`, async ({ ed, page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await ed.open();
    await page.locator(selector).hover();
    await page.waitForTimeout(350);
    await expectScreenshot(page, `navbar-${name}-hover.png`);
  });
}

// The rightmost link at a phone's width: what it shows must stay on the screen
test('visual: navbar github link focused at 390px', async ({ ed, page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await ed.open({ content: doc(p('text')) });
  await page.locator(NAV_LINKS.github).focus();
  await page.waitForTimeout(350);
  await expectScreenshot(page, 'navbar-github-focus-390.png');
});

test('visual: the too-large notice', async ({ ed, page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await ed.open();
  await page.route('**/api/documents', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 413, body: '' }) : route.fallback());
  await ed.type('refused');
  await expect(notice(page)).toBeVisible({ timeout: 8000 });
  await page.waitForTimeout(350);
  await expectScreenshot(page, 'notice-too-large.png');
});

test('visual: the conflict notice', async ({ ed }) => {
  await ed.open({ content: doc(p('shared')) });
  const other = new Editor(await ed.page.context().newPage());
  await other.page.setViewportSize({ width: 1280, height: 640 });
  await other.open({ slug: ed.slug });
  await ed.page.bringToFront();
  await ed.caretAfter('shared');
  await ed.type(' by A');
  await ed.saved();
  const { page } = other;
  await page.bringToFront();
  await other.caretAfter('shared');
  await other.type(' by B');
  await expect(notice(page)).toBeVisible({ timeout: 10_000 });
  // Pointing at a notice keeps it open while it is read
  await notice(page).locator('span').first().hover();
  await page.waitForTimeout(350);
  await expectScreenshot(page, 'notice-conflict.png');
});

// Screenshots must not depend on when the logo's blink is caught, on any page of the test: the
// fixture's page and every page the test opens itself (as the conflict notice does).
test('visual: the logo is still on every page a test opens', async ({ ed }) => {
  const isLogo = (response: Response) => response.url().endsWith('/logo/animated-logo-minified.svg');
  const first = ed.page.waitForResponse(isLogo);
  await ed.open({ content: doc(p('first page')) });
  const page = await ed.page.context().newPage();
  const second = page.waitForResponse(isLogo);
  await new Editor(page).open({ content: doc(p('second page')) });
  for (const [name, response] of [['first page', await first], ['second page', await second]] as const) {
    const svg = await response.text();
    expect(svg.startsWith('<svg'), `the ${name} gets the logo`).toBe(true);
    expect(svg.match(/<animate\b/g) ?? [], `<animate> in the logo of the ${name}`).toEqual([]);
  }
  // It blinks every 2 s: a still logo looks the same 1.1 s later.
  const logo = page.locator('.navbar-logo img');
  const before = await logo.screenshot();
  await page.waitForTimeout(1100);
  expect((await logo.screenshot()).equals(before), 'the logo, 1.1 s apart').toBe(true);
});
