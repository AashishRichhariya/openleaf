import 'server-only';

import { createHash } from 'node:crypto';

import { applyRanges } from '@/app/utils/blockChanges';
import { mergeBlocks } from '@/app/utils/mergeDocuments';
import {
  DocumentContent,
  getBlocks,
  isContentEmpty,
  isWithinLimits,
  SerializedBlock,
} from '@/app/utils/storedDocument';
import {
  Document,
  DocumentChanges,
  DocumentPatch,
  SaveLogEntry,
  SaveRequest,
  SaveResult,
} from '@/types';

import {
  createDocument,
  getDocumentBySlug,
  isOverItemLimit,
  StaleDocumentError,
  updateDocumentContent,
} from './document-service';
import { log, newUnits, Units } from './log';
import {
  ContentTooLargeError,
  isOverMapLimit,
  readContent,
  StoredContent,
  UnreadableContentError,
  writeContent,
} from './stored-content';

// The tabs whose saves the log can recognize: each tab's latest save, of the most recent tabs.
// A tab's latest save is all that matters, as a save landing means its earlier ones did too.
const SAVE_LOG_TABS = 10;

/** The log after a save: each tab's latest entry, of the most recent tabs, the latest last */
function withSave(log: SaveLogEntry[], entry: SaveLogEntry): SaveLogEntry[] {
  const seen = new Set<string>([entry.tab]);
  const kept = [entry];
  // From the end, as logs before 0.5.0 hold many entries per tab
  for (let index = log.length - 1; index >= 0 && kept.length < SAVE_LOG_TABS; index -= 1) {
    if (seen.has(log[index].tab)) continue;
    seen.add(log[index].tab);
    kept.push(log[index]);
  }
  return kept.reverse();
}

/**
 * What the log keeps of a tab id. The log is sent to everyone who opens the document, and a tab id
 * is what a save is accepted under, so only a hash of it is kept.
 */
export function hashTabId(tab: string): string {
  return createHash('sha256').update(tab).digest('hex').slice(0, 32);
}
const MAX_ATTEMPTS = 6;

/**
 * Names that are never documents, compared lowercased. Saves to them are refused as for a locked
 * document, before the database is read.
 *
 * SERVED_SLUGS: a route of the app answers them (app/info, robots.ts, sitemap.ts, llms.txt). Other
 * spellings redirect to the lowercase URL (app/[slug]).
 */
const SERVED_SLUGS = new Set(['info', 'robots.txt', 'sitemap.xml', 'llms.txt']);
/**
 * NEVER_DOCUMENT_SLUGS: crawlers and browsers ask for them, and no route serves them: they answer
 * 404 in any spelling (app/[slug]).
 */
const NEVER_DOCUMENT_SLUGS = new Set([
  'ads.txt',
  'app-ads.txt',
  'humans.txt',
  'security.txt',
  'llms-full.txt',
  'favicon.ico',
  'apple-touch-icon.png',
  'apple-touch-icon-precomposed.png',
  'browserconfig.xml',
  'site.webmanifest',
  'manifest.json',
]);
const RESERVED_SLUGS = new Set([...SERVED_SLUGS, ...NEVER_DOCUMENT_SLUGS]);

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.toLowerCase());
}

/** A name a route of the app serves (see SERVED_SLUGS) */
export function isServedSlug(slug: string): boolean {
  return SERVED_SLUGS.has(slug.toLowerCase());
}

/** A name that is never a document and has no route (see NEVER_DOCUMENT_SLUGS) */
export function isNeverDocumentSlug(slug: string): boolean {
  return NEVER_DOCUMENT_SLUGS.has(slug.toLowerCase());
}

type Decision = { content: DocumentContent } | SaveResult;

/** What a save took, for its log event */
export interface SaveStats extends Units {
  /** Rounds of read, decide and write: more than one when the document changed meanwhile */
  attempts: number;
  /** Compressed bytes of the content stored after the save, or as read if nothing was written */
  bytesStored: number;
}

export function newSaveStats(): SaveStats {
  return { ...newUnits(), attempts: 0, bytesStored: 0 };
}

/** Bytes of an item's content as stored: content_gz's, or 0 for content stored the old way */
function storedBytes(item: StoredContent | null): number {
  return item?.content_gz instanceof Uint8Array ? item.content_gz.byteLength : 0;
}

/**
 * A document's content, or null. Content that can't be read is logged, and throws, so that no
 * save or page treats it as empty
 */
export function readDocumentContent(document: Document | null): DocumentContent | null {
  try {
    return readContent(document);
  } catch (error) {
    if (error instanceof UnreadableContentError) log.error('save.unreadable', { slug: document?.slug });
    throw error;
  }
}

/**
 * The client never decides whether a document is created, updated or locked. The stored
 * document does, and every write is conditional on it being unchanged since it was read.
 */
