/*
 * Save as PDF (0.10.0): what prints (app/print.css), in every browser, in print emulation
 * (page.emulateMedia): the page as print styles lay it out, without pages. The viewport is the
 * width of A4's text (210 mm less 2 × 15 mm of margin), so lines wrap as on paper. Pages, page breaks
 * and the browser's header and footer are in pdf.spec.ts.
 */

import { expectScreenshot } from '../support/baseline';
import {
  br, cell, code, doc, equation, heading, hr, li, link, list, p, quote, table, tableOf, tableWidget,
  text,
} from '../support/doc';
import { Editor, notice } from '../support/editor';
import {
  DOCUMENT_ENDINGS, ENDING_LAST_TEXT, endingIn, EVERY_FEATURE, lastMarkBottom,
} from '../support/print';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

/** 180 mm at 96 px per inch: A4's width less the side margins */
const PAPER_TEXT_WIDTH = 680;

async function printView(page: Page): Promise<void> {
  await page.setViewportSize({ width: PAPER_TEXT_WIDTH, height: 900 });
  await page.emulateMedia({ media: 'print' });
  // Colours change with a transition on screen (links): what a print shows is where they end
  await page.waitForTimeout(300);
}

/** Elements of the page that show, by selector: which of them a print still has */
const shown = (page: Page, selectors: string[]) => page.evaluate((list) => list.filter((selector) =>
  [...document.querySelectorAll(selector)].some((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.opacity !== '0';
  })), selectors);

/** Everything of the page's chrome a print must leave out */
const CHROME = [
  '.navbar', '.info-header', '.toast', '.tooltip', '.editor-placeholder', '.typeahead-popover',
  '.component-picker-menu', '.table-cell-action-button-container', '.table-action-menu-dropdown',
  '.editor-table-add-rows', '.editor-table-add-columns', '.equation-controls', '.editor-table-input-wrapper',
];

/**
 * What of the document reaches past the right edge of the paper's text, with how far: every word
 * (inline elements' boxes would count the spaces at the end of a justified line, which hang there
 * unseen), and every element that isn't inline text: blocks, tables, code, equations, dividers.
 * KaTeX's drawings are measured by their svg box: KaTeX clips the shapes inside.
 */
const pastTheEdge = (page: Page) => page.evaluate((width) => {
  const found: string[] = [];
  const root = document.querySelector('.editor-input');
  if (!root) return found;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index!);
      range.setEnd(node, word.index! + word[0].length);
      for (const box of range.getClientRects()) {
        if (box.width > 0 && box.right > width + 0.5) found.push(`"${word[0]}": ${box.right.toFixed(1)}`);
      }
    }
  }
  for (const element of root.querySelectorAll('*')) {
    if (element.closest('svg') && element.tagName.toLowerCase() !== 'svg') continue;
    if (getComputedStyle(element).display === 'inline') continue;
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.right > width + 0.5) {
      found.push(`${element.tagName.toLowerCase()}.${element.getAttribute('class')}: ${box.right.toFixed(1)}`);
    }
  }
  return found;
}, PAPER_TEXT_WIDTH);

const style = (page: Page, selector: string, property: string, pseudo?: string) =>
  page.locator(selector).first().evaluate((element, [name, before]) =>
    getComputedStyle(element, before ?? null).getPropertyValue(name), [property, pseudo] as const);

async function openEveryFeature(ed: Editor): Promise<void> {
  await ed.open({ content: EVERY_FEATURE });
  await printView(ed.page);
  await ed.settle();
}

// The look ------------------------------------------------------------------------------------------

test('print: the every-feature document, as it prints', async ({ ed, page }) => {
  await openEveryFeature(ed);
  await page.waitForTimeout(300);
  await expectScreenshot(page, 'print-every-feature.png', { fullPage: true });
});

// Rules: only the document --------------------------------------------------------------------------

test('print: only the document: the navbar and every menu, control and notice are left out', async ({ ed, page }) => {
  await openEveryFeature(ed);
  expect(await shown(page, CHROME)).toEqual([]);
  await expect(page.locator('.editor-input')).toBeVisible();
  expect(await page.locator('.editor-input').innerText()).toContain('Every openleaf feature');
});

