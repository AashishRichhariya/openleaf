/*
 * Printing in the e2e suite (print/): the every-feature document, a stand-in for window.print, and
 * the PDFs browsers make of a page: Chromium's (Chrome's own print code, through the DevTools
 * protocol) and Firefox's (its real print, to its built-in PDF printer). Both with the browser's own
 * header and footer switched on, as a person who leaves that option ticked prints: what the page's
 * CSS leaves of them is what that person gets. WebKit can't print to a file here.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, firefox } from '@playwright/test';

import {
  autolink, br, cell, code, doc, equation, heading, hr, li, link, list, p, quote, table, tableOf,
  text,
} from './doc';
import { Editor } from './editor';
import { ENV } from './env';

import type { Page } from '@playwright/test';

export const BOLD = 1;
export const ITALIC = 2;
export const STRIKETHROUGH = 4;
export const UNDERLINE = 8;
export const CODE = 16;

const LONG = 'openleaf keeps the page calm: you write, it saves, and the link is all anyone needs to read along. '
  + 'This paragraph is long on purpose, so that it wraps over several lines and shows how body text looks on '
  + 'paper, with its line height, its margins and the way a page break falls between lines rather than through '
  + 'them.';

const TYPESCRIPT = `type Shape = { kind: 'circle'; r: number } | { kind: 'square'; side: number };

export function area(shape: Shape): number {
  switch (shape.kind) {
    case 'circle':
      return Math.PI * shape.r ** 2;
    case 'square':
      return shape.side ** 2;
  }
}

const shapes: Shape[] = [{ kind: 'circle', r: 2 }, { kind: 'square', side: 3 }];
console.log(shapes.map(area)); // [12.566..., 9]`;

const PYTHON = `# A long code block, so that it runs over a page break
from dataclasses import dataclass
from typing import Iterable


@dataclass
class Page:
    slug: str
    words: int
    read_only: bool = False

    def summary(self) -> str:
        state = "read-only" if self.read_only else "editable"
        return f"{self.slug}: {self.words} words ({state})"


def busiest(pages: Iterable[Page], limit: int = 5) -> list[Page]:
    """The pages with the most words, most first."""
    return sorted(pages, key=lambda page: page.words, reverse=True)[:limit]


def main() -> None:
    pages = [Page(f"note-{n}", words=n * 37 % 500) for n in range(1, 40)]
    for page in busiest(pages):
        print(page.summary())
    # A line far longer than the paper is wide, to see whether it wraps or is cut off at the right edge of the page, which matters for code
    total = sum(page.words for page in pages)
    print(f"{len(pages)} pages, {total} words")


if __name__ == "__main__":
    main()`;

const ELEMENTS = [
  ['Hydrogen', 'H', '1.008', 'Nonmetal'], ['Helium', 'He', '4.0026', 'Noble gas'],
  ['Lithium', 'Li', '6.94', 'Alkali metal'], ['Beryllium', 'Be', '9.0122', 'Alkaline earth'],
  ['Boron', 'B', '10.81', 'Metalloid'], ['Carbon', 'C', '12.011', 'Nonmetal'],
  ['Nitrogen', 'N', '14.007', 'Nonmetal'], ['Oxygen', 'O', '15.999', 'Nonmetal'],
  ['Fluorine', 'F', '18.998', 'Halogen'], ['Neon', 'Ne', '20.180', 'Noble gas'],
  ['Sodium', 'Na', '22.990', 'Alkali metal'], ['Magnesium', 'Mg', '24.305', 'Alkaline earth'],
  ['Aluminium', 'Al', '26.982', 'Post-transition'], ['Silicon', 'Si', '28.085', 'Metalloid'],
  ['Phosphorus', 'P', '30.974', 'Nonmetal'], ['Sulfur', 'S', '32.06', 'Nonmetal'],
  ['Chlorine', 'Cl', '35.45', 'Halogen'], ['Argon', 'Ar', '39.948', 'Noble gas'],
  ['Potassium', 'K', '39.098', 'Alkali metal'], ['Calcium', 'Ca', '40.078', 'Alkaline earth'],
  ['Scandium', 'Sc', '44.956', 'Transition metal'], ['Titanium', 'Ti', '47.867', 'Transition metal'],
  ['Vanadium', 'V', '50.942', 'Transition metal'], ['Chromium', 'Cr', '51.996', 'Transition metal'],
  ['Manganese', 'Mn', '54.938', 'Transition metal'], ['Iron', 'Fe', '55.845', 'Transition metal'],
  ['Cobalt', 'Co', '58.933', 'Transition metal'], ['Nickel', 'Ni', '58.693', 'Transition metal'],
  ['Copper', 'Cu', '63.546', 'Transition metal'], ['Zinc', 'Zn', '65.38', 'Transition metal'],
];

/** The long table's rows: a header row, then one row per element */
export const ELEMENT_ROWS = [
  ['#', 'Element', 'Symbol', 'Atomic mass', 'Group'],
  ...ELEMENTS.map((row, index) => [String(index + 1), ...row]),
];

