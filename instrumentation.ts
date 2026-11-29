import type { Instrumentation } from 'next';

/*
 * Next.js loads this file from the repo root (or src/), and nowhere else.
 */

export function register(): void {
  // Nothing to set up: server/log.ts reads its settings when it first sends
}

/**
 * Any error the server doesn't handle: logged as request.error. Next awaits this before it sends
 * the error response, so the record is not awaited here: the request's after(flushLogs) sends it
 * (routes and pages register one), and this send starts it at once in case none does
 */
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
  void flushLogs();
};
