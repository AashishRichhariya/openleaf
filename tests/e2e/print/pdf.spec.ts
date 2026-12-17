/*
 * Save as PDF (0.10.0): the PDFs browsers make of a document, with their own header and footer
 * switched on (support/print.ts): Chromium's, as Chrome's print code draws it, in the chromium
 * project, and Firefox's real print, in the firefox project. WebKit can't print to a file here, so
 * Safari is on the owner's checklist; these tests are skipped in the webkit project, and each
 * engine's in the other's. The pages are also compared as images: Chromium's PDF viewer (the full
 * Chromium, which headless shells lack) draws each page.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { chromium } from '@playwright/test';

import { expectScreenshot } from '../support/baseline';
import { cell, code, doc, hr, p, table, tableOf } from '../support/doc';
import { Editor } from '../support/editor';
import { ENV } from '../support/env';
import { findText, PdfPage, readPdf, squeezed } from '../support/pdf';
import {
  chromiumPdf, DOCUMENT_ENDINGS, ELEMENT_ROWS, ENDING_LAST_TEXT, endingIn, EVERY_FEATURE,
  firefoxPdf, lastMarkBottom, PAPER, PX_PER_MM,
} from '../support/print';
import { expect, test } from '../support/test';

import type { Paper } from '../support/print';
import type { Page } from '@playwright/test';

type Engine = 'chromium' | 'firefox';

/**
 * The PDF of the document `content`, printed by the test's own engine, kept in the test's output
 * folder. `css` is added to the page first (the controls). On A4 from a 1280 px window, unless
 * another `paper` (mm) or window `width` is given.
 */
async function pdfOf(engine: Engine, ed: Editor, content: object | null, css = '',
  { paper = PAPER.a4, width = 1280 }: { paper?: Paper; width?: number } = {}): Promise<PdfPage[]> {
  await ed.page.setViewportSize({ width, height: 800 });
  await ed.open({ content });
  return printed(engine, ed, css, { paper, width });
}

/** The PDF of the document open in `ed`, as pdfOf prints it */
async function printed(engine: Engine, ed: Editor, css = '',
  { paper = PAPER.a4, width = 1280 }: { paper?: Paper; width?: number } = {}): Promise<PdfPage[]> {
  const addCss = async (page: Page) => {
    if (css) await page.addStyleTag({ content: css });
  };
  let pdf: Buffer;
  if (engine === 'chromium') {
    await addCss(ed.page);
    pdf = await chromiumPdf(ed.page, paper);
  } else {
    pdf = await firefoxPdf(`/${ed.slug}`, addCss, { paper, width });
  }
  fs.writeFileSync(test.info().outputPath(`${engine}.pdf`), pdf);
  return readPdf(pdf);
}

/**
 * What the browsers' headers and footers hold, by page: a date, a page number ("2 of 7", "2 / 7"),
 * the title (the document's name while printing), the address
 */
function headersAndFooters(pages: PdfPage[], slug: string): string[] {
  const marks: Array<[string, (text: string) => boolean]> = [
    ['date', (text) => /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(text)],
    ['page number', (text) => /\b\d+ (\/|of) \d+\b/.test(text)],
    // Firefox's PDFs lose ligatures ("ff" in a name): findText allows for them
    ['title', (text) => findText(text, slug) >= 0],
    ['address', (text) => /127\.0\.0\.1/.test(text)],
  ];
  return pages.flatMap((page, index) => marks
    .filter(([, found]) => found(page.text))
    .map(([mark]) => `page ${index + 1}: ${mark}`));
}

/** Room for the browser's header and footer again: page margins, as without the print styles' */
const ROOM_FOR_HEADERS = '@page { margin: 16mm 15mm 18mm; } body { padding: 0 !important; }';

/** The section headings of the every-feature document, in order */
const SECTIONS = ['1. Headings', '2. Text formatting', '3. Alignment and indentation', '4. Links', '5. Lists',
  '6. Quote', '7. Equations', '8. Code blocks', '9. Divider', '10. Tables', '11. The end'];

/** A phone's screen in device mode: its width in CSS pixels, and device pixels per CSS pixel */
const PHONE = [390, 3];

/** The window's width and its device pixels per CSS pixel */
const screenOf = (page: Page) => page.evaluate(() => [window.innerWidth, window.devicePixelRatio]);

