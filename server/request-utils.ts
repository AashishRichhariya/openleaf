import 'server-only';

import { fitsSlugLimit } from '@/app/utils/slugs';

// Enough for the whole of the largest document that can be stored compressed. Vercel accepts
// 4.5 MB
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * The body as text, or null if it is larger than a save can be (or than `limit`). Stops reading
 * at the limit.
 */
export async function readBody(
  request: Request,
  limit: number = MAX_BODY_BYTES,
): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Whether a request comes from another site, as server actions check
 */
export function isCrossSite(request: Request): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return true;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  // Behind several proxies this is a list, the first of which is what the browser asked for
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host'))
    ?.split(',')[0].trim();
  return !URL.canParse(origin) || new URL(origin).host !== host;
}

/**
 * Whether a value can be used as a document's slug
 */
export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && fitsSlugLimit(value);
}
