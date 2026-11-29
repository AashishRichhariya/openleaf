import type { Instrumentation } from 'next';

/*
 * Next.js loads this file from the repo root (or src/), and nowhere else.
 */

export function register(): void {
  // Nothing to set up: server/log.ts reads its settings when it first sends
}

/** Any error the server doesn't handle: logged as request.error, and sent before returning */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { describeError, flushLogs, log } = await import('./server/log');
  const { name, message, stack } = describeError(error);
  log.error('request.error', {
    // Without the query string
    path: request.path.split('?')[0],
    method: request.method,
    route_type: context.routeType,
    name,
    message,
    stack,
    digest: (error as { digest?: string })?.digest,
  });
  await flushLogs();
};
