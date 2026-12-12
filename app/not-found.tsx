import Link from 'next/link';

import AddressForm from './components/address-form/AddressForm';
import { NOT_FOUND_TITLE } from './utils/site';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: NOT_FOUND_TITLE,
  robots: { index: false, follow: false },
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
        <AddressForm />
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
