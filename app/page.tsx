export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';

import { AD_PARAMS } from '@/app/utils/queryParams';
import { agentFields, classifyAgent, type Agent } from '@/server/agent';
import { findAvailableSlug } from '@/server/document-service';
import { flushLogs, log, newUnits } from '@/server/log';

// Ad links point at /: the campaign tags and ad click IDs go on to the new document's URL, where analytics
// reads them. Every other parameter is dropped.
type SearchParams = Record<string, string | string[] | undefined>;

function keptQuery(searchParams: SearchParams): string {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (!AD_PARAMS.has(key)) continue;
    for (const one of [value].flat()) if (one !== undefined) kept.append(key, one);
  }
  const query = kept.toString();
  return query ? `?${query}` : '';
}

/*
 * Chat apps' link previews and crawlers (search and AI) go to /info, which carries the general card
 * (0.12.0): following / to a new random page showed a blank page, and picked a name for nothing.
 * Only these named lists decide it, never isbot's generic `bot`, so a person is never sent there.
 */
const TO_INFO: ReadonlySet<Agent> = new Set(['preview', 'search', 'ai-crawler']);

export default async function Home({ searchParams }: { searchParams: Promise<SearchParams> }) {
  after(flushLogs);
  const userAgent = (await headers()).get('user-agent');
  if (TO_INFO.has(classifyAgent(userAgent).agent)) {
    log.info('home.redirect', { to: 'info', ...agentFields(userAgent) });
    redirect(`/info${keptQuery(await searchParams)}`);
  }
  const units = newUnits();
  const { slug, attempts, fallback } = await findAvailableSlug(20, units);
  // Every slug checked was taken, so the new page opens an existing document
  log[fallback ? 'warn' : 'info']('slug.create', {
    slug,
    attempts,
    fallback,
    rcu: units.rcu,
    ...agentFields(userAgent),
  });
  redirect(`/${slug}${keptQuery(await searchParams)}`);
}
