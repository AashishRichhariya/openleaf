/*
 * The local tools: pnpm info:edit and pnpm info:save (scripts/info-content.mjs), which edit /info, and
 * the environment pnpm dev:local gives the dev server (scripts/local-db.mjs).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { getRow, getStoredItem, newSlug, putRow } from '../support/db';
import { doc, p } from '../support/doc';
import { ENV } from '../support/env';
import { expect, test } from '../support/test';
import { plainText } from '../support/tree';

const CONTENT_FILE = path.join(ENV.appDir, 'content', 'info.json');

/** Runs the script as pnpm info:edit / info:save do, against the suite's table unless told otherwise */
function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync('node', ['scripts/info-content.mjs', ...args], {
    cwd: ENV.appDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      AWS_ENDPOINT_URL_DYNAMODB: ENV.dbURL,
      DOCUMENTS_TABLE: ENV.table,
      ...env,
    },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function tempFile(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'info-content-')), 'info.json');
}

test('tools: info:edit then info:save gives content/info.json back unchanged', async () => {
  const slug = newSlug();
  const out = tempFile();
  // As in a checkout: the file the draft came from is the one it is saved over
  fs.copyFileSync(CONTENT_FILE, out);
  const edit = run(['edit', '--slug', slug]);
  expect(edit.code, edit.err).toBe(0);
  expect(edit.out).toContain(`http://localhost:3000/${slug}`);

  // Stored as 0.5.0 stores documents, and editable
  const item = await getStoredItem(slug);
  expect(item?.content_gz).toBeInstanceOf(Buffer);
  expect(item?.content).toBeUndefined();
  expect(item?.read_only).toBe(false);

  const save = run(['save', '--slug', slug, '--out', out]);
  expect(save.code, save.err).toBe(0);
  const content = JSON.parse(fs.readFileSync(CONTENT_FILE, 'utf8'));
  expect(save.out).toContain(`${content.root.children.length} blocks`);
  expect(save.out).toContain('Text changes: none.');
  expect(fs.readFileSync(out, 'utf8')).toBe(fs.readFileSync(CONTENT_FILE, 'utf8'));
});

test('tools: info:save writes stable JSON and lists the text that changed', async () => {
  const slug = newSlug();
  const out = tempFile();
  fs.writeFileSync(out, `${JSON.stringify(doc(p('kept'), p('old line')), null, 2)}\n`);
  const edited = doc(p('kept'), p('new line'));
  await putRow({ slug, content: edited }, { compressed: true });
  const save = run(['save', '--slug', slug, '--out', out]);
  expect(save.code, save.err).toBe(0);
  expect(save.out).toContain('2 blocks');
  expect(save.out).toContain('- old line\n+ new line');
  expect(fs.readFileSync(out, 'utf8')).toBe(`${JSON.stringify(edited, null, 2)}\n`);
});

const NOT_LOCAL: [string, Record<string, string>][] = [
  ['a DynamoDB endpoint on AWS', { AWS_ENDPOINT_URL_DYNAMODB: 'https://dynamodb.ap-south-1.amazonaws.com' }],
  ['localhost', { AWS_ENDPOINT_URL_DYNAMODB: 'http://localhost:8000' }],
  ['another host', { AWS_ENDPOINT_URL_DYNAMODB: 'http://10.0.0.5:8000' }],
  ['https on loopback', { AWS_ENDPOINT_URL_DYNAMODB: 'https://127.0.0.1:8000' }],
  ['a URL that only starts like loopback', { AWS_ENDPOINT_URL_DYNAMODB: 'http://127.0.0.1:8000@example.com' }],
  ['the production table', { DOCUMENTS_TABLE: 'documents' }],
  ['a table not named openleaf-local*', { DOCUMENTS_TABLE: 'openleaf-dev' }],
];

for (const [name, env] of NOT_LOCAL) {
  test(`tools: info:edit and info:save refuse ${name}, and write nothing`, async () => {
    const slug = newSlug();
    const out = tempFile();
    await putRow({ slug, content: doc(p('a draft')) }, { compressed: true });

    const edit = run(['edit', '--slug', slug, '--force'], env);
    expect(edit.code).not.toBe(0);
    expect(edit.err).toContain('refusing');
    expect(plainText((await getRow(slug))?.content)).toBe('a draft');

    const save = run(['save', '--slug', slug, '--out', out], env);
    expect(save.code).not.toBe(0);
    expect(save.err).toContain('refusing');
    expect(fs.existsSync(out)).toBe(false);
  });
}

