export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { redirect } from 'next/navigation';
import { after } from 'next/server';

import { findAvailableSlug } from '@/server/document-service';
import { flushLogs, log, newUnits } from '@/server/log';

export default async function Home() {
  after(flushLogs);
  const units = newUnits();
  const { slug, attempts, fallback } = await findAvailableSlug(20, units);
  // Every slug checked was taken, so the new page opens an existing document
  log[fallback ? 'warn' : 'info']('slug.create', { slug, attempts, fallback, rcu: units.rcu });
  redirect(`/${slug}`);
}
