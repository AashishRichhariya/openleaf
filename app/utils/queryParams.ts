/*
 * Query parameters. openleaf's pages read none, and the address bar shows none: once a page is up, every
 * parameter not in KEPT_PARAMS leaves the address, and Umami's first pageview still gets the address as
 * it arrived (components/analytics/AddressCleanup).
 */

/**
 * The query parameters an ad link carries that analytics reads: the campaign tags, and the click IDs
 * ad platforms add. / keeps them on its redirect to a new document (app/page.tsx), and drops the rest.
 */
export const AD_PARAMS: ReadonlySet<string> = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'fbclid', 'msclkid', 'ttclid', 'li_fat_id', 'twclid', 'rdt_cid',
]);

/**
 * The query parameters the address bar keeps. None today: a feature that reads one adds it here, or
 * the parameter disappears from the address as soon as the page is up.
 */
export const KEPT_PARAMS: ReadonlySet<string> = new Set<string>([]);

/** The URL as the address bar shows it: only the parameters in `kept` stay; the path and the hash are kept */
export function cleanAddress(url: URL, kept: ReadonlySet<string> = KEPT_PARAMS): URL {
  const clean = new URL(url.href);
  for (const key of [...clean.searchParams.keys()]) {
    if (!kept.has(key)) clean.searchParams.delete(key);
  }
  // A query left empty goes with its "?" (an address can end in a bare "?")
  if (clean.searchParams.size === 0) clean.search = '';
  return clean;
}