test('tools: info:edit refuses to overwrite a changed draft without --force', async () => {
  const slug = newSlug();
  expect(run(['edit', '--slug', slug]).code).toBe(0);
  // Unchanged, it is written again
  expect(run(['edit', '--slug', slug]).code).toBe(0);

  await putRow({ slug, content: doc(p('unsaved work')) }, { compressed: true });
  const refused = run(['edit', '--slug', slug]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain('pnpm info:save');
  expect(plainText((await getRow(slug))?.content)).toBe('unsaved work');

  const forced = run(['edit', '--slug', slug, '--force']);
  expect(forced.code, forced.err).toBe(0);
  const content = JSON.parse(fs.readFileSync(CONTENT_FILE, 'utf8'));
  expect((await getRow(slug))?.content).toEqual(content);
});

test('tools: info:save refuses a missing draft and writes nothing', async () => {
  const out = tempFile();
  const save = run(['save', '--slug', newSlug(), '--out', out]);
  expect(save.code).toBe(1);
  expect(save.err).toContain('missing');
  expect(fs.existsSync(out)).toBe(false);
});

// What a production .env.local could hold, set before dev:local builds next dev's environment
const PRODUCTION_LIKE = {
  DOCUMENTS_TABLE: 'documents',
  AWS_ENDPOINT_URL_DYNAMODB: 'https://dynamodb.ap-south-1.amazonaws.com',
  AWS_ENDPOINT_URL: 'https://dynamodb.ap-south-1.amazonaws.com',
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'AKIAFAKEFAKEFAKEFAKE',
  AWS_SECRET_ACCESS_KEY: 'fake-secret',
  AWS_SESSION_TOKEN: 'fake-token',
  AWS_PROFILE: 'openleaf',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otlp.example.com',
  OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Basic%20ZmFrZTpmYWtl',
  NEXT_PUBLIC_UMAMI_WEBSITE_ID: 'fake-website',
  NEXT_PUBLIC_UMAMI_SCRIPT_URL: 'https://umami.example.com/script.js',
  NEXT_PUBLIC_UMAMI_HOST_URL: 'https://umami.example.com',
};

test('tools: dev:local gives next dev only local settings, whatever the environment holds', async () => {
  const result = spawnSync('node', ['--input-type=module', '-e',
    'import { devLocalEnv } from "./scripts/local-db.mjs";'
    + 'console.log(JSON.stringify(devLocalEnv(JSON.parse(process.argv[1]))));',
    JSON.stringify({ ...PRODUCTION_LIKE, KEPT: 'yes' })], { cwd: ENV.appDir, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const env = JSON.parse(result.stdout);
  expect(env).toEqual({
    KEPT: 'yes',
    DOCUMENTS_TABLE: 'openleaf-local-dev',
    AWS_ENDPOINT_URL_DYNAMODB: 'http://127.0.0.1:8000',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:8000',
    AWS_REGION: 'ap-south-1',
    AWS_ACCESS_KEY_ID: 'local',
    AWS_SECRET_ACCESS_KEY: 'local',
    AWS_SESSION_TOKEN: '',
    AWS_PROFILE: '',
    OTEL_EXPORTER_OTLP_ENDPOINT: '',
    OTEL_EXPORTER_OTLP_HEADERS: '',
    NEXT_PUBLIC_UMAMI_WEBSITE_ID: '',
    NEXT_PUBLIC_UMAMI_SCRIPT_URL: '',
    NEXT_PUBLIC_UMAMI_HOST_URL: '',
  });
  // Every setting the app reads from the environment is pinned (app/, server/ read no others)
  for (const [name, value] of Object.entries(PRODUCTION_LIKE)) {
    expect(env[name], name).not.toBe(value);
  }
});

/** devLocalEnv(env, umami) as JSON, or the error it throws */
function devLocalEnvWith(env: Record<string, string>, umami: unknown) {
  const result = spawnSync('node', ['--input-type=module', '-e',
    'import { devLocalEnv } from "./scripts/local-db.mjs";'
    + 'try { console.log(JSON.stringify(devLocalEnv(JSON.parse(process.argv[1]), JSON.parse(process.argv[2])))); }'
    + 'catch (error) { console.log(JSON.stringify({ error: `${error.name}: ${error.message}` })); }',
    JSON.stringify(env), JSON.stringify(umami)], { cwd: ENV.appDir, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}

const LOCAL_UMAMI = {
  websiteId: '0b6f3f1e-1c3a-4c2e-9d3e-5d1f2a3b4c5d',
  scriptUrl: 'http://127.0.0.1:3101/script.js',
  hostUrl: 'http://127.0.0.1:3100',
};

test('tools: dev:local turns analytics on only for a local Umami that pnpm umami:local names', () => {
  const env = devLocalEnvWith(PRODUCTION_LIKE, LOCAL_UMAMI);
  expect(env.NEXT_PUBLIC_UMAMI_WEBSITE_ID).toBe(LOCAL_UMAMI.websiteId);
  expect(env.NEXT_PUBLIC_UMAMI_SCRIPT_URL).toBe(LOCAL_UMAMI.scriptUrl);
  expect(env.NEXT_PUBLIC_UMAMI_HOST_URL).toBe(LOCAL_UMAMI.hostUrl);
  // The rest stays local
  expect(env.DOCUMENTS_TABLE).toBe('openleaf-local-dev');
  expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBe('');
});

for (const [field, value] of [
  ['scriptUrl', 'https://cloud.umami.is/script.js'],
  ['hostUrl', 'https://gateway.umami.is'],
  ['hostUrl', 'https://cloud.umami.is'],
  ['scriptUrl', 'https://umami.example.com/script.js'],
  ['hostUrl', 'http://10.0.0.5:3100'],
  ['hostUrl', 'http://127.0.0.1.example.com:3100'],
  ['hostUrl', 'http://127.0.0.1'],
  ['hostUrl', ''],
] as const) {
  test(`tools: dev:local refuses a Umami ${field} that is not loopback: ${value || '(empty)'}`, () => {
    const env = devLocalEnvWith(PRODUCTION_LIKE, { ...LOCAL_UMAMI, [field]: value });
    expect(env.error).toMatch(/^LocalOnlyError: refusing Umami/);
  });
}

test('tools: dev:local stops before starting anything when its Umami setting is not loopback', () => {
  const result = spawnSync('node', ['scripts/dev-local.mjs'], {
    cwd: ENV.appDir,
    encoding: 'utf8',
    timeout: 20_000,
    env: {
      ...process.env,
      OPENLEAF_LOCAL_UMAMI: JSON.stringify({ ...LOCAL_UMAMI, hostUrl: 'https://gateway.umami.is' }),
    },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('dev:local: refusing Umami host URL "https://gateway.umami.is"');
  expect(result.stdout).not.toContain('DynamoDB Local');
});