async function save(
  slug: string,
  tab: string,
  seq: number,
  decide: (stored: Document | null, content: DocumentContent | null) => Decision,
  stats: SaveStats = newSaveStats(),
): Promise<SaveResult> {
  if (isReservedSlug(slug)) return { status: 'read-only' };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    stats.attempts = attempt + 1;
    const stored = await getDocumentBySlug(slug, { units: stats });
    stats.bytesStored = storedBytes(stored);
    // Up to 0.3.0 anyone could store any value here, and the page treats every truthy one as locked
    if (stored?.read_only) return { status: 'read-only' };

    // Stored content that can't be read throws here, so that no save overwrites it
    const decision = decide(stored, readDocumentContent(stored));
    if ('status' in decision) return decision;

    // Strictly increasing, as it identifies the revision
    const previous = Date.parse(stored?.updated_at ?? '') || 0;
    const now = new Date(Math.max(Date.now(), previous + 1)).toISOString();
    const entry: SaveLogEntry = { tab, seq, at: now };

    try {
      // Compressed, and checked to read back, before anything is written
      const content = writeContent(decision.content);
      if (stored) {
        await updateDocumentContent(stored, {
          content,
          updated_at: now,
          save_log: withSave(stored.save_log ?? [], entry),
        }, stats);
      } else {
        await createDocument({
          slug,
          ...content,
          read_only: false,
          version: 1, // Default version
          created_at: now,
          updated_at: now,
          save_log: [entry],
        }, stats);
      }
      stats.bytesStored = storedBytes(content as StoredContent);
      return { status: 'saved', revision: now };
    } catch (error) {
      if (error instanceof StaleDocumentError) continue;
      if (error instanceof ContentTooLargeError) return { status: 'too-large' };
      if (isOverItemLimit(error)) return { status: 'too-large' };
      throw error;
    }
  }
  log.error('save.stale-loop', { slug, attempts: MAX_ATTEMPTS });
  throw new Error(`Document ${slug} kept changing while it was being saved`);
}

function withBlocks(
  content: DocumentContent | null,
  children: SerializedBlock[],
  root: DocumentChanges['root'] = {},
): DocumentContent {
  return {
    root: {
      direction: null,
      format: '',
      indent: 0,
      version: 1,
      ...content?.root,
      ...root,
      type: 'root',
      children,
    },
  };
}

/** The stored content with the changes, or null if they don't fit it */
function applyChanges(
  content: DocumentContent | null,
  changes: DocumentChanges,
): DocumentContent | null {
  const blocks = getBlocks(content);
  if (blocks.length !== changes.count) return null;
  const children = applyRanges(blocks, changes.ranges);
  return children && withBlocks(content, children, changes.root);
}

function applyPatch(content: DocumentContent | null, patch: DocumentPatch): DocumentContent | null {
  const blocks = getBlocks(content);
  if (blocks.length !== patch.count || patch.start + patch.end > blocks.length) return null;
  const children = [
    ...blocks.slice(0, patch.start),
    ...patch.blocks,
    ...blocks.slice(blocks.length - patch.end),
  ];
  return withBlocks(content, children);
}

/**
 * Save an edit made on a known revision of a document
 */
export function saveDocument(request: SaveRequest, stats?: SaveStats): Promise<SaveResult> {
  const { tab, seq, revision } = request;

  const tabHash = hashTabId(tab);
  return save(request.slug.toLowerCase(), tabHash, seq, (stored, storedContent) => {
    const current = stored?.updated_at ?? null;
    const log = stored?.save_log ?? [];
    const last = log.at(-1);
    // An older save of the same tab that arrived late
    if (log.some((entry) => entry.tab === tabHash && entry.seq >= seq)) {
      return { status: 'saved', revision: current };
    }

    const basedOnCurrent = revision === current;
    // Or on this tab's previous save, whose response it hasn't seen yet
    const basedOnOwnSave = !!stored && last?.tab === tabHash && last.at === stored.updated_at;
    if (request.changes) {
      if (basedOnCurrent) {
        const changed = applyChanges(storedContent, request.changes);
        // The base matches, but the blocks don't: only the whole document can tell
        if (!changed) return { status: 'resend' };
        // Limited as a whole document is, though each request only sends some of it
        return isWithinLimits(changed) ? { content: changed } : { status: 'too-large' };
      }
      // Its positions are in a revision older than its own save, so the whole document is
      // needed, which is then taken as it is, as always
      if (basedOnOwnSave) return { status: 'resend' };
    } else if (request.patch) {
      const patched = basedOnCurrent ? applyPatch(storedContent, request.patch) : null;
      if (patched) return { content: patched };
    } else if (request.content) {
      if (basedOnCurrent || basedOnOwnSave) return { content: request.content };
    }
    return {
      status: 'conflict',
      revision: current,
      content: storedContent,
    };
  }, stats);
}

/**
 * Save from a tab that was loaded on 0.3.0. It knows no revision, so its later saves replace
 * the content as they used to. Its first save, though, can't wipe out an existing document.
 * TEMPORARY: only app/api/legacy-save uses it, and goes with it (see its route.ts).
 */
export function saveFromOldTab(
  slug: string,
  content: DocumentContent,
  claimsNewDocument: boolean,
  stats?: SaveStats,
): Promise<SaveResult> {
  return save(slug.toLowerCase(), 'old-tab', 0, (_stored, existing) => {
    // These tabs could never store more than DynamoDB held as a map, and still can't
    if (isOverMapLimit(content)) return { status: 'too-large' };
    if (!claimsNewDocument || !existing || isContentEmpty(existing)) return { content };

    const local = getBlocks(content);
    const empty = getBlocks(null);
    const { blocks } = mergeBlocks(empty, local, empty, getBlocks(existing));
    const merged = {
      root: {
        ...existing.root,
        children: blocks.map((block) => ('keep' in block ? local[block.keep] : block.insert)),
      },
    };
    return isOverMapLimit(merged) ? { status: 'too-large' } : { content: merged };
  }, stats);
}
