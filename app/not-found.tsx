import Link from 'next/link';

import { cardMetadata, GENERAL_PREVIEW } from '@/server/preview';

import AddressForm from './components/address-form/AddressForm';
import { NOT_FOUND_TITLE } from './utils/site';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: NOT_FOUND_TITLE,
  robots: { index: false, follow: false },
  // The general link preview (0.12.0)
  ...cardMetadata(GENERAL_PREVIEW),
};

/*
 * The 404 page: names that are never documents (app/[slug]), and paths no route serves. The same
 * for everyone (since 0.8.0 the address form's example names replace a random suggestion drawn on
 * every request), so Next.js builds it once.
 */
export default function NotFound() {
  return (
    <div className="not-found-root">
      <section className="not-found-content" aria-labelledby="not-found-title">
        <h1 id="not-found-title" className="not-found-title">This page isn&apos;t available.</h1>
        <AddressForm page="404" />
        {/* A blank page is an empty box and Enter (0.8.0: the "Give me a blank page" link is gone) */}
        <p className="not-found-links">
          <Link href="/info" className="not-found-link">What is openleaf?</Link>
        </p>
      </section>
    </div>
  );
}
