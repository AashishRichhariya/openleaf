/*
 * The query parameters an ad link carries that analytics reads: the campaign tags, and the click IDs
 * ad platforms add. / keeps them on its redirect to a new document (app/page.tsx); the page then
 * takes them out of the address bar and gives them to Umami's first pageview (components/analytics/AdUrlCleanup).
 */
export const AD_PARAMS: ReadonlySet<string> = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'fbclid', 'msclkid', 'ttclid', 'li_fat_id', 'twclid', 'rdt_cid',
]);

/** The global function Umami's script calls before each request, named by its data-before-send attribute */
export const BEFORE_SEND = 'openleafBeforeSend';

/** The URL without its ad parameters; every other part, other parameters included, is kept */
export function withoutAdParams(url: URL): URL {
  const clean = new URL(url.href);
  for (const key of [...clean.searchParams.keys()]) {
    if (AD_PARAMS.has(key)) clean.searchParams.delete(key);
  }
  return clean;
}