const aligned = (format: string, block: object) => ({ ...block, format });
const indented = (indent: number, block: object) => ({ ...block, indent });
const checked = (item: object, isChecked: boolean) => ({ ...item, checked: isChecked });
const plain = (value: string) => cell([p(value)]);
const header = (value: string) => cell([p(text(value, BOLD))], 1);

/**
 * A document with everything the editor can draw, for the print styles: headings, formatting,
 * alignment and indentation, links, lists to the deepest marker, checklists, a quote, equations, code
 * (one block long enough to run over a page), a divider and tables (a long one with a header row,
 * one with a header row that isn't first, one with a header column only, and one with no header).
 * Its text says what each part checks, so that a PDF of it reads as its own checklist.
 */
export const EVERY_FEATURE = doc(
  heading(1, 'Every openleaf feature, for Save as PDF'),
  p('This page uses everything the editor can do, so that the print styles can be checked in one go. ',
    text('Press the Save as PDF icon in the navbar', BOLD), ', or Ctrl/Cmd+P.'),

  heading(2, '1. Headings'),
  heading(1, 'Heading 1'),
  heading(2, 'Heading 2'),
  heading(3, 'Heading 3'),
  heading(4, 'Heading 4'),
  heading(5, 'Heading 5'),
  p('A normal paragraph after the headings.'),

  heading(2, '2. Text formatting'),
  p('Plain, ', text('bold', BOLD), ', ', text('italic', ITALIC), ', ', text('underline', UNDERLINE), ', ',
    text('strikethrough', STRIKETHROUGH), ', and ', text('inline code', CODE), '.'),
  p('Combined: ', text('bold italic', BOLD | ITALIC), ', ', text('bold underline', BOLD | UNDERLINE), ', ',
    text('underline and strikethrough', UNDERLINE | STRIKETHROUGH), ', ',
    text('bold italic strikethrough', BOLD | ITALIC | STRIKETHROUGH), ', ', text('bold code', BOLD | CODE),
    ', and ', text('italic code', ITALIC | CODE), '.'),
  p('Inline code in a sentence: call ', text('save(document, { force: true })', CODE), ' and then ',
    text('pnpm test:e2e', CODE), ' before you push.'),
  p('A paragraph with a line break', br(), 'right here, inside the same paragraph.'),
  p(LONG),

  heading(2, '3. Alignment and indentation'),
  p('Left aligned (the default).'),
  aligned('center', p('Centred text.')),
  aligned('right', p('Right aligned text.')),
  aligned('justify', p(`Justified text. ${LONG}`)),
  indented(1, p('Indented once.')),
  indented(2, p('Indented twice.')),
  indented(3, p('Indented three times, with enough words to wrap onto a second line so that the indentation of '
    + 'wrapped lines shows too.')),
  indented(7, p('Indented seven times, the most the editor allows.')),
  indented(2, heading(3, 'An indented heading')),
  p('Back to no indent.'),

  heading(2, '4. Links'),
  p('A link with its own text: ', link('https://www.openleaf.xyz/info', 'how openleaf works'),
    ', and an address typed as text: ', autolink('https://openleaf.xyz'), '.'),

  heading(2, '5. Lists'),
  heading(3, 'Bulleted, nested'),
  list('bullet',
    li(1, 'First item'),
    li(2, 'Second item, with ', text('bold', BOLD), ' and ', text('code', CODE)),
    li(3, list('bullet',
      li(1, 'Nested once'),
      li(2, list('bullet', li(1, 'Nested twice'), li(2, 'Also nested twice'))),
      li(2, 'Back to nested once'))),
    li(3, 'Third item')),
  heading(3, 'Numbered, nested to the fifth level'),
  list('number',
    li(1, 'Level one'),
    li(2, list('number',
      li(1, 'Level two'),
      li(2, list('number',
        li(1, 'Level three'),
        li(2, list('number',
          li(1, 'Level four'),
          li(2, list('number', li(1, 'Level five, the last marker'))))))))),
    li(2, 'Back to level one')),
  heading(3, 'Checklist'),
  list('check',
    checked(li(1, 'Write the print styles'), true),
    checked(li(2, 'Add the navbar button'), true),
    checked(li(3, 'Check page breaks in Chrome, Firefox and Safari'), false),
    checked(li(4, 'Record the e2e baselines'), false)),

  heading(2, '6. Quote'),
  quote('The best way to predict the future is to invent it. A quote long enough to wrap onto a second line, '
    + 'to see the border run along both.'),

  heading(2, '7. Equations'),
  p('Inline equations sit in the text: Euler\'s identity ', equation('e^{i\\pi} + 1 = 0'),
    ' and the area of a circle ', equation('A = \\pi r^2'), ', or a fraction ', equation('\\frac{a}{b}'),
    ' mid sentence.'),
  p('A block equation, centred on its own line:'),
  p(equation('\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}', false)),
  p('The quadratic formula:'),
  p(equation('x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', false)),
  p('A matrix and a sum:'),
  p(equation('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\begin{pmatrix} x \\\\ y \\end{pmatrix} = '
    + '\\begin{pmatrix} ax + by \\\\ cx + dy \\end{pmatrix}', false)),
  p(equation('\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}', false)),
  p('Text right after a block equation, with another inline one: ',
    equation('\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}'), '.'),

  heading(2, '8. Code blocks'),
  p('A short TypeScript block:'),
  code(TYPESCRIPT, 'typescript'),
  p('A long Python block, which runs over a page break and has one very long line:'),
  code(PYTHON, 'python'),
  p('A JSON block:'),
  code('{\n  "slug": "every-feature",\n  "read_only": false,\n  "tags": ["print", "pdf"]\n}', 'json'),

  heading(2, '9. Divider'),
  p('Above the divider.'),
  hr(),
  p('Below the divider.'),

  heading(2, '10. Tables'),
  p('A small table with formatting and an equation in its cells:'),
  tableOf([
    [header('Feature'), header('Shortcut'), header('Notes')],
    [cell([p(text('Bold', BOLD))]), cell([p(text('Ctrl+B', CODE))]),
      cell([p('Also ', text('**text**', CODE))])],
    [cell([p(text('Italic', ITALIC))]), cell([p(text('Ctrl+I', CODE))]),
      cell([p('Also ', text('*text*', CODE))])],
    [plain('Equation'), cell([p(text('$...$', CODE))]), cell([p(equation('E = mc^2'))])],
  ]),
  p('A long table, which runs over a page break: rows never split, and its header row starts each page:'),
  tableOf(ELEMENT_ROWS.map((row, y) => row.map(y === 0 ? header : plain))),
  p('A table whose header row is not the first, which never repeats:'),
  tableOf([
    [plain('first row'), plain('plain')],
    [header('Header row'), header('second')],
    [plain('last row'), plain('plain')],
  ]),
  p('A table with a header column only, as the editor makes it with its first row turned off:'),
  tableOf([
    [cell([p('Name')], 2), plain('openleaf')],
    [cell([p('Kind')], 2), plain('editor')],
  ]),
  p('A table without any header:'),
  tableOf([
    [plain('a1'), plain('b1'), plain('c1')],
    [plain('a2'), plain('b2'), plain('c2')],
  ]),

  heading(2, '11. The end'),
  p('If this paragraph is on the last page with nothing cut off, every part printed.'),
);

