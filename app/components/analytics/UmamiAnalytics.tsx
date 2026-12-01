import Script from 'next/script';

import { BEFORE_SEND } from '@/app/utils/adParams';

interface UmamiAnalyticsProps {
  websiteId: string;
  scriptUrl: string;
}

export default function UmamiAnalytics({ websiteId, scriptUrl }: UmamiAnalyticsProps) {
  return (
    <Script
      id="umami-analytics"
      strategy="afterInteractive"
      src={scriptUrl}
      data-website-id={websiteId}
      // Puts an ad link's tags, taken out of the address bar, back on the first pageview (AdUrlCleanup)
      data-before-send={BEFORE_SEND}
      defer
    />
  );
}
