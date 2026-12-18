import 'server-only';

import {
  PREVIEW_DESCRIPTION, PREVIEW_IMAGE_ALT, PREVIEW_TITLE, SITE_NAME,
} from '@/app/utils/site';

import type { Metadata } from 'next';

/*
 * A page's link preview (0.12.0): the title and description a chat app shows on its card, from the
 * page's own content. It walks the stored Lexical JSON directly, without Lexical, stops as soon as
 * it has enough text, and never throws: unknown or malformed nodes are skipped.
 *
 * The rules (one test each in tests/e2e/app/link-previews.spec.ts):
 * - the title is the first heading, paragraph, list item or quote; code blocks, block equations,
 *   dividers and empty lines are skipped, and a table is never a title;
 * - the description is the text after it: list items joined with " · ", a table's header cells
 *   joined with " · ", other blocks with a space; nothing after it gives the general description;
 * - a paragraph longer than the title's limit gives its first sentence (up to ". ", "! " or "? "),
 *   if that fits, or a cut at a word, and the rest of it starts the description;
 * - a page with no text has its name as the title, and the description is a table's header cells,
 *   else the general description;
 * - our own cuts are at a word, by visible character (grapheme), and end with "…".
 */

/** About what chat apps show in full; the cut text, "…" included, is never longer */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;

/** Between list items and table header cells in a description */
const ITEM_SEPARATOR = ' · ';
const ELLIPSIS = '…';

/** Text kept from one block before it is cut (UTF-16 units): far more than any card shows */
const BLOCK_TEXT_MAX = 2000;
/** Blocks read at most: no page needs more for a card */
const BLOCKS_MAX = 200;

export interface Preview {
  title: string;
  description: string;
}

/** A block's text, and what kind of block it came from */
interface Block {
  kind: 'heading' | 'paragraph' | 'item' | 'quote' | 'table';
  text: string;
  /** The text was longer than BLOCK_TEXT_MAX, so any cut of it ends with "…" */
  truncated: boolean;
}

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && !Array.isArray(value);

const childrenOf = (node: Node): Node[] => (
  Array.isArray(node.children) ? node.children.filter(isNode) : []
);

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const graphemes = (text: string): string[] => (
  Array.from(segmenter.segment(text), ({ segment }) => segment)
);

/** Whitespace runs as one space, and none at either end */
const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * A page's address for og:url, from its name. Next.js gives a page's name already decoded
 * (`/nlp%40ia` is `nlp@ia`), so it is never decoded again (`/a%2541` stays `a%41`), and it is
 * encoded back here, so that `?`, `#` and spaces stay part of the name.
 */
export function pagePath(name: string): string {
  return `/${encodeURIComponent(name)}`;
}

/**
 * Text cut to `max` graphemes at most, "…" included: at the last space that fits, or, for a word
 * longer than that, inside it. Text that fits is returned as it is, unless it was already cut.
 */
export function cutText(text: string, max: number, truncated = false): string {
  const chars = graphemes(text);
  if (chars.length <= max && !truncated) return text;
  const room = Math.min(max - 1, chars.length);
  let end = room;
  // A space right after the room is a word's end; else go back to the last space inside it
  if (chars.length > room && chars[room] !== ' ') {
    const space = chars.lastIndexOf(' ', room - 1);
    if (space > 0) end = space;
  }
  return chars.slice(0, end).join('').trimEnd() + ELLIPSIS;
}

/** Inline text of a paragraph, heading, quote or list item: links give their text, equations their LaTeX */
function inlineText(node: Node, out: { text: string }) {
  for (const child of childrenOf(node)) {
    if (out.text.length > BLOCK_TEXT_MAX) return;
    switch (child.type) {
    case 'text':
      if (typeof child.text === 'string') out.text += child.text;
      break;
    case 'linebreak':
    case 'tab':
      out.text += ' ';
      break;
    case 'equation':
      // Only an equation in a line of text; a block equation is skipped
      if (child.inline === true && typeof child.equation === 'string') out.text += child.equation;
      break;
    case 'link':
    case 'autolink':
      inlineText(child, out);
      break;
    default:
      // Unknown inline nodes give nothing
      break;
    }
  }
}

/** The start of a text over BLOCK_TEXT_MAX, in whole graphemes: the last, maybe split, is dropped */
function keepStart(text: string): string {
  return graphemes(text.slice(0, BLOCK_TEXT_MAX)).slice(0, -1).join('');
}

function blockOf(kind: Block['kind'], node: Node): Block | null {
  const out = { text: '' };
  inlineText(node, out);
  const truncated = out.text.length > BLOCK_TEXT_MAX;
  const text = collapse(truncated ? keepStart(out.text) : out.text);
  return text ? { kind, text, truncated } : null;
}

/** A table's header cells: its header row, else its header column, else its first row */
function tableBlock(table: Node): Block | null {
  const rows = childrenOf(table).filter((row) => row.type === 'tablerow').map((row) => childrenOf(row)
    .filter((cell) => cell.type === 'tablecell'));
  const headerState = (cell: Node) => (typeof cell.headerState === 'number' ? cell.headerState : 0);
  const firstRow = rows[0] ?? [];
  let cells = firstRow.some((cell) => headerState(cell) & 1) ? firstRow : [];
  if (!cells.length) {
    cells = rows.map((row) => row[0]).filter((cell) => cell && headerState(cell) & 2);
  }
  if (!cells.length) cells = firstRow;
  const texts: string[] = [];
  let length = 0;
  for (const cell of cells.slice(0, 50)) {
    const out = { text: '' };
    for (const block of childrenOf(cell)) {
      inlineText(block, out);
      out.text += ' ';
    }
    const text = collapse(out.text.length > BLOCK_TEXT_MAX ? keepStart(out.text) : out.text);
    if (text) texts.push(text);
    length += text.length;
    if (length > BLOCK_TEXT_MAX) break;
  }
  const text = texts.join(ITEM_SEPARATOR);
  return text ? { kind: 'table', text, truncated: false } : null;
}