/** The page as it shows once drawn: screenshots until two in a row are the same */
async function steadyScreenshot(page: Page): Promise<Buffer> {
  let last = await page.screenshot();
  for (let tries = 0; tries < 10; tries += 1) {
    await page.waitForTimeout(250);
    const next = await page.screenshot();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error('the page kept changing: no two screenshots in a row were the same');
}

/** Each page of a PDF as an image, as Chromium's PDF viewer draws it */
async function pageImages(
  pdf: Buffer,
  pages: number,
  check: (page: Page, index: number) => Promise<void>,
): Promise<void> {
  const file = path.join(os.tmpdir(), `openleaf-view-${process.pid}-${Date.now()}.pdf`);
  fs.writeFileSync(file, pdf);
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    for (let index = 0; index < pages; index += 1) {
      const viewer = await browser.newPage({ viewport: { width: 620, height: 877 } });
      await viewer.goto(`file://${file}#page=${index + 1}&toolbar=0&view=Fit`);
      await viewer.waitForTimeout(1500);
      await check(viewer, index);
      await viewer.close();
    }
  } finally {
    await browser.close();
    fs.rmSync(file, { force: true });
  }
}

for (const engine of ['chromium', 'firefox'] as const) {
  test.describe(`pdf (${engine})`, () => {
    test.skip(({ browserName }) => browserName !== engine, `the ${engine} project prints ${engine}'s PDFs`);

    test(`pdf (${engine}): the every-feature document prints on A4, every section in order, without the page's chrome`,
      async ({ ed }) => {
        const pages = await pdfOf(engine, ed, EVERY_FEATURE);
        for (const page of pages) expect(page.size.map(Math.round)).toEqual([596, 842]);
        const all = pages.map((page) => page.text).join(' ');
        let from = 0;
        for (const section of SECTIONS) {
          const at = findText(all, section, from);
          expect(at, section).toBeGreaterThanOrEqual(0);
          from = at;
        }
        // And its last words, after the last section's heading
        expect(findText(all, 'every part printed.', from)).toBeGreaterThanOrEqual(0);
        // The navbar's tooltips and the empty editor's placeholder
        for (const chrome of ['How does it work?', 'openleaf on GitHub', 'Scribble away']) {
          expect(findText(all, chrome), chrome).toBe(-1);
        }
      });

    test(`pdf (${engine}): no browser header or footer on any page, with the browser's option on`, async ({ ed }) => {
      const pages = await pdfOf(engine, ed, EVERY_FEATURE);
      expect(pages.length).toBeGreaterThan(1);
      expect(headersAndFooters(pages, ed.slug)).toEqual([]);
    });

    // The control: the same print, with room left for them, has them on every page
    test(`pdf (${engine}): the check finds the browser's header and footer when the page leaves them room`,
      async ({ ed }) => {
        const pages = await pdfOf(engine, ed, EVERY_FEATURE, ROOM_FOR_HEADERS);
        expect(pages.length).toBeGreaterThan(1);
        const found = headersAndFooters(pages, ed.slug);
        for (const index of pages.keys()) {
          expect(found.filter((mark) => mark.startsWith(`page ${index + 1}:`)), `page ${index + 1}`).toHaveLength(4);
        }
      });

    test(`pdf (${engine}): links open their address from the PDF`, async ({ ed }) => {
      const pages = await pdfOf(engine, ed, EVERY_FEATURE);
      const links = pages.flatMap((page) => page.links);
      expect(links).toEqual(expect.arrayContaining(['https://www.openleaf.xyz/info', 'https://openleaf.xyz/']));
    });

    test(`pdf (${engine}): a long table's header row starts each page it continues on`, async ({ ed }) => {
      const pages = await pdfOf(engine, ed, doc(p('A long table:'),
        table([...ELEMENT_ROWS, ...ELEMENT_ROWS.slice(1), ...ELEMENT_ROWS.slice(1)])));
      expect(pages.length).toBeGreaterThan(1);
      for (const [index, page] of pages.entries()) {
        expect(findText(page.text, ELEMENT_ROWS[0].join('')), `page ${index + 1}`).toBeGreaterThanOrEqual(0);
      }
    });

    test(`pdf (${engine}): a header row that isn't the first never repeats`, async ({ ed }) => {
      // A plain first row, then a row of header cells only, then plain rows over several pages
      const rows = [[cell([p('first')]), cell([p('row')])], [cell([p('Header')], 1), cell([p('second')], 1)],
        ...Array.from({ length: 90 }, (_, i) => [cell([p(`r${i}`)]), cell([p('x')])])];
      const pages = await pdfOf(engine, ed, doc(tableOf(rows)));
      expect(pages.length).toBeGreaterThan(1);
      const pagesWithIt = pages.filter((page) => findText(page.text, 'Header second') >= 0);
      expect(pagesWithIt).toHaveLength(1);
      expect(findText(pagesWithIt[0].text, 'Header second', findText(pagesWithIt[0].text, 'Header second') + 1))
        .toBe(-1);
    });

    test(`pdf (${engine}): a document that is one long code block runs over pages, every line printed once`,
      async ({ ed }) => {
        const lines = Array.from({ length: 160 }, (_, i) => `const line${i + 1} = ${i + 1};`);
        const pages = await pdfOf(engine, ed, doc(code(lines.join('\n'), 'javascript')));
        expect(pages.length).toBeGreaterThan(1);
        const all = pages.map((page) => page.text).join(' ');
        for (const line of lines) {
          const at = findText(all, line);
          expect(at, line).toBeGreaterThanOrEqual(0);
          // Once: a split block repeats no line on the next page
          expect(findText(all, line, at + 1), `${line} again`).toBe(-1);
        }
        for (const page of pages) expect(findText(page.text, 'const line')).toBeGreaterThanOrEqual(0);
      });

    test(`pdf (${engine}): a long table with column widths starts each page with its header row`,
      async ({ ed }) => {
        const headerState = (y: number) => (y === 0 ? 1 : 0);
        const rows = ELEMENT_ROWS.map((row, y) =>
          row.map((value) => cell([p(value)], headerState(y))));
        const long = tableOf([...rows, ...rows.slice(1), ...rows.slice(1)]);
        const pages = await pdfOf(engine, ed, doc({ ...long, colWidths: [40, 140, 80, 120, 140] }));
        expect(pages.length).toBeGreaterThan(1);
        for (const [index, page] of pages.entries()) {
          const header = findText(page.text, ELEMENT_ROWS[0].join(''));
          expect(header, `page ${index + 1}`).toBeGreaterThanOrEqual(0);
        }
      });

    test(`pdf (${engine}): on Letter paper, every page is Letter, every section prints in order, none blank`,
      async ({ ed }) => {
        const pages = await pdfOf(engine, ed, EVERY_FEATURE, '', { paper: PAPER.letter });
        for (const page of pages) expect(page.size.map(Math.round)).toEqual([612, 792]);
        expect(pages.filter((page) => page.text.trim() === '')).toHaveLength(0);
        const all = pages.map((page) => page.text).join(' ');
        let from = 0;
        for (const section of SECTIONS) {
          const at = findText(all, section, from);
          expect(at, section).toBeGreaterThanOrEqual(0);
          from = at;
        }
      });

    // The window's width (a phone's, or Safari's Responsive Design mode) changes the screen, not the paper
    test(`pdf (${engine}): printed from a phone-width window, the pages are those of a desktop window`,
      async ({ ed }) => {
        const phone = await pdfOf(engine, ed, EVERY_FEATURE, '', { width: 390 });
        const desktop = await pdfOf(engine, ed, EVERY_FEATURE, '', { width: 1280 });
        const text = (pages: PdfPage[]) => pages.map((page) => squeezed(page.text));
        expect(text(phone)).toEqual(text(desktop));
        expect(phone.filter((page) => page.text.trim() === '')).toHaveLength(0);
      });

    // A phone as browsers' device modes make one (Chrome's mobile view: a mobile viewport, 3 device pixels to
    // a CSS pixel, touch; Firefox's Responsive Design Mode: 3 device pixels to a CSS pixel): the same pages as
    // a desktop window, as text and as images
    test(`pdf (${engine}): printed from a phone in the browser's device mode, every page is the desktop's, as text and image`,
      async ({ ed, browser }) => {
        test.setTimeout(240_000);
        const desktop = await pdfOf(engine, ed, EVERY_FEATURE, '', { width: 1280 });
        const desktopPdf = fs.readFileSync(test.info().outputPath(`${engine}.pdf`));
        let phonePdf: Buffer;
        if (engine === 'chromium') {
          const context = await browser.newContext({ viewport: { width: PHONE[0], height: 844 },
            deviceScaleFactor: PHONE[1], isMobile: true, hasTouch: true });
          try {
            const page = await context.newPage();
            await page.goto(new URL(`/${ed.slug}`, ENV.baseURL).href);
            await new Editor(page).ready();
            // The device mode is on: a phone's layout on screen
            expect(await screenOf(page)).toEqual(PHONE);
            phonePdf = await chromiumPdf(page);
          } finally {
            await context.close();
          }
        } else {
          phonePdf = await firefoxPdf(`/${ed.slug}`, async (page) => {
            expect(await screenOf(page)).toEqual(PHONE);
          }, { width: PHONE[0], deviceScaleFactor: PHONE[1] });
        }
        fs.writeFileSync(test.info().outputPath(`${engine}-phone.pdf`), phonePdf);
        const phone = readPdf(phonePdf);
        const text = (pages: PdfPage[]) => pages.map((page) => squeezed(page.text));
        expect(text(phone)).toEqual(text(desktop));
        const images = async (pdf: Buffer) => {
          const found: Buffer[] = [];
          await pageImages(pdf, phone.length, async (viewer) => {
            found.push(await steadyScreenshot(viewer));
          });
          return found;
        };
        const [phoneImages, desktopImages] = [await images(phonePdf), await images(desktopPdf)];
        for (const index of phoneImages.keys()) {
          const same = phoneImages[index].equals(desktopImages[index]);
          if (!same) {
            for (const [name, image] of [['phone', phoneImages[index]], ['desktop', desktopImages[index]]] as const) {
              await test.info().attach(`page ${index + 1} ${name}`, { body: image, contentType: 'image/png' });
            }
          }
          expect(same, `page ${index + 1}`).toBe(true);
        }
      });

    test(`pdf (${engine}): an empty document is one blank page`, async ({ ed }) => {
      const pages = await pdfOf(engine, ed, null);
      expect(pages).toHaveLength(1);
      expect(pages[0].text.trim()).toBe('');
    });
  });
}

