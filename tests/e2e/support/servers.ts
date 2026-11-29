import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

import { ENV, isLoopback, localOtlpEndpoint } from './env';

/*
 * More servers of the build under test, each with its own settings: logs sent nowhere, to a
 * backend that is down or slow, with other headers, or the database reached through a proxy that
 * counts calls and fails some (startDynamoProxy). They serve the same build and the same local
 * table as the main app, on free loopback ports, and are stopped by the test that started them.
 */

const APP_URL_SETTINGS = ['AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_DYNAMODB'];

export async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

export interface App {
  url: string;
  /** What the server printed */
  output(): string;
  stop(): Promise<void>;
}

/**
 * Starts the build on a free port. Settings given as '' are set empty, which, unlike leaving them
 * out, no env file can fill in.
 */
export async function startApp(settings: Record<string, string>): Promise<App> {
  // A port found free can be taken by another worker before the server binds it: then again
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await startOnce(settings);
    } catch (error) {
      if (attempt === 3 || !/EADDRINUSE|did not start/.test(String(error))) throw error;
    }
  }
}

async function startOnce(settings: Record<string, string>): Promise<App> {
  // Next reads env files, and a checkout may hold production ones: refuse, as the runner does
  const envFiles = fs.readdirSync(ENV.appDir).filter((name) => name.startsWith('.env')
    && name !== '.env.example');
  if (envFiles.length) throw new Error(`refusing to start the app next to ${envFiles.join(', ')}`);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DOCUMENTS_TABLE: ENV.table,
    AWS_ENDPOINT_URL: ENV.dbURL,
    AWS_ENDPOINT_URL_DYNAMODB: ENV.dbURL,
    ...settings,
  };
  for (const name of APP_URL_SETTINGS) {
    if (!isLoopback(env[name] ?? '')) throw new Error(`${name} must be loopback, got ${env[name]}`);
  }
  localOtlpEndpoint(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  if (!env.DOCUMENTS_TABLE?.startsWith('openleaf-local')) throw new Error('local tables only');

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const next = path.join(ENV.appDir, 'node_modules', '.bin', 'next');
  const child: ChildProcess = spawn(next, ['start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: ENV.appDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout!.on('data', (chunk) => { output += chunk; });
  child.stderr!.on('data', (chunk) => { output += chunk; });

  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((done) => child.once('exit', done));
    child.kill('SIGTERM');
    await Promise.race([exited, new Promise((done) => setTimeout(done, 5000))]);
    if (child.exitCode === null) child.kill('SIGKILL');
  };

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    const ready = await fetch(`${url}/robots.txt`).then((response) => response.ok, () => false);
    // Answered by this server, not by another one that took the port
    if (ready && child.exitCode === null && output.includes(`:${port}`)) {
      return { url, output: () => output, stop };
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  await stop();
  throw new Error(`the app did not start on ${url}:\n${output}`);
}

/** DynamoDB's answer for an error, as the SDK expects it */
function dynamoError(response: http.ServerResponse, type: string, message: string): void {
  response.writeHead(400, { 'content-type': 'application/x-amz-json-1.0' });
  response.end(JSON.stringify({ __type: `com.amazonaws.dynamodb.v20120810#${type}`, message }));
}

export interface DynamoCall {
  op: string;
  slug?: string;
  /** What the request asked DynamoDB to report of the units it used */
  returnConsumedCapacity?: string;
}

export interface DynamoProxy {
  url: string;
  /** Every call made for a slug, in order */
  calls(slug: string): DynamoCall[];
  /** Every call made */
  all(): DynamoCall[];
  close(): Promise<void>;
}

/** Slugs starting with these are answered with an error instead of reaching the database */
export const THROTTLED = 'e2e-throttle-';
/** Writes of these slugs are refused as if the document had changed, every time */
export const ALWAYS_CHANGED = 'e2e-stale-';
/** Calls for these slugs are answered after this long */
export const SLOW = 'e2e-slowdb-';
export const SLOW_MS = 1200;

/**
 * A proxy to DynamoDB Local that counts calls by slug, and answers some with DynamoDB's errors:
 * throughput exceeded for THROTTLED slugs, a failed condition on writes for ALWAYS_CHANGED ones.
 * SLOW slugs are answered late.
 */
export async function startDynamoProxy(): Promise<DynamoProxy> {
  const target = new URL(ENV.dbURL);
  const seen: DynamoCall[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      const op = String(request.headers['x-amz-target'] ?? '').split('.').pop() ?? '';
      let parsed: any = {};
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        // Not JSON: forwarded as it is
      }
      const slug = parsed?.Key?.slug?.S ?? parsed?.Item?.slug?.S;
      seen.push({ op, slug, returnConsumedCapacity: parsed?.ReturnConsumedCapacity });
      if (slug?.startsWith(THROTTLED)) {
        dynamoError(response, 'ProvisionedThroughputExceededException',
          'The level of configured provisioned throughput for the table was exceeded.');
        return;
      }
      if (slug?.startsWith(ALWAYS_CHANGED) && (op === 'PutItem' || op === 'UpdateItem')) {
        dynamoError(response, 'ConditionalCheckFailedException', 'The conditional request failed');
        return;
      }
      const forward = () => {
        const forwarded = http.request({
          host: target.hostname,
          port: target.port,
          method: request.method,
          path: request.url,
          headers: request.headers,
        }, (answer) => {
          response.writeHead(answer.statusCode ?? 500, answer.headers);
          answer.pipe(response);
        });
        forwarded.on('error', () => response.destroy());
        forwarded.end(body);
      };
      if (slug?.startsWith(SLOW)) setTimeout(forward, SLOW_MS);
      else forward();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as net.AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls: (slug) => seen.filter((call) => call.slug === slug),
    all: () => [...seen],
    close: () => new Promise((done) => {
      server.closeAllConnections();
      server.close(() => done());
    }),
  };
}
