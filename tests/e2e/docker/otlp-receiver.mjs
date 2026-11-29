// A stand-in for an OpenTelemetry backend, on loopback only: it keeps every request the app sends
// to <endpoint>/v1/logs, so that tests can read them (tests/e2e/support/logs.ts). Nothing is
// forwarded anywhere.
//
//   node otlp-receiver.mjs [port]       default 4318, OTLP/HTTP's own port
//
//   POST <prefix>/v1/logs   kept as it arrived (path, headers, body), answered 200 {}. Under the
//                           prefix /slow, answered after 5 s, as a backend that hangs: the app gives
//                           up after 2 s, but what it sent is kept
//   GET /requests[?from=N]  everything kept, in order: [{ at, path, headers, body }], from the N-th on
//   DELETE /requests        forgets everything
import http from 'node:http';

const port = Number(process.argv[2] ?? 4318);
const MAX_BODY = 8 * 1024 * 1024;
const SLOW_MS = 5000;
const kept = [];

const server = http.createServer((request, response) => {
  const { method } = request;
  const url = new URL(request.url, 'http://127.0.0.1');
  const path = url.pathname;
  if (method === 'GET' && path === '/requests') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(kept.slice(Number(url.searchParams.get('from')) || 0)));
    return;
  }
  if (method === 'DELETE' && path === '/requests') {
    kept.length = 0;
    response.writeHead(204).end();
    return;
  }
  if (method !== 'POST' || !path.endsWith('/v1/logs')) {
    response.writeHead(404).end();
    return;
  }
  const chunks = [];
  let size = 0;
  request.on('data', (chunk) => {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  });
  request.on('end', () => {
    kept.push({
      at: Date.now(),
      path,
      headers: request.headers,
      body: Buffer.concat(chunks).toString('utf8'),
    });
    const answer = () => {
      if (response.destroyed) return;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
    };
    if (path.startsWith('/slow/')) setTimeout(answer, SLOW_MS);
    else answer();
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`otlp receiver on 127.0.0.1:${port}`);
});
