'use client';

import { useEffect } from 'react';

import { cleanAddress } from '@/app/utils/queryParams';

import { BEFORE_SEND } from './umami';

/*
 * openleaf's addresses carry no query: a page reads none, and minimal addresses are part of what it
 * is. But links arrive with them: an ad link's campaign tags and click IDs (app/page.tsx keeps them
 * on the redirect from /), and other sites' tracking parameters (?ref=..., ?si=...). Analytics needs
 * them once, on the visit's first pageview; the visitor never does, and a shared copy of the link
 * would count for the same ad again.
 *
 * So once the page is up, every parameter not in KEPT_PARAMS leaves the address (history.replaceState,
 * no reload), and Umami's tracker, which calls BEFORE_SEND before each request (data-before-send),
 * still gets the address as it arrived on the first pageview, whichever of the two happens first:
 * - the address is cleaned before Umami loads (the usual order, Umami loads after the page): the
 *   first pageview has the clean address, and gets the original one back;
 * - Umami loaded first: its first pageview already had the original address, and the pageview it
 *   sends because the address changed (it follows replaceState) is dropped, as it would count the
 *   visit twice.
 */

interface UmamiPayload {
  url?: string;
  referrer?: string;
  /** Set on events, absent on pageviews */
  name?: string;
  [key: string]: unknown;
}

/** The address as it arrived, and as the cleanup left it, until Umami has sent the visit's first pageview */
let cleaned: { tagged: string; clean: string } | null = null;

function absolute(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return null;
  }
}

export function beforeSend(type: string, payload: UmamiPayload): UmamiPayload | null {
  if (!cleaned || type !== 'event' || payload.name !== undefined) return payload;
  const { tagged, clean } = cleaned;
  const url = absolute(payload.url);
  // Umami read the address before it was cleaned: the pageview has it as it arrived
  if (url === tagged) {
    cleaned = null;
    return payload;
  }
  if (url !== clean) return payload;
  cleaned = null;
  // The pageview Umami sends because the cleanup changed the address: the visit was counted
  if (absolute(payload.referrer) === tagged) return null;
  return { ...payload, url: tagged };
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>)[BEFORE_SEND] = beforeSend;
}

export default function AddressCleanup(): null {
  useEffect(() => {
    const here = new URL(window.location.href);
    const clean = cleanAddress(here);
    if (clean.href === here.href) return;
    cleaned = { tagged: here.href, clean: clean.href };
    // A null state lets Next.js's router follow the new address (its documented way)
    window.history.replaceState(null, '', clean.href);
  }, []);
  return null;
}