/** 180 mm at 96 px per inch: A4's width less the side margins */
const PAPER_TEXT_WIDTH = 680;

/** The page's spacing below the text, inside each page (app/print.css) */
const BOTTOM_SPACING_MM = 18;

/** The page is on the paper asked for: browsers round a page's size to whole points */
function expectPaper(page: PdfPage, paper: Paper): void {
  paper.forEach((mm, i) => expect(Math.abs(page.size[i] - mm * 72 / 25.4)).toBeLessThanOrEqual(1));
}

/** Where the document's last mark is, laid out for print at the width of A4's text (support/print.ts) */
async function lastMark(page: Page): Promise<number> {
  await page.setViewportSize({ width: PAPER_TEXT_WIDTH, height: 900 });
  await page.emulateMedia({ media: 'print' });
  const bottom = await lastMarkBottom(page);
  // No media emulated again, rather than screen: Chromium's PDF follows an emulated media type
  await page.emulateMedia({ media: null });
  return bottom;
}

/**
 * Paper of A4's width, `gap` px taller than the document's text needs: its last line or box ends
 * `gap` px above where the page's text must end, the tightest a page break can fall after it
 */
async function paperEndingBelowTheText(page: Page, gap: number): Promise<Paper> {
  return [PAPER.a4[0], (await lastMark(page) + gap) / PX_PER_MM + BOTTOM_SPACING_MM];
}

