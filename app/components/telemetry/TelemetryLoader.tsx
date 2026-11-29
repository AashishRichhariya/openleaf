'use client';

import { useEffect } from 'react';

/*
 * Loads the sender (sender.ts) once the page has loaded and the browser is idle, as Umami loads
 * after the page: none of its code is in the first load.
 */
export default function TelemetryLoader(): null {
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (!cancelled) void import('./sender').then((sender) => sender.start());
    };
    const whenIdle = () => {
      if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 5000 });
      else setTimeout(load, 1000);
    };
    if (document.readyState === 'complete') whenIdle();
    else window.addEventListener('load', whenIdle, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('load', whenIdle);
    };
  }, []);
  return null;
}