test('print: on white paper, in dark text, with the brand green kept', async ({ ed, page }) => {
  await openEveryFeature(ed);
  expect(await style(page, 'body', 'background-color')).toBe('rgb(255, 255, 255)');
  expect(await style(page, '.editor-input', 'color')).toBe('rgb(24, 33, 28)');
  expect(await style(page, '.editor-heading-h1', 'color')).toBe('rgb(24, 33, 28)');
  expect(await style(page, '.editor-quote', 'border-left-color')).toBe('rgb(47, 133, 90)');
  expect(await style(page, '.editor-listitem-checked', 'background-color', '::before')).toBe('rgb(47, 133, 90)');
  expect(await style(page, '.editor-listitem-checked', 'border-right-color', '::after')).toBe('rgb(255, 255, 255)');
  // The backgrounds the design has print, though browsers leave backgrounds out by default
  expect(await style(page, 'body', 'print-color-adjust')).toBe('exact');
  expect(await style(page, '.editor-code', 'background-color')).toBe('rgb(243, 246, 244)');
  expect(await style(page, '.editor-table-cell-header', 'background-color')).toBe('rgb(238, 243, 240)');
  expect(await style(page, '.editor-text-code', 'background-color')).toBe('rgb(243, 246, 244)');
});

test('print: links are underlined, in a blue for paper, and keep their address', async ({ ed, page }) => {
  await openEveryFeature(ed);
  for (const selector of ['.editor-link[href="https://www.openleaf.xyz/info"]', 'a[href="https://openleaf.xyz"]']) {
    expect(await style(page, selector, 'color')).toBe('rgb(3, 105, 161)');
    expect(await style(page, selector, 'text-decoration-line')).toBe('underline');
  }
});

test('print: the editor\'s boxes are plain blocks, the width of the paper', async ({ ed, page }) => {
  await openEveryFeature(ed);
  const boxes = await page.evaluate(() => ['.editor-main', '.editor-root', '.editor-area', '.editor-wrapper',
    '.editor-input'].map((selector) => {
    const element = document.querySelector(selector)!;
    const css = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return [selector, css.display, css.boxShadow, css.paddingLeft, css.overflowX, box.left,
      box.width];
  }));
  for (const [selector, display, shadow, padding, overflow, left, width] of boxes) {
    expect([display, shadow, padding, overflow, left, width], String(selector))
      .toEqual(['block', 'none', '0px', 'visible', 0, PAPER_TEXT_WIDTH]);
  }
});

test('print: nothing of the document reaches past the paper\'s edge', async ({ ed, page }) => {
  await openEveryFeature(ed);
  expect(await pastTheEdge(page)).toEqual([]);
});

/**
 * What the print styles give each element of the document, and the page's body: type, spacing,
 * borders, page breaks, the room kept after headings and lead-ins. Not widths: the window's own, and
 * so neither a block equation's side margins: it is centred, and they are what the width leaves
 */
const printStyles = (page: Page) => page.evaluate(() => {
  const properties = ['display', 'font-size', 'line-height', 'font-weight', 'letter-spacing', 'margin-top',
    'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'break-before',
    'break-after', 'break-inside'];
  const elements = [document.body, ...document.querySelectorAll('.editor-input, .editor-input *')];
  return elements.flatMap((element, index) => [null, '::after'].map((pseudo) => {
    const css = getComputedStyle(element, pseudo);
    const centred = element.matches('.editor-equation-block') && !pseudo;
    const values = [...properties, ...(pseudo ? ['height'] : [])]
      .filter((name) => !(centred && (name === 'margin-left' || name === 'margin-right')))
      .map((name) => `${name}: ${css.getPropertyValue(name)}`);
    return `${index} ${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}${pseudo ?? ''} { ${values.join('; ')} }`;
  }));
});

// Safari applies a narrow window's rules (globals.css's max-sm:) from the window's width even while printing:
// a phone, or its Responsive Design mode, printed smaller headings and other page breaks. Print emulation
// does the same in every engine, so each must find the desktop's print styles at a phone's width
test('print: from a phone-width window, every element has the print styles of a desktop window', async ({ ed, page }) => {
  await ed.open({ content: EVERY_FEATURE });
  await page.emulateMedia({ media: 'print' });
  const at = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    return printStyles(page);
  };
  const desktop = await at(1280);
  for (const width of [320, 390, 430, 639]) expect(await at(width), `${width} px`).toEqual(desktop);
});

