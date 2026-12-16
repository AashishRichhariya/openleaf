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
import { doc, p, table } from '../support/doc';
import { Editor } from '../support/editor';
import { findText, PdfPage, readPdf } from '../support/pdf';
import { chromiumPdf, ELEMENT_ROWS, EVERY_FEATURE, firefoxPdf } from '../support/print';
import { expect, test } from '../support/test';

import type { Page } from '@playwright/test';

type Engine = 'chromium' | 'firefox';

/** The PDF of the document `content`, printed by the test's own engine */
async function pdfOf(engine: Engine, ed: Editor, content: object | null): Promise<PdfPage[]> {
  await ed.open({ content });
  if (engine === 'chromium') return readPdf(await chromiumPdf(ed.page));
  return readPdf(await firefoxPdf(`/${ed.slug}`));
}

/** What the browsers' headers and footers hold: a date, a page number, the title, an address */
const HEADER_OR_FOOTER = [/\d{1,2}\/\d{1,2}\/\d{2,4}/, /\b\d+ (\/|of) \d+\b/, /openleaf \|/, /https?:\/\/|127\.0\.0\.1/];

function headersAndFooters(pages: PdfPage[]): string[] {
  return pages.flatMap((page, index) => HEADER_OR_FOOTER
    .filter((pattern) => pattern.test(page.text.replace(/https?:\/\/(www\.)?openleaf\.xyz\S*/g, '')))
    .map((pattern) => `page ${index + 1}: ${pattern}`));
}

/** The section headings of the every-feature document, in order */
const SECTIONS = ['1. Headings', '2. Text formatting', '3. Alignment and indentation', '4. Links', '5. Lists',
  '6. Quote', '7. Equations', '8. Code blocks', '9. Divider', '10. Tables', '11. The end'];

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
        // The navbar's tooltips and the empty editor's placeholder
        for (const chrome of ['How does it work?', 'openleaf on GitHub', 'Scribble away']) {
          expect(findText(all, chrome), chrome).toBe(-1);
        }
      });

    test(`pdf (${engine}): no browser header or footer on any page, with the browser's option on`, async ({ ed }) => {
      const pages = await pdfOf(engine, ed, EVERY_FEATURE);
      expect(pages.length).toBeGreaterThan(1);
      expect(headersAndFooters(pages)).toEqual([]);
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
      const rows = [['first', 'row'], ['Header', 'second'], ...Array.from({ length: 90 }, (_, i) => [`r${i}`, 'x'])];
      const pages = await pdfOf(engine, ed, doc(table(rows)));
      expect(pages.length).toBeGreaterThan(1);
      const pagesWithIt = pages.filter((page) => findText(page.text, 'Header second') >= 0);
      expect(pagesWithIt).toHaveLength(1);
      expect(findText(pagesWithIt[0].text, 'Header second', findText(pagesWithIt[0].text, 'Header second') + 1))
        .toBe(-1);
    });

    test(`pdf (${engine}): an empty document is one blank page`, async ({ ed }) => {
      const pages = await pdfOf(engine, ed, null);
      expect(pages).toHaveLength(1);
      expect(pages[0].text.trim()).toBe('');
    });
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
      const pages = readPdf(pdf);
      expect(pages).toHaveLength(EVERY_FEATURE_PAGES[engine]);
      await pageImages(pdf, pages.length, async (viewer, index) => {
        await expectScreenshot(viewer, `pdf-every-feature-${engine}-${index + 1}.png`);
      });
    });
}