for (const engine of ['chromium', 'firefox'] as const) {
  test.describe(`pdf (${engine}): where the document ends`, () => {
    test.skip(({ browserName }) => browserName !== engine, `the ${engine} project prints ${engine}'s PDFs`);

    // Nothing after the last line or box takes room on paper: margins, empty lines, the room kept after a
    // heading. Any of them made a blank last page when the text ended close to a page's bottom
    for (const [what, ending] of Object.entries(DOCUMENT_ENDINGS)) {
      test(`pdf (${engine}): a document ending in ${what}, just above a page's bottom, prints no page after it`,
        async ({ ed }) => {
          await ed.open({ content: endingIn(ending) });
          // 6 px: more than a line's spacing below its letters, less than any margin (16 px) or empty line
          const paper = await paperEndingBelowTheText(ed.page, 6);
          const pages = await printed(engine, ed, '', { paper });
          expect(pages.map((page) => page.text.trim() === '' ? 'blank' : 'text')).toEqual(['text']);
          // On the paper asked for, and with the document's last words on it
          expectPaper(pages[0], paper);
          const last = ENDING_LAST_TEXT[what];
          if (last) expect(findText(pages[0].text, last), last).toBeGreaterThanOrEqual(0);
        });
    }
  });
}

// Firefox has no break-before: avoid, and Safari's print didn't keep it either: there a final divider that
// doesn't fit can still go alone (a known limit)
test('pdf (chromium): a divider that ends the document, with no room left for it, goes over with the line before it',
  async ({ ed, browserName }) => {
    test.skip(browserName !== 'chromium', 'Chromium\'s PDFs; Firefox can\'t keep a block with the one before');
    await ed.open({ content: endingIn([p('Above the divider.'), hr()]) });
    await ed.page.setViewportSize({ width: PAPER_TEXT_WIDTH, height: 900 });
    await ed.page.emulateMedia({ media: 'print' });
    const lastLine = ed.page.locator('.editor-input > .editor-paragraph:has(> span)').last();
    const textEnd = await lastLine.evaluate((element) =>
      element.getBoundingClientRect().bottom + window.scrollY);
    await ed.page.emulateMedia({ media: null });
    // The text fits, with 6 px to spare: the divider (24 px with its margin) doesn't
    const paper = [PAPER.a4[0], (textEnd + 6) / PX_PER_MM + BOTTOM_SPACING_MM] as const;
    const pages = await printed('chromium', ed, '', { paper });
    expect(pages).toHaveLength(2);
    expectPaper(pages[0], paper);
    expect(findText(pages[1].text, 'Above the divider.')).toBeGreaterThanOrEqual(0);
  });

