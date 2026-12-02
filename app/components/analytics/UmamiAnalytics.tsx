import Script from 'next/script';

import { BEFORE_SEND } from './umami';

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
      // Gives the first pageview the address as it arrived, before AddressCleanup cleaned it
      data-before-send={BEFORE_SEND}
      defer
    />
  );
}
