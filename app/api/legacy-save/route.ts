import { after } from 'next/server';

import { isDocumentContent, isWithinLimits } from '@/app/utils/storedDocument';
import { agentFields } from '@/server/agent';
import { decodeActionArgs } from '@/server/decode-action-args';
import { flushLogs, log } from '@/server/log';
import { isCrossSite, isValidSlug, readBody } from '@/server/request-utils';
import { saveFromOldTab } from '@/server/save-document';

/**
 * Keeps tabs that were opened on 0.3.0 saving. TEMPORARY: remove it once no such tab is left.
 *
 * Those tabs still run 0.3.0's code, which saves through a server action whose id changes with
 * every build, so next.config.ts sends their requests here. Without this, their saves would fail
 * without telling the user, and what they type after the deploy would be lost. The arguments are
 * (slug, content, readOnly, isNewDocument). readOnly is ignored, a locked document is never
 * changed, and a 204 makes the old client treat the save as done.
 *
 * TODO(remove after deploying 0.4.0): once the logs show no request to /api/legacy-save for a week
 * or so (a few weeks after the deploy is plenty), delete (each request is logged as a
 * `legacy-save` warning since 0.6.0):
 *   - this folder, app/api/legacy-save/
 *   - server/decode-action-args.ts
 *   - saveFromOldTab in server/save-document.ts
 *   - the beforeFiles rewrite in next.config.ts
 *   - isOverMapLimit and its helpers in server/stored-content.ts (0.3.0 tabs keep the old limits)
 * Keep the tests that send old-tab requests (legacySave in tests/e2e/support/requests.ts): they
 * prove such requests can't change documents, which must stay true once they are simply refused.
 */
export async function POST(request: Request): Promise<Response> {
  let result = 'error';
  let slug: string | undefined;
  try {
    if (!request.headers.get('next-action') || isCrossSite(request)) {
      result = 'forbidden';
      return new Response(null, { status: 403 });
    }

    const body = await readBody(request);
    if (body === null) {
      result = 'too-large';
      return new Response(null, { status: 413 });
    }

    const [sentSlug, content, , isNewDocument] = decodeActionArgs(body) ?? [];
    if (isValidSlug(sentSlug)) slug = sentSlug.toLowerCase();
    if (!isValidSlug(sentSlug) || !isDocumentContent(content)) {
      result = 'invalid';
      return new Response(null, { status: 400 });
    }
    if (!isWithinLimits(content)) {
      result = 'too-large';
      return new Response(null, { status: 413 });
    }

    const saved = await saveFromOldTab(sentSlug, content, isNewDocument !== false);
    result = saved.status;
    // A locked document ignored saves silently
    const accepted = saved.status === 'saved' || saved.status === 'read-only';
    return new Response(null, { status: accepted ? 204 : 413 });
  } finally {
    log.warn('legacy-save', { slug, result, ...agentFields(request.headers.get('user-agent')) });
    after(flushLogs);
  }
}