/** How wide the page is laid out for print: what browsers fit to the paper's width */
const printedWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

const FILLS_THE_LINE = 'A justified line is stretched to the full width of the paper, and the space the editor keeps at '
  + 'its end hangs past the edge, where nobody sees it. This text is long so that it does that several times over.';

// A line that fills the paper's width ends in a space the editor keeps (pre-wrap), hanging past the edge
// unseen. Firefox took it for page width and printed every page smaller to fit it (pdf.spec.ts)
test('print: the every-feature document is laid out no wider than the paper', async ({ ed, page }) => {
  await openEveryFeature(ed);
  expect(await printedWidth(page)).toBe(PAPER_TEXT_WIDTH);
});

const justified = (block: object) => ({ ...block, format: 'justify' });
const FILLING: Record<string, object> = {
  'a paragraph': justified(p(FILLS_THE_LINE)),
  'a heading': justified(heading(2, FILLS_THE_LINE)),
  'a quote': justified(quote(FILLS_THE_LINE)),
};

for (const [what, block] of Object.entries(FILLING)) {
  test(`print: ${what} of justified lines leaves the page no wider than the paper`, async ({ ed, page }) => {
    await ed.open({ content: doc(block) });
    await printView(page);
    expect(await printedWidth(page)).toBe(PAPER_TEXT_WIDTH);
  });
}

// As before: browsers shrink a print to show whole what is wider than the paper. A block holding an
// equation keeps that, so an equation too wide to break, in its own line or in the text, still widens the page
const MATRIX = `\\begin{pmatrix} ${Array.from({ length: 40 }, (_, i) => `a_{${i}}`).join(' & ')} \\end{pmatrix}`;

for (const [what, inline] of [['a block equation', false], ['an equation in the text', true]] as const) {
  test(`print: ${what} too wide to break still makes the page wider, so that the print shows it whole`,
    async ({ ed, page }) => {
      const wide = inline ? p('Before it ', equation(MATRIX, true), ' after it.') : p(equation(MATRIX, false));
      await ed.open({ content: doc(p(FILLS_THE_LINE), wide) });
      await printView(page);
      await ed.settle();
      expect(await printedWidth(page)).toBeGreaterThan(PAPER_TEXT_WIDTH * 2);
    });
}

// Rules: each kind of block --------------------------------------------------------------------------

test('print: code wraps its long lines, without line numbers, in the darker syntax colours', async ({ ed, page }) => {
  await openEveryFeature(ed);
  const blocks = await page.locator('.editor-code').evaluateAll((codes) => codes.map((block) => ({
    whiteSpace: getComputedStyle(block).whiteSpace,
    scrolls: block.scrollWidth > block.clientWidth,
    gutter: getComputedStyle(block, '::before').display,
    // Split over pages, each part is a closed box
    parts: getComputedStyle(block).getPropertyValue('box-decoration-break')
      || getComputedStyle(block).getPropertyValue('-webkit-box-decoration-break'),
  })));
  expect(blocks).toHaveLength(3);
  for (const block of blocks) {
    expect(block).toEqual({ whiteSpace: 'pre-wrap', scrolls: false, gutter: 'none', parts: 'clone' });
  }
  // Each kind of token the fixture's code has (none is a variable)
  const colours = await page.evaluate(() => Object.fromEntries(['comment', 'property', 'selector', 'operator', 'attr',
    'function'].map((token) => {
    const element = document.querySelector(`.editor-token-${token}`);
    return [token, element ? getComputedStyle(element).color : null];
  })));
  expect(colours).toEqual({
    comment: 'rgb(92, 107, 98)',
    property: 'rgb(124, 58, 237)',
    selector: 'rgb(21, 128, 61)',
    operator: 'rgb(194, 65, 12)',
    attr: 'rgb(29, 78, 216)',
    function: 'rgb(190, 24, 93)',
  });
});