/** The blocks with text, in order, until there is enough for a card */
function readBlocks(content: unknown): Block[] {
  const root = isNode(content) && isNode(content.root) ? content.root : null;
  if (!root) return [];
  const blocks: Block[] = [];
  let length = 0;
  let seen = 0;
  const enough = () => blocks.length >= 2 && length > (TITLE_MAX + DESCRIPTION_MAX) * 2;
  const add = (block: Block | null) => {
    if (!block) return;
    blocks.push(block);
    length += block.text.length;
  };
  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (enough() || (seen += 1) > BLOCKS_MAX) return;
      switch (node.type) {
      case 'heading':
        add(blockOf('heading', node));
        break;
      case 'paragraph':
        add(blockOf('paragraph', node));
        break;
      case 'quote':
        add(blockOf('quote', node));
        break;
      case 'list':
        walk(childrenOf(node));
        break;
      case 'listitem': {
        // An item holding a nested list has no text of its own: its items follow
        const nested = childrenOf(node).filter((child) => child.type === 'list');
        if (nested.length) walk(nested);
        else add(blockOf('item', node));
        break;
      }
      case 'table':
        add(tableBlock(node));
        break;
      default:
        // Code, block equations, dividers and unknown nodes: skipped
        break;
      }
    }
  };
  walk(childrenOf(root));
  return blocks;
}

/** A long paragraph's first sentence, if it fits the title: up to ". ", "! " or "? " */
function firstSentence(text: string): string | null {
  const match = /^.+?[.!?](?= )/.exec(text);
  if (!match) return null;
  return graphemes(match[0]).length <= TITLE_MAX ? match[0] : null;
}

/** The text after the title: list items and table header cells joined with " · ", other blocks with a space */
function joinBlocks(blocks: Block[]): { text: string; truncated: boolean } {
  let text = '';
  let previous: Block | null = null;
  for (const block of blocks) {
    if (previous) {
      const listed = (previous.kind === 'item' && block.kind === 'item');
      text += listed ? ITEM_SEPARATOR : ' ';
    }
    text += block.text;
    previous = block;
  }
  return { text, truncated: blocks.some((block) => block.truncated) };
}

/**
 * A page's card: its title and description, from its content (the stored Lexical JSON, or null
 * for a page never saved) and its name, as Next.js gives it: decoded once, as the user typed it.
 */
export function previewOf(content: unknown, slug: string): Preview {
  // A name of spaces only (`/%20`) is shown as in the URL
  const name = cutText(collapse(slug) || encodeURIComponent(slug), TITLE_MAX);
  let blocks: Block[] = [];
  try {
    blocks = readBlocks(content);
  } catch {
    // A shape no rule expects: the card of an empty page
    blocks = [];
  }

  const first = blocks.findIndex((block) => block.kind !== 'table');
  if (first < 0) {
    // No text: the name, and a table's header cells or the general description
    const table = blocks.find((block) => block.kind === 'table');
    const description = table ? cutText(table.text, DESCRIPTION_MAX) : PREVIEW_DESCRIPTION;
    return { title: name, description };
  }

  const head = blocks[first];
  const rest = blocks.slice(first + 1);
  let title: string;
  let carried = '';
  const chars = graphemes(head.text);
  if (head.kind === 'paragraph' && (chars.length > TITLE_MAX || head.truncated)) {
    // A long paragraph: its first sentence, or a cut at a word; the rest of it comes next
    const sentence = firstSentence(head.text);
    title = sentence ?? cutText(head.text, TITLE_MAX, head.truncated);
    const used = sentence ?? title.slice(0, -ELLIPSIS.length);
    carried = collapse(head.text.slice(used.length));
  } else {
    title = cutText(head.text, TITLE_MAX, head.truncated);
  }

  const after = joinBlocks(rest);
  const description = collapse([carried, after.text].filter(Boolean).join(' '));
  return {
    title,
    description: description
      ? cutText(description, DESCRIPTION_MAX, after.truncated || (carried !== '' && head.truncated))
      : PREVIEW_DESCRIPTION,
  };
}

/** The one image of every card: public/link-preview/opengraph-image.png, a static file, never from the database */
const IMAGE = {
  // Two segments: no document's name can be this path (a name is one segment)
  url: '/link-preview/opengraph-image.png',
  width: 1200,
  height: 630,
  type: 'image/png',
  alt: PREVIEW_IMAGE_ALT,
};

/**
 * A card's head tags: Open Graph and Twitter's, with the image. `url` is the page's path (made
 * absolute with the layout's metadataBase); without it, there is no og:url.
 */
export function cardMetadata(
  { title, description, url }: Preview & { url?: string },
): Pick<Metadata, 'openGraph' | 'twitter'> {
  return {
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title,
      description,
      ...(url ? { url } : {}),
      locale: 'en_US',
      images: [IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [{ url: IMAGE.url, alt: IMAGE.alt }],
    },
  };
}

/** The general card: /, /info, the 404 page and any route without its own */
export const GENERAL_PREVIEW: Preview = { title: PREVIEW_TITLE, description: PREVIEW_DESCRIPTION };
