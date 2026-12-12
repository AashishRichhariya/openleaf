import Link from 'next/link';
import { connection } from 'next/server';

import { generateRandomSlug } from '@/server/document-utils';

import AddressForm from './components/address-form/AddressForm';
import { NOT_FOUND_TITLE } from './utils/site';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: NOT_FOUND_TITLE,
  robots: { index: false, follow: false },
};

/*
 * The 404 page: names that are never documents (app/[slug]), and paths no route serves. Rendered on
 * every request (connection()), or Next.js would build it once and every visitor would get the same
 * suggestion. The suggestion is a random name nobody checked: it is very likely free, and reading
 * the table to be sure would cost a read on every 404.
 */
export default async function NotFound() {
  await connection();
  const suggestion = generateRandomSlug();

  return (
    <div className="not-found-root">
      <section className="not-found-content" aria-labelledby="not-found-title">
        <h1 id="not-found-title" className="not-found-title">This page isn&apos;t available.</h1>
        <AddressForm suggestion={suggestion} />
        <p className="not-found-links">
          {/* As the navbar logo, which opens a new document, but in this tab: this one is a dead end */}
          <Link href="/" prefetch={false} className="not-found-link">Give me a blank page</Link>
          <span aria-hidden="true" className="not-found-dot">·</span>
          <Link href="/info" className="not-found-link">What is openleaf?</Link>
        </p>
      </section>
    </div>
  );
}
