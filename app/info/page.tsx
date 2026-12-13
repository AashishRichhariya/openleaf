import content from '@/content/info.json';

import AddressForm from '../components/address-form/AddressForm';
import InfoLinkEvents from '../components/analytics/InfoLinkEvents';
import EditorContainer from '../components/editor/EditorContainer';
import {
  FEATURES,
  GITHUB_URL,
  INFO_TITLE,
  INFO_URL,
  LICENSE_URL,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from '../utils/site';

import { renderEditorHtml } from './editor-html';

import type { SerializedEditorState } from 'lexical';
import type { Metadata } from 'next';

/*
 * The info page, built once from content/info.json (pnpm info:edit / info:save change it). Its HTML
 * holds the whole content, drawn by the editor's own code at build time, and the editor then takes
 * over with the same content. Visitors can type and play, but nothing is ever sent: the editor runs
 * as for a read-only document, without saving, and the server refuses saves to `info` anyway.
 * Above it, the page's title and the address form, which opens the visitor's own document in this
 * tab: this page saves nothing, so visitors need a clear way to a page that does.
 */
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: INFO_TITLE,
  description: SITE_DESCRIPTION,
  alternates: { canonical: INFO_URL },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    title: INFO_TITLE,
    description: SITE_DESCRIPTION,
    url: INFO_URL,
    locale: 'en_US',
  },
};

/** What search engines read about openleaf: schema.org's WebApplication */
const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  description: SITE_DESCRIPTION,
  applicationCategory: 'UtilitiesApplication',
  operatingSystem: 'Any',
  browserRequirements: 'Requires JavaScript and a modern web browser',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  license: LICENSE_URL,
  featureList: FEATURES,
  sameAs: [GITHUB_URL],
};

// Inside a script, "<" could end it early
const STRUCTURED_DATA_JSON = JSON.stringify(STRUCTURED_DATA).replace(/</g, '\\u003c');

const INFO = content as unknown as SerializedEditorState;

export default function InfoPage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: STRUCTURED_DATA_JSON }} />
      <section className="info-header" aria-labelledby="info-title">
        <h1 id="info-title" className="info-title">Welcome to openleaf</h1>
        <AddressForm page="info" />
      </section>
      <EditorContainer
        slug="info"
        initialContent={JSON.stringify(INFO)}
        isReadOnly
        staticHtml={renderEditorHtml(INFO)}
      />
      {/* Umami's info-link event for links followed in the content; draws nothing */}
      <InfoLinkEvents />
    </>
  );
}