test('print: a first row of header cells repeats on each page; a header row elsewhere and a header column don\'t',
  async ({ ed, page }) => {
    await openEveryFeature(ed);
    const firstRows = await page.locator('.editor-table').evaluateAll((tables) =>
      tables.map((table) => getComputedStyle(table.querySelector('tr')!).display));
    // The small table and the long one have a header row; then a header row second, a header column, none
    expect(firstRows).toEqual(['table-header-group', 'table-header-group', 'table-row', 'table-row', 'table-row']);
    const laterRows = await page.locator('.editor-table tr:not(:first-child)').evaluateAll((rows) =>
      [...new Set(rows.map((row) => getComputedStyle(row).display))]);
    expect(laterRows).toEqual(['table-row']);
  });

test('print: tables have their own outer border, square, inside the paper', async ({ ed, page }) => {
  await openEveryFeature(ed);
  const tables = await page.locator('.editor-table').evaluateAll((all) => all.map((table) => {
    const css = getComputedStyle(table);
    return [css.borderTopWidth, css.borderTopLeftRadius, getComputedStyle(table, '::after').display,
      table.getBoundingClientRect().right <= document.querySelector('.editor-input')!.getBoundingClientRect().right];
  }));
  for (const table of tables) expect(table).toEqual(['1px', '0px', 'none', true]);
});

test('print: a block equation is centred, without the empty line after it', async ({ ed, page }) => {
  await openEveryFeature(ed);
  // The node's own element: its renderer inside it has the class too
  const blocks = await page.locator('.editor-paragraph > .editor-equation-block').evaluateAll((all) => all.map((block) => {
    const box = block.getBoundingClientRect();
    const after = block.nextElementSibling;
    return {
      centred: Math.abs(box.left + box.width / 2 - 340) < 2,
      lineAfter: after?.tagName === 'BR' ? getComputedStyle(after).display : 'none',
    };
  }));
  expect(blocks.length).toBe(4);
  for (const block of blocks) expect(block).toEqual({ centred: true, lineAfter: 'none' });
});

// Safari's editor adds a caret marker (an empty image, kept inline by its own style) after a block
// equation, before its caret line: it took a line of its own, an empty line after each equation
test('print: nothing after a block equation in its paragraph takes room: no caret line or marker',
  async ({ ed, page }) => {
    await openEveryFeature(ed);
    const below = await page.locator('.editor-paragraph > .editor-equation-block').evaluateAll((all) =>
      all.map((equation) => {
        const end = equation.getBoundingClientRect().bottom;
        let room = 0;
        for (let next = equation.nextElementSibling; next; next = next.nextElementSibling) {
          const box = next.getBoundingClientRect();
          // Out of the flow, where it stands takes no room: only its own size counts
          if (getComputedStyle(next).position === 'absolute') room = Math.max(room, box.height, box.width);
          else room = Math.max(room, box.height, box.bottom - end);
        }
        return Math.round(room);
      }));
    expect(below).toEqual([0, 0, 0, 0]);
  });

// Only the caret line right after the equation is hidden: a line break typed after text that follows
// an equation in the same paragraph still prints its line
test('print: a line break typed after text that follows a block equation still prints its line',
  async ({ ed, page }) => {
    // Not the last paragraph: a line break that ends the document prints nothing (by design)
    await ed.open({ content: doc(p(equation('E = mc^2', false), 'Text after it', br()), p('More text.')) });
    await printView(page);
    const lines = await page.locator('.editor-paragraph').first().locator(':scope > br').evaluateAll((all) =>
      all.map((line) => getComputedStyle(line).display));
    expect(lines.at(-1)).not.toBe('none');
  });