const FIVE_LINES = 'let one = 1;\nlet two = 2;\nlet three = 3;\nlet four = 4;\nlet five = 5;';

/**
 * How a document can end, each after a few lines of text (endingIn). Code blocks, tables and the
 * equation are taller than the room a line leading into them keeps (print.css)
 */
export const DOCUMENT_ENDINGS: Record<string, object[]> = {
  'a code block': [code(FIVE_LINES, 'javascript')],
  'a quote': [quote('A quote that ends the document.')],
  'a table': [table([['Name', 'Value'], ['a', '1'], ['b', '2']])],
  'a list': [list('bullet', li(1, 'one'), li(2, 'two'))],
  'a divider': [p('Above the divider.'), hr()],
  'a heading': [heading(2, 'A heading that ends the document')],
  'a block equation': [p(equation('\\begin{pmatrix} a \\\\ b \\\\ c \\\\ d \\end{pmatrix}', false))],
  'empty lines': [p('The last words.'), p(), p()],
  'a line break': [p('The last words.', br())],
  'a code block, then an empty line (as the editor leaves one)': [code(FIVE_LINES, 'javascript'), p()],
  'a table, then an empty line (as the editor leaves one)': [table([['Name', 'Value'], ['a', '1'], ['b', '2']]),
    p()],
};

