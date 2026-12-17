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
 * Browsers announce a print with beforeprint, then afterprint once its dialog closes. Desktop
 * browsers announce it inside window.print(), so the button's print is known as such when
 * beforeprint comes. Should a browser announce it later, or never, the button's print still counts
 * once (ANNOUNCE_WAIT_MS). Should afterprint never come, the next press of a key or a pointer on the
 * page ends the print (the page gets none while a print dialog is open): the title always comes
 * back. Not the print media query, which may turn off while a print dialog is still open.
 */
import { track } from '../analytics/track';

/** What started a print, as Umami's save-pdf event reports it */
export type PrintStart = 'button' | 'browser';

/** How long the button's print waits to be announced before it counts as unannounced */
const ANNOUNCE_WAIT_MS = 1000;
/** A print announced this long after the button counted it unannounced is that same print */
const LATE_ANNOUNCE_MS = 10_000;

/** The button called window.print(), and no beforeprint has come since */
let buttonPending = false;
/** When the button's print was counted without being announced */
let countedUnannouncedAt = 0;
/** Between beforeprint and the print's end. Announced twice, a print still counts once */
let printing = false;
/** The page's own title while the document's name replaces it */
let savedTitle: string | null = null;
/** Removes what ends a print that afterprint didn't */
let stopWatchingEnd: (() => void) | null = null;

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

function endPrint(): void {
  printing = false;
  stopWatchingEnd?.();
  stopWatchingEnd = null;
  restoreTitle();
}

/** Other ways a print ends, for a browser that never sends afterprint */
function watchEnd(): void {
  window.addEventListener('pointerdown', endPrint, true);
  window.addEventListener('keydown', endPrint, true);
  stopWatchingEnd = () => {
    window.removeEventListener('pointerdown', endPrint, true);
    window.removeEventListener('keydown', endPrint, true);
  };
}

function onBeforePrint(): void {
  if (printing) return;
  printing = true;
  const fromButton = buttonPending;
  buttonPending = false;
  if (!hasDocument()) return;
  watchEnd();
  const lateAnnounce = !fromButton && Date.now() - countedUnannouncedAt < LATE_ANNOUNCE_MS;
  countedUnannouncedAt = 0;
  if (!lateAnnounce) track('save-pdf', { how: fromButton ? 'button' : 'browser' });
  const name = documentName(window.location.pathname);
  if (name) {
    savedTitle = document.title;
    document.title = name;
  }
}

/**
 * Listens for prints, however they start. Returns what stops it, which also puts the title back if
 * a print is still open.
 */
export function watchPrinting(): () => void {
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('afterprint', endPrint);
  return () => {
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('afterprint', endPrint);
    buttonPending = false;
    endPrint();
  };
}

/** Prints the page, as the Save as PDF button's print */
export function printDocument(): void {
  buttonPending = true;
  try {
    window.print();
  } finally {
    // Not announced yet: wait a moment for a browser that announces late, then count it anyway
    if (buttonPending) {
      setTimeout(() => {
        if (!buttonPending) return;
        buttonPending = false;
        if (!hasDocument()) return;
        countedUnannouncedAt = Date.now();
        track('save-pdf', { how: 'button' });
      }, ANNOUNCE_WAIT_MS);
    }
  }
}
