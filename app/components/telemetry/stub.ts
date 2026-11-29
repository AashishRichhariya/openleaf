/*
 * The inline script app/layout.tsx puts first in <head>. From the first byte of the page, it keeps
 * errors and unhandled rejections in window.__olLog (at most 20), until the sender loads after the
 * page (sender.ts) and takes the queue over. Written by hand, small, and in the oldest JavaScript
 * any browser runs: it runs before anything else, and must never throw.
 */
export const MAX_QUEUED = 20;

export const TELEMETRY_STUB = `(function(w){w.__olLog=w.__olLog||[];function a(e){var q=w.__olLog;\
if(q.length<${MAX_QUEUED})q.push(e)}w.addEventListener('error',function(e){var r=e.error;\
a({event:'client.error',message:String(e.message),stack:r&&r.stack,source:e.filename,line:e.lineno,\
col:e.colno})});w.addEventListener('unhandledrejection',function(e){var r=e.reason;\
a({event:'client.rejection',message:String(r&&r.message||r),stack:r&&r.stack})})})(window)`;