/**
 * The last words each ending prints, as a PDF's text has them (findText ignores spaces): what must
 * still print once nothing after it takes room. The equation's are drawn glyphs: its box is checked
 */
export const ENDING_LAST_TEXT: Record<string, string | null> = {
  'a code block': 'let five = 5;',
  'a quote': 'A quote that ends the document.',
  'a table': 'b 2',
  'a list': 'two',
  'a divider': 'Above the divider.',
  'a heading': 'A heading that ends the document',
  'a block equation': null,
  'empty lines': 'The last words.',
  'a line break': 'The last words.',
  'a code block, then an empty line (as the editor leaves one)': 'let five = 5;',
  'a table, then an empty line (as the editor leaves one)': 'b 2',
};

/** A few lines of text, then `ending` */
export const endingIn = (ending: object[]) =>
  doc(...Array.from({ length: 6 }, (_, i) => p(`Line ${i + 1} of the text before the end.`)), ...ending);

/**
 * How far down the page the document's last mark is, in px from the top of the first page: the
 * bottom of the line its last text is on (half the line's height below the middle of its letters),
 * or of a box that shows (code, a quote, a table, a divider, a list, a block equation), as the page
 * is laid out now (print emulation, for what prints). Empty lines are no mark
 */
export const lastMarkBottom = (page: Page) => page.evaluate(() => {
  const input = [...document.querySelectorAll<HTMLElement>('.editor-input')]
    .find((element) => element.offsetHeight > 0)!;
  let lowest = 0;
  const range = document.createRange();
  const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    const lineHeight = parseFloat(getComputedStyle(node.parentElement!).lineHeight);
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      const lineBottom = Number.isNaN(lineHeight)
        ? box.bottom
        : (box.top + box.bottom) / 2 + lineHeight / 2;
      lowest = Math.max(lowest, lineBottom);
    }
  }
  const boxes = '.editor-code, .editor-quote, .editor-table, .editor-horizontal-rule, ul, ol, '
    + '.editor-equation-block';
  for (const element of input.querySelectorAll(boxes)) {
    const box = element.getBoundingClientRect();
    if (box.height > 0) lowest = Math.max(lowest, box.bottom);
  }
  return lowest + window.scrollY;
});

/**
 * Replaces window.print, which would block the test, with what a browser does when it prints:
 * beforeprint, then afterprint, before print() returns (`announces: false`: a browser that runs no
 * print events). Each call records the page's title while the print is open, as the PDF is named
 * after it, and which event was being handled then (the button's click): `printCalls()`.
 */
function installPrint(announces: boolean): void {
  type Prints = { titles: string[]; during: Array<string | null> };
  const record = window as unknown as { __prints: Prints };
  record.__prints = { titles: [], during: [] };
  window.print = () => {
    record.__prints.during.push(window.event ? window.event.type : null);
    if (announces) window.dispatchEvent(new Event('beforeprint'));
    record.__prints.titles.push(document.title);
    if (announces) window.dispatchEvent(new Event('afterprint'));
  };
}

/** The stand-in for every page the test opens from now on */
export async function stubPrint(page: Page, { announces = true } = {}): Promise<void> {
  await page.addInitScript(installPrint, announces);
}

/** The stand-in in the page as it is now */
export async function stubPrintNow(page: Page, { announces = true } = {}): Promise<void> {
  await page.evaluate(installPrint, announces);
}

/** The page's title while each print was open, in order: one per window.print() call */
export async function printTitles(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    (window as unknown as { __prints: { titles: string[] } }).__prints.titles);
}

/** For each window.print() call, the event being handled then, or null */
export async function printCalls(page: Page): Promise<Array<string | null>> {
  return page.evaluate(() =>
    (window as unknown as { __prints: { during: Array<string | null> } }).__prints.during);
}

