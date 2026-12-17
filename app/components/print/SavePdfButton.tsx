'use client';

import { useEffect } from 'react';

import { SavePdfIcon } from '../icons/social-links/save-pdf';
import { IconButton } from '../ui';

import { printDocument, watchPrinting } from './printing';

/**
 * The navbar's Save as PDF button: prints the page, which the print styles turn into just the
 * document (printing.ts). Shown only on pages with a document (globals.css). It also watches prints
 * started from the browser (Ctrl/Cmd+P, its menu), for the PDF's name and Umami's event: the navbar
 * is on every page.
 */
export default function SavePdfButton() {
  useEffect(() => watchPrinting(), []);
  return (
    <IconButton
      icon={<SavePdfIcon />}
      label="Save as PDF"
      tooltip="Save as PDF"
      onClick={printDocument}
      className="save-pdf-button"
    />
  );
}
