import { Geist, Geist_Mono } from 'next/font/google';

import AddressCleanup from './components/analytics/AddressCleanup';
import UmamiAnalytics from './components/analytics/UmamiAnalytics';
import Navbar from './components/Navbar';
import { TELEMETRY_STUB } from './components/telemetry/stub';
import TelemetryLoader from './components/telemetry/TelemetryLoader';
import { SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME, SITE_URL } from './utils/site';

import type { Metadata } from 'next';
import './globals.css';
// After globals.css: same specificity, the print rules win
import './print.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_NAME,
  applicationName: SITE_NAME,
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    locale: 'en_US',
  },
  twitter: { card: 'summary' },
  icons: {
    // Modern browsers - SVG favicons
    icon: [
      { url: '/favicon/animated-favicon-minified.svg', type: 'image/svg+xml' },
      { url: '/favicon/static-favicon-minified.svg', type: 'image/svg+xml' },
      { url: '/favicon/favicon.ico' }, // For older browsers
      { url: '/favicon/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
    ],
    // Apple devices
    apple: [
      {
        url: '/favicon/apple-icon.png',
        sizes: '180x180',
        type: 'image/png',
      },
    ],
    // Other device-specific icons
    other: [
      {
        url: '/favicon/favicon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        url: '/favicon/favicon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
  },
  manifest: '/favicon/manifest.json',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <head>
        {/* Before any other script, so that it sees every error (components/telemetry) */}
        <script dangerouslySetInnerHTML={{ __html: TELEMETRY_STUB }} />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <Navbar />
        <main className="editor-main">
          {children}
          <AddressCleanup />
          <UmamiAnalytics 
            websiteId={process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID || ''}
            scriptUrl={process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL || ''}
            hostUrl={process.env.NEXT_PUBLIC_UMAMI_HOST_URL || undefined}
          />
          <TelemetryLoader />
        </main>
      </body>
    </html>
  );
}
