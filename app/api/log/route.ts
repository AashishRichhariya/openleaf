import { after } from 'next/server';

import {
  browserOf,
  countryOf,
  MAX_CLIENT_BODY_BYTES,
  parseClientEvents,
} from '@/server/client-events';
import { flushLogs, log } from '@/server/log';
import { isCrossSite, readBody } from '@/server/request-utils';

/**
 * Logs what a page sends from the browser (app/components/telemetry): errors, and saves that
 * failed, were stuck or recovered. Each event is checked and logged through server/log.ts, with
 * the country and the browser (family and major version) added. Never touches the database.
 */
export async function POST(request: Request): Promise<Response> {
  if (isCrossSite(request)) return new Response(null, { status: 403 });
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return new Response(null, { status: 415 });
  }
  const body = await readBody(request, MAX_CLIENT_BODY_BYTES);
  if (body === null) return new Response(null, { status: 413 });
  const events = parseClientEvents(body);
  if (!events) return new Response(null, { status: 400 });

  const country = countryOf(request.headers.get('x-vercel-ip-country'));
  const ua = browserOf(request.headers.get('user-agent'));
  for (const { event, level, fields } of events) log[level](event, { ...fields, country, ua });
  after(flushLogs);
  return new Response(null, { status: 204 });
}
