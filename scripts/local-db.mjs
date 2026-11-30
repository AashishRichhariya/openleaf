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
