import 'server-only';

import {
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

import { Document } from '@/types';

import { docClient, DOCUMENTS_TABLE_NAME } from './aws-config';
import { generateRandomSlug } from './document-utils';
import { describeError, log, Units } from './log';
import { ContentWrite, isStoredContentEmpty } from './stored-content';

/** The document was changed, created or locked since it was read */
export class StaleDocumentError extends Error {
  name = 'StaleDocumentError';
}

/**
 * Content too large or nested too deep for DynamoDB: its limit of 400 KB per item, or nesting too
 * deep to marshal. Not a failure: the save is answered as too large
 */
export function isOverItemLimit(error: unknown): boolean {
  const { name, message } = describeError(error);
  return (name === 'ValidationException' && /size|nest/i.test(message)) || error instanceof RangeError;
}

/** Logs a DynamoDB error. A failed condition is not one: the document changed, and is read again */
function logError(error: unknown, op: string, slug: string): void {
  if (isOverItemLimit(error)) return;
  const { name, message } = describeError(error);
  log.error('dynamo.error', { op, name, message, slug });
}

function rethrow(error: unknown, op: string, slug: string): never {
  if ((error as Error).name === 'ConditionalCheckFailedException') throw new StaleDocumentError();
  logError(error, op, slug);
  throw error;
}

/** Adds the units a call consumed, as ReturnConsumedCapacity: 'TOTAL' reports them */
function count(
  units: Units | undefined,
  kind: keyof Units,
  consumed: { CapacityUnits?: number } | undefined,
): void {
  if (units && typeof consumed?.CapacityUnits === 'number') units[kind] += consumed.CapacityUnits;
}

/**
 * Create a document. Never overwrites one. Its content is written as given, so it comes from
 * writeContent
 */
export async function createDocument(
  document: Omit<Document, 'content' | 'content_gz'> & ContentWrite,
  units?: Units,
): Promise<void> {
  try {
    const { ConsumedCapacity } = await docClient.send(new PutCommand({
      TableName: DOCUMENTS_TABLE_NAME,
      Item: document,
      ConditionExpression: 'attribute_not_exists(slug)',
      ReturnConsumedCapacity: 'TOTAL',
    }));
    count(units, 'wcu', ConsumedCapacity);
  } catch (error) {
    rethrow(error, 'put', document.slug);
  }
}

/**
 * Update a document's content, if it is unlocked and still as it was read. The content is
 * written in one format and the other one removed
 */
export async function updateDocumentContent(
  previous: Document,
  updates: Required<Pick<Document, 'updated_at' | 'save_log'>> & { content: ContentWrite },
  units?: Units,
): Promise<void> {
  const unchanged = previous.updated_at
    ? '#updatedAt = :previous'
    : '(attribute_not_exists(#updatedAt) OR attribute_type(#updatedAt, :nullType))';
  const compressed = 'content_gz' in updates.content;

  try {
    const { ConsumedCapacity } = await docClient.send(new UpdateCommand({
      TableName: DOCUMENTS_TABLE_NAME,
      Key: { slug: previous.slug, version: previous.version },
      UpdateExpression: compressed
        ? 'SET #gz = :content, #updatedAt = :updatedAt, #log = :log REMOVE #content'
        : 'SET #content = :content, #updatedAt = :updatedAt, #log = :log REMOVE #gz',
      ConditionExpression:
        `attribute_exists(slug) AND ${unchanged} AND `
        + '(attribute_not_exists(#readOnly) OR #readOnly <> :locked)',
      ExpressionAttributeNames: {
        '#content': 'content',
        '#gz': 'content_gz',
        '#updatedAt': 'updated_at',
        '#log': 'save_log',
        '#readOnly': 'read_only',
      },
      ExpressionAttributeValues: {
        ':content': 'content_gz' in updates.content ? updates.content.content_gz : null,
        ':updatedAt': updates.updated_at,
        ':log': updates.save_log,
        ':locked': true,
        ...(previous.updated_at ? { ':previous': previous.updated_at } : { ':nullType': 'NULL' }),
      },
      ReturnConsumedCapacity: 'TOTAL',
    }));
    count(units, 'wcu', ConsumedCapacity);
  } catch (error) {
    rethrow(error, 'update', previous.slug);
  }
}

/**
 * Get a document by slug
 */
export async function getDocumentBySlug(
  slug: string,
  { consistent = true, units }: { consistent?: boolean; units?: Units } = {},
): Promise<Document | null> {
  const params = {
    TableName: DOCUMENTS_TABLE_NAME,
    Key: {
      slug,
      version: 1, // Default version
    },
    // A reload right after a save must see that save
    ConsistentRead: consistent,
    ReturnConsumedCapacity: 'TOTAL' as const,
  };

  try {
    const { Item, ConsumedCapacity } = await docClient.send(new GetCommand(params));
    count(units, 'rcu', ConsumedCapacity);
    return Item as Document || null;
  } catch (error) {
    logError(error, 'get', slug);
    throw error;
  }
}

/**
 * Check if a slug document is empty or doesn't exist
 *
 * @param slug The slug to check
 * @returns true if document doesn't exist or is empty, false otherwise
 */
async function isSlugDocumentEmpty(slug: string, units?: Units): Promise<boolean> {
  try {
    // Picking a random name for a new document needs no consistent read, which costs double
    const document = await getDocumentBySlug(slug, { consistent: false, units });

    // Return true if document is null or content is empty. Content that can't be read isn't
    return !document || isStoredContentEmpty(document);
  } catch {
    // Logged as dynamo.error where it was read
    return true; // Consider non-existent or error as empty
  }
}

export interface FoundSlug {
  slug: string;
  /** Slugs checked */
  attempts: number;
  /** No free slug was found, so the last one checked is used anyway */
  fallback: boolean;
}

/**
 * Find an available (unused) slug
 */
export async function findAvailableSlug(
  maxAttempts: number = 20,
  units?: Units,
): Promise<FoundSlug> {
  let attempts = 0;
  let lastSlug = '';

  while (attempts < maxAttempts) {
    const slug = generateRandomSlug();
    lastSlug = slug;

    const isEmpty = await isSlugDocumentEmpty(slug, units);
    attempts++;
    if (isEmpty) {
      return { slug, attempts, fallback: false };
    }
  }

  return { slug: lastSlug, attempts, fallback: true };
}
