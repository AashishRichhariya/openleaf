export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { redirect } from 'next/navigation';
import { after } from 'next/server';

import { findAvailableSlug } from '@/server/document-service';
import { flushLogs, log, newUnits } from '@/server/log';

// Ad links point at /: the campaign tags and ad click IDs go on to the new document's URL, where analytics
// reads them. Every other parameter is dropped.
const KEPT_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gclid', 'fbclid', 'msclkid', 'ttclid', 'li_fat_id', 'twclid', 'rdt_cid',
]);

type SearchParams = Record<string, string | string[] | undefined>;

function keptQuery(searchParams: SearchParams): string {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (!KEPT_PARAMS.has(key)) continue;
    for (const one of [value].flat()) if (one !== undefined) kept.append(key, one);
  }
  const query = kept.toString();
  return query ? `?${query}` : '';
}

export default async function Home({ searchParams }: { searchParams: Promise<SearchParams> }) {
  after(flushLogs);
  const units = newUnits();
  const { slug, attempts, fallback } = await findAvailableSlug(20, units);
  // Every slug checked was taken, so the new page opens an existing document
  log[fallback ? 'warn' : 'info']('slug.create', { slug, attempts, fallback, rcu: units.rcu });
  redirect(`/${slug}${keptQuery(await searchParams)}`);
}
