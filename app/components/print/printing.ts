/*
 * Printing, which is how openleaf saves a PDF: the browser's own print, where the print styles
 * (app/print.css) leave only the document. No library: the browser draws the PDF, with real,
 * selectable text and links that work.
 *
 * Whatever starts a print (the navbar's Save as PDF button, Ctrl/Cmd+P, the browser's menu), on a
 * page with a document:
 * - the page's title is the document's name while it prints, as browsers name the PDF after the
 *   title (`<slug>.pdf`). It is put back after, as the title also shows in tabs, history and
 *   bookmarks;
 * - Umami's save-pdf event is sent, once per print (analytics/track.ts): `how` is `button` when the
 *   button started it, `browser` otherwise (the two browser ways can't be told apart).
 * Pages without a document (the 404 page) print as they are, and send nothing.
 *
 * Browsers announce a print with beforeprint, then afterprint once its dialog closes. In every
 * desktop browser, window.print() announces it before it returns, so a print the button started is
 * known by the time beforeprint comes.
 */
import { track } from '../analytics/track';

/** What started a print, as Umami's save-pdf event reports it */
export type PrintStart = 'button' | 'browser';

let buttonPrinting = false;
/** Between beforeprint and afterprint. Announced twice, a print still counts once */
let printing = false;
/** beforeprint events seen, so that the button knows whether its print was announced */
let announced = 0;
/** The page's own title while the document's name replaces it */
let savedTitle: string | null = null;

/**
 * The name of the document at `pathname` (`/notes` → `notes`), as typed in the address, or null
 * where the path can't be a document's.
 */
export function documentName(pathname: string): string | null {
  let name: string;
  try {
    name = decodeURIComponent(pathname.slice(1));
  } catch {
    return null;
  }
  return name && !name.includes('/') ? name : null;
}

/** As the CSS that shows the button has it (globals.css): a page with the editor has a document */
function hasDocument(): boolean {
  return document.querySelector('.editor-input') !== null;
}

function restoreTitle(): void {
  if (savedTitle === null) return;
  document.title = savedTitle;
  savedTitle = null;
}

function onBeforePrint(): void {
  if (printing) return;
  printing = true;
  announced += 1;
  if (!hasDocument()) return;
  track('save-pdf', { how: buttonPrinting ? 'button' : 'browser' });
  const name = documentName(window.location.pathname);
  if (name) {
    savedTitle = document.title;
    document.title = name;
  }
}

function onAfterPrint(): void {
  printing = false;
  restoreTitle();
}

/**
 * Listens for prints, however they start. Returns what stops it, which also puts the title back if
 * a print is still open.
 */
export function watchPrinting(): () => void {
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('afterprint', onAfterPrint);
  return () => {
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('afterprint', onAfterPrint);
    printing = false;
    restoreTitle();
  };
}

/** Prints the page, as the Save as PDF button's print */
export function printDocument(): void {
  const before = announced;
  buttonPrinting = true;
  try {
    window.print();
  } finally {
    buttonPrinting = false;
    // A browser that never announces prints still counts the button's
    if (announced === before && hasDocument()) track('save-pdf', { how: 'button' });
  }
}
