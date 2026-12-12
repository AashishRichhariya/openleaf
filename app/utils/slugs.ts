/**
 * What a document's name (its slug) may be, shared by the server and the browser (the 404 page
 * checks a name before opening it).
 */

// DynamoDB's limit for a partition key. Documents are stored under the lowercase slug, which can
// take more bytes
export const MAX_SLUG_BYTES = 2048;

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

/**
 * A reserved name the address form (components/address-form) may still open: a page made for
 * people to read. The other served names are for crawlers, and stay refused there.
 */
const READER_SLUGS = new Set(['info']);

/** Whether the address form refuses the name: reserved, and not a page made for people */
export function isRefusedByForm(slug: string): boolean {
  return isReservedSlug(slug) && !READER_SLUGS.has(slug.toLowerCase());
}

/** A name that is never a document and has no route (see NEVER_DOCUMENT_SLUGS) */
export function isNeverDocumentSlug(slug: string): boolean {
  return NEVER_DOCUMENT_SLUGS.has(slug.toLowerCase());
}

const encoder = new TextEncoder();

/** Whether the name fits in a partition key, as typed and lowercased */
export function fitsSlugLimit(slug: string): boolean {
  return encoder.encode(slug).byteLength <= MAX_SLUG_BYTES
    && encoder.encode(slug.toLowerCase()).byteLength <= MAX_SLUG_BYTES;
}