test('print: page breaks keep headings, lead-in lines, rows, equations, quotes and checklist items whole',
  async ({ ed, page, browserName }) => {
    await openEveryFeature(ed);
    const breaks = await page.evaluate(() => {
      const of = (selector: string, property: string) =>
        [...new Set([...document.querySelectorAll(selector)]
          .map((element) => getComputedStyle(element).getPropertyValue(property)))];
      return {
        headingsAfter: of('h1, h2, h3, h4, h5', 'break-after'),
        headingsInside: of('h1, h2, h3, h4, h5', 'break-inside'),
        rows: of('.editor-table tr', 'break-inside'),
        equations: of('.editor-equation-block', 'break-inside'),
        quotes: of('.editor-quote', 'break-inside'),
        checklistItems: of('.editor-listitem-checked, .editor-listitem-unchecked', 'break-inside'),
        leadIns: [...document.querySelectorAll('.editor-paragraph')]
          .filter((paragraph) => /:$/.test(paragraph.textContent ?? ''))
          .map((paragraph) => `${paragraph.textContent}: ${getComputedStyle(paragraph).breakAfter}`),
        orphans: of('.editor-paragraph, .editor-listitem', 'orphans'),
        widows: of('.editor-paragraph, .editor-listitem', 'widows'),
      };
    });
    expect(breaks.headingsAfter).toEqual(['avoid']);
    expect(breaks.headingsInside).toEqual(['avoid']);
    expect(breaks.rows).toEqual(['avoid']);
    expect(breaks.equations).toEqual(['avoid']);
    expect(breaks.quotes).toEqual(['avoid']);
    expect(breaks.checklistItems).toEqual(['avoid']);
    expect(breaks.leadIns.length).toBeGreaterThanOrEqual(10);
    for (const leadIn of breaks.leadIns) expect(leadIn).toMatch(/: avoid$/);
    // Firefox has no orphans and widows at all (it reports them empty): a known limit (REPORT.md)
    const lines = browserName === 'firefox' ? [''] : ['2'];
    expect(breaks.orphans).toEqual(lines);
    expect(breaks.widows).toEqual(lines);
  });

test('print: the screen is unchanged: the editor\'s sheet, its navbar and the code\'s line numbers', async ({ ed, page }) => {
  await ed.open({ content: EVERY_FEATURE });
  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('.navbar')).toBeVisible();
  expect(await style(page, '.editor-area', 'display')).toBe('flex');
  expect(await style(page, '.editor-code', 'display', '::before')).toBe('block');
  expect(await style(page, 'body', 'background-color')).not.toBe('rgb(255, 255, 255)');
});

// Edge cases: what may be open when a print starts ---------------------------------------------------

const MATH = doc(p('Inline ', equation('E=mc^2'), ' text'), p(equation('\\int_0^1 x\\,dx', false)));
const TABLE = doc(table([['Name', 'Value'], ['a', '1']]), p('after'));

const OPEN: Record<string, [object | undefined, (ed: Editor) => Promise<void>]> = {
  'the slash menu': [undefined, async (ed) => ed.slash('')],
  'the /table input': [undefined, async (ed) => ed.pick('table')],
  'a table\'s action menu': [TABLE, async (ed) => {
    await ed.clickCell(1, 1);
    await ed.page.locator('.table-cell-action-button').click();
  }],
  'a table\'s add buttons': [TABLE, async (ed) => {
    await ed.cell(1, 1).hover();
    await ed.page.waitForTimeout(400);
  }],
  'a selected equation': [MATH, async (ed) => {
    await ed.root.locator('.equation-wrapper').first().click();
  }],
  'a tooltip': [undefined, async (ed) => ed.page.locator('nav a[href="/info"]').hover()],
  'text selected': [doc(p('some selected text')), async (ed) => ed.select('selected')],
};

for (const [what, [content, open]] of Object.entries(OPEN)) {
  test(`print: with ${what} showing, only the document prints`, async ({ ed, page }) => {
    await ed.open(content ? { content } : {});
    await open(ed);
    await ed.settle();
    await printView(page);
    expect(await shown(page, CHROME)).toEqual([]);
    expect(await pastTheEdge(page)).toEqual([]);
  });
}

test('print: a selected equation prints without its selection box', async ({ ed, page }) => {
  await ed.open({ content: MATH });
  await ed.root.locator('.equation-wrapper').first().click();
  await expect(page.locator('.equation-selected')).toHaveCount(1);
  await printView(page);
  const box = await page.locator('.equation-selected').evaluate((element) => {
    const css = getComputedStyle(element);
    return [css.borderTopColor, css.backgroundColor];
  });
  expect(box).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
});

test('print: with a notice showing, only the document prints', async ({ ed, page }) => {
  await ed.open();
  await page.route('**/api/documents', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 413, body: '' }) : route.fallback());
  await ed.type('refused');
  await expect(notice(page)).toBeVisible({ timeout: 8000 });
  await printView(page);
  expect(await shown(page, CHROME)).toEqual([]);
});

