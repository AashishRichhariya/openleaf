// The /info page's content, content/info.json, edited in the local editor.
//
//   pnpm info:edit [--force]   writes content/info.json into the local table as the document
//                              info-draft, to edit at http://localhost:3000/info-draft
//   pnpm info:save [--out f]   writes info-draft back to content/info.json (or f)
//
// Both use pnpm dev:local's database (http://127.0.0.1:8000, table openleaf-local-dev), or
// AWS_ENDPOINT_URL_DYNAMODB and DOCUMENTS_TABLE if set, and refuse anything but
// http://127.0.0.1:<port> and an openleaf-local* table. --slug picks another draft (the tests use it).
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import { LocalOnlyError, localClient, ROOT, sdk, settingsFromEnv } from './local-db.mjs';

const CONTENT_FILE = path.join(ROOT, 'content', 'info.json');
const DRAFT = 'info-draft';

class UsageError extends Error {}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { command, force: false, out: CONTENT_FILE, slug: DRAFT };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--force' && command === 'edit') options.force = true;
    else if (arg === '--out' && command === 'save' && rest[index + 1]) options.out = path.resolve(rest[++index]);
    else if (arg === '--slug' && rest[index + 1]) options.slug = rest[++index];
    else throw new UsageError(`unknown argument ${arg}`);
  }
  if (!['edit', 'save'].includes(command)) throw new UsageError('usage: info-content.mjs edit [--force] | save [--out <file>]');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(options.slug)) throw new UsageError(`invalid slug ${options.slug}`);
  return options;
}

const isContent = (value) => !!value && typeof value === 'object'
  && !!value.root && Array.isArray(value.root.children);

/** The same string for equal content, whatever the key order */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function textOf(node) {
  if (node.type === 'linebreak') return '\n';
  if (node.type === 'tab') return '\t';
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'equation') return node.equation ?? '';
  const separator = ['list', 'table', 'tablerow'].includes(node.type) ? ' | ' : '';
  return (node.children ?? []).map(textOf).join(separator);
}

/** One line per block: what the text diff compares */
const blockLines = (content) => (content?.root.children ?? []).map((block) => textOf(block).replace(/\s+/g, ' ').trim());

/** The lines removed (-) and added (+), from a longest common subsequence */
function textDiff(before, after, limit = 40) {
  const n = before.length;
  const m = after.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const lines = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) { i += 1; j += 1; }
    else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) lines.push(`- ${before[i++]}`);
    else lines.push(`+ ${after[j++]}`);
  }
  const shown = lines.slice(0, limit).map((line) => (line.length > 100 ? `${line.slice(0, 99)}…` : line));
  if (lines.length > limit) shown.push(`… and ${lines.length - limit} more`);
  return shown;
}

function readFileContent(file) {
  const content = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isContent(content)) throw new Error(`${file} is not a document`);
  return content;
}

/** The row's content, whichever way it is stored: content_gz since 0.5.0, a map before */
function rowContent(item) {
  if (!item) return null;
  if (item.content_gz) return JSON.parse(gunzipSync(Buffer.from(item.content_gz)).toString('utf8'));
  return item.content ?? null;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  // Refused before anything is read or written
  const settings = settingsFromEnv();
  const { DynamoDBDocumentClient, GetCommand, PutCommand } = sdk();
  const db = DynamoDBDocumentClient.from(localClient(settings));
  const key = { slug: options.slug, version: 1 };
  const draftUrl = `http://localhost:3000/${options.slug}`;
  const { Item: item } = await db.send(new GetCommand({ TableName: settings.table, Key: key, ConsistentRead: true }));

  if (options.command === 'edit') {
    const content = readFileContent(CONTENT_FILE);
    const existing = rowContent(item);
    if (existing && canonical(existing) !== canonical(content) && !options.force) {
      console.error(`info:edit: ${options.slug} holds edits that aren't in content/info.json. Run pnpm info:save`
        + ' to keep them, or pnpm info:edit --force to discard them.');
      return 1;
    }
    const now = new Date().toISOString();
    await db.send(new PutCommand({
      TableName: settings.table,
      Item: {
        ...key,
        content_gz: gzipSync(JSON.stringify(content)),
        read_only: false,
        created_at: now,
        updated_at: now,
        save_log: [],
      },
    }));
    console.log(`info:edit: content/info.json (${content.root.children.length} blocks) is in ${settings.table} as ${options.slug}.`);
    console.log(`Edit it at ${draftUrl} (pnpm dev:local), then run pnpm info:save.`);
    return 0;
  }

  const content = rowContent(item);
  if (!isContent(content) || !content.root.children.length) {
    console.error(`info:save: ${options.slug} is ${item ? 'empty' : 'missing'} in ${settings.table}; nothing written. Run pnpm info:edit first.`);
    return 1;
  }
  const before = fs.existsSync(options.out) ? readFileContent(options.out) : null;
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(content, null, 2)}\n`);
  const relative = path.relative(process.cwd(), options.out) || options.out;
  console.log(`info:save: wrote ${options.slug} to ${relative}: ${content.root.children.length} blocks.`);
  const diff = textDiff(blockLines(before), blockLines(content));
  console.log(diff.length ? `Text changes:\n${diff.join('\n')}` : 'Text changes: none.');
  return 0;
}

main().then((code) => process.exit(code), (error) => {
  if (error instanceof LocalOnlyError || error instanceof UsageError) {
    console.error(`info-content: ${error.message}`);
    process.exit(2);
  }
  console.error(error);
  process.exit(1);
});
