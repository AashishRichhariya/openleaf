// The local database the local tools use (pnpm dev:local, pnpm info:edit, pnpm info:save), and
// the guard that keeps them on it. Nothing here reads an env file: .env.local may hold production
// settings, and these tools must never reach them.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** What pnpm dev:local runs against */
export const DEV_LOCAL = {
  endpoint: 'http://127.0.0.1:8000',
  table: 'openleaf-local-dev',
  region: 'ap-south-1',
};

const LOCAL_ENDPOINT = /^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/;

/**
 * The endpoint and table, refused unless both are local: http://127.0.0.1:<port>, and a table
 * named openleaf-local*. Throws before anything is read or written.
 */
export function localSettings({ endpoint, table }) {
  if (typeof endpoint !== 'string' || !LOCAL_ENDPOINT.test(endpoint)) {
    throw new LocalOnlyError(`refusing endpoint ${JSON.stringify(endpoint)}: only http://127.0.0.1:<port>`);
  }
  if (typeof table !== 'string' || !table.startsWith('openleaf-local')) {
    throw new LocalOnlyError(`refusing table ${JSON.stringify(table)}: only openleaf-local* tables`);
  }
  return { endpoint, table, region: DEV_LOCAL.region };
}

export class LocalOnlyError extends Error {
  name = 'LocalOnlyError';
}

/** dev:local's settings, or those the environment gives (the tests use the suite's table) */
export function settingsFromEnv(env = process.env) {
  return localSettings({
    endpoint: env.AWS_ENDPOINT_URL_DYNAMODB || DEV_LOCAL.endpoint,
    table: env.DOCUMENTS_TABLE || DEV_LOCAL.table,
  });
}

const LOOPBACK_URL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}(\/[^\s?#]*)?$/;

/**
 * The local Umami that `pnpm umami:local` runs (scripts/umami-local.mjs), as the analytics settings
 * of the dev server; refused unless every URL is loopback (http://127.0.0.1, localhost or [::1], with
 * a port). Without it, analytics are off.
 */
export function localUmamiSettings({ websiteId, scriptUrl, hostUrl }) {
  if (typeof websiteId !== 'string' || !/^[\w-]{1,100}$/.test(websiteId)) {
    throw new LocalOnlyError(`refusing Umami website id ${JSON.stringify(websiteId)}`);
  }
  for (const [name, url] of [['script', scriptUrl], ['host', hostUrl]]) {
    if (typeof url !== 'string' || !LOOPBACK_URL.test(url)) {
      throw new LocalOnlyError(`refusing Umami ${name} URL ${JSON.stringify(url)}: only http://127.0.0.1:<port>`);
    }
  }
  return {
    NEXT_PUBLIC_UMAMI_WEBSITE_ID: websiteId,
    NEXT_PUBLIC_UMAMI_SCRIPT_URL: scriptUrl,
    NEXT_PUBLIC_UMAMI_HOST_URL: hostUrl,
  };
}

/**
 * The environment pnpm dev:local gives next dev: `env` with every setting that could reach a
 * database, a log backend or analytics replaced by a local or empty value. Next.js never overrides a
 * variable that is already set, even to '', so .env.local can't change any of them. Analytics stay
 * off unless `umami` names a local Umami (pnpm umami:local passes it; localUmamiSettings checks it).
 */
export function devLocalEnv(env = process.env, umami = null) {
  const { endpoint, table, region } = localSettings(DEV_LOCAL);
  return {
    ...env,
    AWS_ENDPOINT_URL_DYNAMODB: endpoint,
    AWS_ENDPOINT_URL: endpoint,
    DOCUMENTS_TABLE: table,
    AWS_REGION: region,
    AWS_ACCESS_KEY_ID: 'local',
    AWS_SECRET_ACCESS_KEY: 'local',
    AWS_SESSION_TOKEN: '',
    AWS_PROFILE: '',
    OTEL_EXPORTER_OTLP_ENDPOINT: '',
    OTEL_EXPORTER_OTLP_HEADERS: '',
    NEXT_PUBLIC_UMAMI_WEBSITE_ID: '',
    NEXT_PUBLIC_UMAMI_SCRIPT_URL: '',
    NEXT_PUBLIC_UMAMI_HOST_URL: '',
    ...(umami ? localUmamiSettings(umami) : {}),
  };
}

const require = createRequire(path.join(ROOT, 'package.json'));

/** A DynamoDB client for local settings only, with dummy keys: never the ones in the env */
export function localClient(settings) {
  const { endpoint, region } = localSettings(settings);
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  return new DynamoDBClient({
    endpoint,
    region,
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
    maxAttempts: 1,
  });
}

export function sdk() {
  return {
    ...require('@aws-sdk/client-dynamodb'),
    ...require('@aws-sdk/lib-dynamodb'),
  };
}

/** Creates the documents table, as the app expects it, if it's missing */
export async function ensureTable(client, table) {
  const { CreateTableCommand, DescribeTableCommand } = sdk();
  try {
    await client.send(new DescribeTableCommand({ TableName: table }));
    return false;
  } catch (error) {
    if (error.name !== 'ResourceNotFoundException') throw error;
  }
  await client.send(new CreateTableCommand({
    TableName: table,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [
      { AttributeName: 'slug', AttributeType: 'S' },
      { AttributeName: 'version', AttributeType: 'N' },
    ],
    KeySchema: [
      { AttributeName: 'slug', KeyType: 'HASH' },
      { AttributeName: 'version', KeyType: 'RANGE' },
    ],
  }));
  return true;
}