test('print: table cells selected print without the selection\'s tint', async ({ ed, page }) => {
  await ed.open({ content: TABLE });
  await ed.cell(0, 0).click();
  await ed.page.keyboard.down('Shift');
  await ed.cell(1, 1).click();
  await ed.page.keyboard.up('Shift');
  await expect(page.locator('.editor-table-cell-selected').first()).toBeVisible();
  await printView(page);
  const tints = await page.locator('.editor-table-cell-selected').evaluateAll((cells) =>
    cells.map((one) => getComputedStyle(one, '::after').display));
  expect(tints.length).toBeGreaterThan(0);
  expect(new Set(tints)).toEqual(new Set(['none']));
});

test('print: an equation being edited prints as its source, as typed, without its box', async ({ ed, page }) => {
  await ed.open({ content: MATH });
  await ed.root.locator('.equation-wrapper').first().dblclick();
  await expect(page.locator('.equation-editor-input')).toBeFocused();
  await printView(page);
  const box = await page.locator('.equation-editor-container').evaluate((element) => {
    const css = getComputedStyle(element);
    return [css.backgroundColor, css.borderTopWidth];
  });
  expect(box).toEqual(['rgba(0, 0, 0, 0)', '0px']);
  await expect(page.locator('.equation-editor-input')).toHaveValue('E=mc^2');
  expect(await shown(page, CHROME)).toEqual([]);
});

// Edge cases: documents ------------------------------------------------------------------------------

test('print: an empty document prints a blank page, without the placeholder', async ({ ed, page }) => {
  await ed.open();
  await printView(page);
  expect(await shown(page, CHROME)).toEqual([]);
  expect((await page.locator('body').innerText()).trim()).toBe('');
});

// Edge cases: where the document starts and ends ------------------------------------------------------

/**
 * How far the printed page reaches past the document, in px: above its first block and below its
 * last (the body's box against the visible editor's first and last blocks that print)
 */
const aroundTheDocument = (page: Page) => page.evaluate(() => {
  const input = [...document.querySelectorAll<HTMLElement>('.editor-input')]
    .find((element) => element.offsetHeight > 0)!;
  const body = document.body.getBoundingClientRect();
  // The first and last blocks that print: empty lines at the end don't
  const blocks = [...input.children].filter((block) => block.getBoundingClientRect().height > 0);
  return {
    above: Math.round(blocks[0].getBoundingClientRect().top - body.top),
    below: Math.round(body.bottom - blocks[blocks.length - 1].getBoundingClientRect().bottom),
  };
});

const LINES = doc(...Array.from({ length: 12 }, (_, i) => p(`Line ${i + 1}`)));

// Safari (WebKit) repeats a box's spacing on each page only for inline boxes: the body's spacing
// would print once, at the top of the first page and as a block of its own after the last line,
// which made a blank last page whenever the last line ended within 18 mm of a page's bottom
test('print: in Safari\'s engine nothing lies above the first line or below the last, so no blank page follows',
  async ({ ed, page, browserName }) => {
    test.skip(browserName !== 'webkit', 'Chromium and Firefox repeat the spacing on each page (next test)');
    await ed.open({ content: LINES });
    await printView(page);
    expect(await aroundTheDocument(page)).toEqual({ above: 0, below: 0 });
    // The info page too, with its header and static copy around the editor
    await page.emulateMedia({ media: 'screen' });
    await page.goto('/info');
    await ed.ready();
    await printView(page);
    expect(await aroundTheDocument(page)).toEqual({ above: 0, below: 0 });
  });

test('print: in Chrome and Firefox the page\'s 16 mm and 18 mm of spacing are the body\'s, kept on every page',
  async ({ ed, page, browserName }) => {
    test.skip(browserName === 'webkit', 'Safari\'s engine has no spacing to repeat (previous test)');
    await ed.open({ content: LINES });
    await printView(page);
    // 16 mm and 18 mm at 96 px per inch
    expect(await aroundTheDocument(page)).toEqual({ above: 60, below: 68 });
    expect(await style(page, 'body', 'box-decoration-break')).toBe('clone');
  });

