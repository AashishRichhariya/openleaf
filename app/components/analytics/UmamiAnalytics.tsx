import Script from 'next/script';

import { BEFORE_SEND } from './umami';

interface UmamiAnalyticsProps {
  websiteId: string;
  scriptUrl: string;
  /**
   * Where the tracker sends, when not its default. Only `pnpm umami:local` sets it, to point the
   * Cloud tracker at a local Umami; production has none, so its tag is as before.
   */
  hostUrl?: string;
}

export default function UmamiAnalytics({ websiteId, scriptUrl, hostUrl }: UmamiAnalyticsProps) {
  return (
    <Script
      id="umami-analytics"
      strategy="afterInteractive"
      src={scriptUrl}
      data-website-id={websiteId}
      // Gives the first pageview the address as it arrived, before AddressCleanup cleaned it
      data-before-send={BEFORE_SEND}
      {...(hostUrl ? { 'data-host-url': hostUrl } : {})}
      defer
    />
  );
}
