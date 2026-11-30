import { MetadataRoute } from 'next';

import { INFO_URL } from './utils/site';

/** Only the info page: documents belong to their writers, and are marked noindex */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: INFO_URL }];
}