// Below the last line or box, only the page's own spacing: margins, empty lines and a final line
// break took room after it, which made a blank last page when the text ended near a page's bottom
for (const [what, ending] of Object.entries(DOCUMENT_ENDINGS)) {
  test(`print: a document ending in ${what} keeps nothing below it but the page's spacing`,
    async ({ ed, page, browserName }) => {
      await ed.open({ content: endingIn(ending) });
      await printView(page);
      const end = await page.evaluate(() =>
        document.documentElement.getBoundingClientRect().bottom + window.scrollY);
      const below = end - await lastMarkBottom(page);
      // 18 mm (68.03 px) inside each page; Safari's engine keeps the page's margin instead. Within a
      // pixel, as boxes are rounded: what took room was 16 px or more (an empty line is 22 px)
      const spacing = browserName === 'webkit' ? 0 : 68;
      expect(below).toBeGreaterThanOrEqual(spacing - 1);
      expect(below).toBeLessThanOrEqual(spacing + 1);
      // What ends the document still prints
      const last = ENDING_LAST_TEXT[what];
      const shownText = (await page.locator('.editor-input').innerText()).replace(/\s+/g, '');
      if (last) expect(shownText).toContain(last.replace(/\s+/g, ''));
      else await expect(page.locator('.editor-input .editor-equation-block').last()).toBeVisible();
    });
}

// What the end of a document leaves out, the middle keeps: an empty line, and a line break's line
test('print: an empty line and a line break before more text still print as lines', async ({ ed, page }) => {
  await ed.open({ content: doc(p('a'), p(), p('b', br()), p('c')) });
  await printView(page);
  const heights = await page.locator('.editor-input > .editor-paragraph').evaluateAll((all) =>
    all.map((paragraph) => Math.round(paragraph.getBoundingClientRect().height)));
  // One line is 11 pt at 1.5: 22 px; "b" and its line break's empty line are two
  expect(heights).toEqual([22, 22, 44, 22]);
});

test('print: a heading that ends the document keeps no room after it; one before more text still does',
  async ({ ed, page }) => {
    await ed.open({ content: doc(p('Text.'), heading(2, 'In the middle'), p('More text.'),
      heading(2, 'At the end'), p(), p()) });
    await printView(page);
    const keepRoom = await page.locator('.editor-heading-h2').evaluateAll((headings) =>
      headings.map((element) => getComputedStyle(element, '::after').display));
    expect(keepRoom).toEqual(['block', 'none']);
  });

test('print: a divider that ends the document asks to stay with the line before it; others don\'t',
  async ({ ed, page }) => {
    await ed.open({ content: doc(p('Text.'), hr(), p('More text.'), hr(), p()) });
    await printView(page);
    const breaks = await page.locator('.editor-horizontal-rule').evaluateAll((dividers) =>
      dividers.map((element) => getComputedStyle(element).breakBefore));
    expect(breaks).toEqual(['auto', 'avoid']);
  });

// With the caret after a final divider, the editor adds its block cursor at the end of the document:
// the divider is still its last block
test('print: with the caret after a final divider, the divider is still the last block', async ({ ed, page }) => {
  await ed.open({ content: endingIn([p('Above the divider.'), hr()]) });
  await ed.root.locator('.editor-horizontal-rule').click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.editor-input > [data-lexical-cursor]')).toHaveCount(1);
  await printView(page);
  const divider = await page.locator('.editor-horizontal-rule').evaluate((element) => {
    const css = getComputedStyle(element);
    return [css.marginBottom, css.breakBefore];
  });
  expect(divider).toEqual(['0px', 'avoid']);
});

/** A bulleted list nested `depth` levels deep, its last item long enough to wrap */
function nested(depth: number, level = 1): object {
  const items: object[] = [li(1, `Level ${level}${level === depth
    ? ', with words enough to wrap onto a second line at the deepest level of nesting' : ''}`)];
  if (level < depth) items.push(li(2, nested(depth, level + 1)));
  return list('bullet', ...items);
}

