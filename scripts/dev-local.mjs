// pnpm dev:local: the dev server against DynamoDB Local, whatever .env.local holds.
//
// 1. Uses DynamoDB Local on 127.0.0.1:8000, starting the openleaf-dev-db container if nothing
//    answers there (or reusing it if it exists but is stopped).
// 2. Creates the openleaf-local-dev table if it's missing.
// 3. Runs `next dev` with local settings set in its environment. Next.js never overrides a
//    variable that is already set (even to ''), so .env.local can't point it anywhere else, and
//    logs and analytics go nowhere. Only `pnpm umami:local` (scripts/umami-local.mjs) turns analytics
//    on, to a local Umami, by setting OPENLEAF_LOCAL_UMAMI; any URL in it that isn't loopback is refused.
//
// Arguments are passed to `next dev` (e.g. pnpm dev:local -p 3001).
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

import {
  DEV_LOCAL, devLocalEnv, ensureTable, LocalOnlyError, localClient, localSettings, ROOT, sdk,
} from './local-db.mjs';

const CONTAINER = 'openleaf-dev-db';
const IMAGE = 'amazon/dynamodb-local:3.3.0';

function fail(message) {
  console.error(`dev:local: ${message}`);
  process.exit(1);
}

let settings;
let env;
try {
  settings = localSettings(DEV_LOCAL);
  // Checked before anything starts
  const umami = process.env.OPENLEAF_LOCAL_UMAMI ? JSON.parse(process.env.OPENLEAF_LOCAL_UMAMI) : null;
  env = devLocalEnv(process.env, umami);
  delete env.OPENLEAF_LOCAL_UMAMI;
} catch (error) {
  if (error instanceof LocalOnlyError || error instanceof SyntaxError) fail(error.message);
  throw error;
}
const { endpoint, table } = settings;
const client = localClient(settings);

async function answers() {
  const { ListTablesCommand } = sdk();
  try {
    await client.send(new ListTablesCommand({ Limit: 1 }));
    return true;
  } catch (error) {
    // Something else answers on the port: never start a container over it
    if (!/ECONNREFUSED|ECONNRESET|socket hang up|EPIPE/i.test(`${error.code} ${error.message}`)) {
      fail(`${endpoint} answers, but not as DynamoDB Local: ${error.message}`);
    }
    return false;
  }
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.error) fail(`docker isn't available: ${result.error.message}`);
  return result;
}

async function startDatabase() {
  const exists = docker(['container', 'inspect', CONTAINER]).status === 0;
  const result = exists
    ? docker(['start', CONTAINER])
    : docker(['run', '-d', '--name', CONTAINER, '-p', '127.0.0.1:8000:8000', IMAGE]);
  if (result.status !== 0) fail(`could not start ${CONTAINER}: ${result.stderr.trim()}`);
  console.log(`dev:local: ${exists ? 'started' : 'created'} the ${CONTAINER} container`);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await answers()) return;
    await new Promise((done) => setTimeout(done, 500));
  }
  fail(`${CONTAINER} did not answer on ${endpoint}`);
}

if (!(await answers())) await startDatabase();
if (await ensureTable(client, table)) console.log(`dev:local: created the table ${table}`);
console.log(`dev:local: DynamoDB Local at ${endpoint}, table ${table}`);

const next = spawn(path.join(ROOT, 'node_modules', '.bin', 'next'), ['dev', ...process.argv.slice(2)], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => next.kill(signal));
next.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
