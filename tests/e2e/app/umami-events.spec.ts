/*
 * Umami: what openleaf sends it. Pageviews come from Umami's tracker itself (their address as it
 * arrived: clean-addresses.spec.ts). These tests check what loads and what is sent.
 */
import { BEFORE_SEND } from '../../../app/components/analytics/umami';
import { newSlug } from '../support/db';
import { expect, test } from '../support/test';

import type { Page, Request } from '@playwright/test';

const TAGS = 'utm_source=reddit&utm_medium=paid&utm_campaign=launch-1';

/** Every request that looks like analytics: the tracker, or a send */
function watchAnalytics(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (request: Request) => {
    if (/umami|\/api\/send/i.test(request.url())) seen.push(request.url());
  });
  return seen;
}

// Today's behavior -------------------------------------------------------------------------------

test('umami: with the variables empty (the e2e build), no tracker loads and nothing is sent',
  async ({ ed, page, external, problems }) => {
    const analytics = watchAnalytics(page);
    for (const path of [`/${newSlug()}?${TAGS}`, '/info', '/humans.txt']) {
      await page.goto(path);
      if (path.includes('?')) {
        await ed.ready();
        await ed.type('typed without analytics');
      }
      await expect.poll(() => page.url()).not.toContain('?');
      expect(await page.evaluate(() => typeof (window as { umami?: unknown }).umami)).toBe('undefined');
    }
    await page.waitForTimeout(1500);
    expect(analytics).toEqual([]);
    expect(external.filter((url) => /umami/i.test(url))).toEqual([]);
    // Chromium logs the 404 page's own status, which it is by design
    expect(problems.filter((problem) => !problem.includes('status of 404'))).toEqual([]);
  });

test('umami: the script tag has exactly the attributes layout.tsx gives it, and no host', async ({ page }) => {
  for (const path of [`/${newSlug()}`, '/info', '/humans.txt']) {
    await page.goto(path);
    const script = page.locator('script#umami-analytics');
    await expect(script).toHaveCount(1);
    const attributes = await script.evaluate((element) => Object.fromEntries(
      element.getAttributeNames().map((name) => [name, element.getAttribute(name)]),
    ));
    // The e2e build's variables are empty; production has its website id and script URL in them
    expect(attributes, path).toEqual({
      id: 'umami-analytics',
      'data-website-id': '',
      'data-before-send': BEFORE_SEND,
      defer: '',
      'data-nscript': 'afterInteractive',
      // Next.js renders the empty variable as it is; a browser fetches nothing for an empty src
      src: '',
    });
  }
});