/** A4, in inches for Chromium and millimetres for Firefox */
export const A4 = { inches: [8.27, 11.69], mm: [210, 297] } as const;

/** A paper size, in millimetres: [width, height] */
export type Paper = readonly [number, number];

export const PAPER = {
  a4: A4.mm,
  letter: [215.9, 279.4],
} as const satisfies Record<string, Paper>;

/** Firefox's names of the papers; another size is printed as given */
const PAPER_IDS = new Map<Paper, string>([[PAPER.a4, 'iso_a4'], [PAPER.letter, 'na_letter']]);

/** CSS pixels per millimetre (96 per inch) */
export const PX_PER_MM = 96 / 25.4;

/**
 * Chromium's PDF of the page as it is now, on A4, with Chrome's own header and footer on (date,
 * title, address, page numbers: what Chrome's print preview draws when that option is ticked, from
 * the same code, as no template is given). Backgrounds as the print dialog's default leaves them
 * (off): only what the page asks to print exactly prints.
 */
export async function chromiumPdf(page: Page, paper: Paper = PAPER.a4): Promise<Buffer> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { data } = await cdp.send('Page.printToPDF', {
      displayHeaderFooter: true,
      preferCSSPageSize: true,
      paperWidth: paper[0] / 25.4,
      paperHeight: paper[1] / 25.4,
    });
    return Buffer.from(data, 'base64');
  } finally {
    await cdp.detach();
  }
}

const PRINTER = 'print.printer_Mozilla_Save_to_PDF.';

/**
 * Firefox's PDF of a page of the app (`urlPath`), printed as a person does, to its built-in PDF
 * printer, on A4, with its header and footer prefs at their defaults (title and address at the top,
 * page number and date at the bottom), and backgrounds off as its print dialog has them. Runs its
 * own Firefox: printing silently to a file is a launch setting. `prepare` runs once the editor is
 * ready, before printing. Another `paper` (mm), window `width` or `deviceScaleFactor` (a phone's
 * screen, as Responsive Design Mode has it) can be given.
 */
export async function firefoxPdf(
  urlPath: string,
  prepare?: (page: Page) => Promise<void>,
  { paper = PAPER.a4, width = 1280, deviceScaleFactor = 1 }:
    { paper?: Paper; width?: number; deviceScaleFactor?: number } = {},
): Promise<Buffer> {
  const file = path.join(os.tmpdir(), `openleaf-firefox-${process.pid}-${Date.now()}.pdf`);
  const browser = await firefox.launch({
    // As playwright.config.ts: nothing can leave the machine
    proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost' },
    firefoxUserPrefs: {
      'print.always_print_silent': true,
      'print.show_print_progress': false,
      print_printer: 'Mozilla Save to PDF',
      [`${PRINTER}print_to_file`]: true,
      [`${PRINTER}print_to_filename`]: file,
      [`${PRINTER}print_headerleft`]: '&T',
      [`${PRINTER}print_headerright`]: '&U',
      [`${PRINTER}print_footerleft`]: '&PT',
      [`${PRINTER}print_footerright`]: '&D',
      [`${PRINTER}print_bgcolor`]: false,
      [`${PRINTER}print_bgimages`]: false,
      [`${PRINTER}print_paper_id`]: PAPER_IDS.get(paper) ?? '',
      [`${PRINTER}print_paper_size_unit`]: 1,
      [`${PRINTER}print_paper_width`]: String(paper[0]),
      [`${PRINTER}print_paper_height`]: String(paper[1]),
      // The same fallback rule as the suite's Firefox (playwright.config.ts)
      'gfx.font_rendering.fallback.async': false,
    },
  });
  try {
    const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor });
    await page.goto(new URL(urlPath, ENV.baseURL).href);
    await new Editor(page).ready();
    await prepare?.(page);
    // Later, so that this call returns before the print runs
    await page.evaluate(() => { setTimeout(() => window.print(), 0); });
    // Done once the file ends as a PDF does
    await expect.poll(() => fs.existsSync(file) && fs.readFileSync(file).subarray(-32).includes('%%EOF'),
      { timeout: 30_000 }).toBe(true);
    return fs.readFileSync(file);
  } finally {
    await browser.close();
    fs.rmSync(file, { force: true });
  }
}