const WIDE: Record<string, object> = {
  'a table of 20 columns': doc(table([Array.from({ length: 20 }, (_, i) => `Column ${i + 1}`),
    Array.from({ length: 20 }, (_, i) => `value-${i + 1}`)])),
  'a wide block equation': doc(p(equation(Array.from({ length: 30 }, (_, i) => `x_{${i}}`).join(' + ')
    + ' = \\sum_{i=0}^{29} x_i', false))),
  'a long address': doc(p(link(`https://example.com/${'very-long-path-segment/'.repeat(8)}end`,
    `https://example.com/${'very-long-path-segment/'.repeat(8)}end`))),
  'a long word': doc(p('Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(4))),
  'long inline code': doc(p(text(`const value = ${'something.'.repeat(30)}end;`, 16))),
  'indentation at the limit': doc({ ...p('Seven indents deep, and still wrapping inside the paper when the line is long.'),
    indent: 7 }, { ...heading(2, 'A heading seven indents deep'), indent: 7 }),
  'lists nested five deep': doc(nested(5)),
};

for (const [what, content] of Object.entries(WIDE)) {
  test(`print: ${what} stays inside the paper`, async ({ ed, page }) => {
    await ed.open({ content });
    await printView(page);
    await ed.settle();
    expect(await pastTheEdge(page)).toEqual([]);
  });
}

test('print: a read-only document prints as any other', async ({ ed, page }) => {
  await ed.open({ content: doc(heading(1, 'Locked'), p('read only')), row: { read_only: true } });
  await printView(page);
  expect(await shown(page, CHROME)).toEqual([]);
  expect(await page.locator('body').innerText()).toMatch(/^\s*Locked\s+read only\s*$/);
});

test('print: the info page prints its content only, from its HTML and once the editor has taken over',
  async ({ ed, page }) => {
    const scripts = (url: URL) => url.pathname.startsWith('/_next/') && url.pathname.endsWith('.js');
    await page.route(scripts, (route) => route.abort());
    await page.goto('/info');
    await printView(page);
    expect(await shown(page, CHROME)).toEqual([]);
    expect(await pastTheEdge(page)).toEqual([]);
    const text = async () => (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim();
    const fromHtml = await text();
    await page.unroute(scripts);
    await page.emulateMedia({ media: 'screen' });
    await page.goto('/info');
    await ed.ready();
    await printView(page);
    expect(await shown(page, CHROME)).toEqual([]);
    expect(await pastTheEdge(page)).toEqual([]);
    expect(await text()).toBe(fromHtml);
  });

test('print: right-to-left text keeps its direction and stays inside the paper', async ({ ed, page }) => {
  await ed.open({ content: doc(p('مرحبا بالعالم، هذا نص من اليمين إلى اليسار يكفي ليلتف على سطر ثان في الصفحة المطبوعة')) });
  await printView(page);
  expect(await page.locator('.editor-paragraph').first().evaluate((element) => getComputedStyle(element).direction))
    .toBe('rtl');
  expect(await pastTheEdge(page)).toEqual([]);
});

test('print: a table with column widths (pasted, or resized) still repeats its header row', async ({ ed, page }) => {
  const rows = [[cell([p('Name')], 1), cell([p('Value')], 1)], [cell([p('a')]), cell([p('1')])]];
  await ed.open({ content: doc({ ...tableOf(rows), colWidths: [120, 200] }) });
  await printView(page);
  // A colgroup comes first in such a table
  expect(await page.locator('.editor-table > :first-child').evaluate((first) => first.tagName)).toBe('COLGROUP');
  expect(await page.locator('.editor-table tr').evaluateAll((all) => all.map((row) => getComputedStyle(row).display)))
    .toEqual(['table-header-group', 'table-row']);
});

test('print: a header-column table with a cell in a header row elsewhere repeats nothing', async ({ ed, page }) => {
  await ed.open({ content: doc(tableOf([[cell([p('a')], 2), cell([p('b')], 0)], [cell([p('c')], 3), cell([p('d')], 1)]])) });
  await printView(page);
  expect(await page.locator('.editor-table tr').evaluateAll((rows) => rows.map((row) => getComputedStyle(row).display)))
    .toEqual(['table-row', 'table-row']);
});

test('print: a document that is one long code block wraps it, and nothing reaches past the paper', async ({ ed, page }) => {
  await ed.open({ content: doc(code(Array.from({ length: 150 }, (_, i) => `line ${i + 1}: ${'x'.repeat(i)}`).join('\n'),
    'javascript')) });
  await printView(page);
  expect(await pastTheEdge(page)).toEqual([]);
  expect(await style(page, '.editor-code', 'white-space')).toBe('pre-wrap');
});

test('print: a widget inside the document (the /table input) is left out', async ({ ed, page }) => {
  await ed.open({ content: doc(p('before', tableWidget())) });
  await printView(page);
  expect(await shown(page, ['.editor-table-input-wrapper'])).toEqual([]);
});
