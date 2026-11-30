import { MetadataRoute } from 'next';

import { SITE_URL } from './utils/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        // Pages and the files that draw them (/_next/), so that crawlers can render them
        allow: ['/'],
        disallow: [
          '/api/', // The documents API and the browser's logs
          '/_vercel/', // Vercel's own files
        ],
      },
    ],
    host: SITE_URL,
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