// A justified line ends in a space the editor keeps, hanging past the paper's edge unseen. Firefox printed
// every page of such a document smaller to fit it (about 0.7%: some 7 px on a page), so its pages held more
// than Chrome's and broke elsewhere. At full size, text 3 px taller than a page's room goes on to a second
const JUSTIFIED = {
  ...p('Justified text is stretched to the full width of the paper, line by line, and each of its lines ends in '
    + 'a space that hangs past the edge of the paper, where nobody sees it. This paragraph is long enough to '
    + 'do that several times.'),
  format: 'justify',
};

for (const engine of ['chromium', 'firefox'] as const) {
  test(`pdf (${engine}): justified text prints at full size: 3 px more than a page holds goes on to a second`,
    async ({ ed, browserName }) => {
      test.skip(browserName !== engine, `the ${engine} project prints ${engine}'s PDFs`);
      await ed.open({ content: doc(...Array.from({ length: 11 }, () => JUSTIFIED)) });
      const paper = await paperEndingBelowTheText(ed.page, -3);
      const pages = await printed(engine, ed, '', { paper });
      expect(pages).toHaveLength(2);
      expectPaper(pages[0], paper);
    });
}

// The page count, and the pages as images: Chromium only, where the PDF can be made in the test's own
// page and drawn. Firefox's pages are drawn too, from its own PDF.
const EVERY_FEATURE_PAGES: Record<Engine, number> = { chromium: 7, firefox: 7 };

for (const engine of ['chromium', 'firefox'] as const) {
  test(`pdf (${engine}): the every-feature document is ${EVERY_FEATURE_PAGES[engine]} pages, each as recorded`,
    async ({ ed, browserName }) => {
      test.skip(browserName !== engine, `the ${engine} project prints ${engine}'s PDFs`);
      test.setTimeout(180_000);
      await ed.open({ content: EVERY_FEATURE });
      const pdf = engine === 'chromium' ? await chromiumPdf(ed.page) : await firefoxPdf(`/${ed.slug}`);
      fs.writeFileSync(test.info().outputPath(`every-feature-${engine}.pdf`), pdf);
      const pages = readPdf(pdf);
      expect(pages).toHaveLength(EVERY_FEATURE_PAGES[engine]);
      await pageImages(pdf, pages.length, async (viewer, index) => {
        await expectScreenshot(viewer, `pdf-every-feature-${engine}-${index + 1}.png`);
      });
    });
}
