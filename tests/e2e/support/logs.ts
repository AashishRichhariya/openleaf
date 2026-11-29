import { expect } from '@playwright/test';

import { ENV } from './env';

/*
 * What the app sent to the local log receiver (docker/otlp-receiver.mjs), as OTLP/HTTP JSON, and
 * the records in it. Tests share the receiver, so they pick their own records out, by slug.
 */

export interface Received {
  at: number;
  path: string;
  headers: Record<string, string>;
  body: string;
}

type Value = string | number | boolean;

export interface LogRecord {
  event: string;
  /** INFO, WARN or ERROR */
  level: string;
  severityNumber: number;
  timeUnixNano: string;
  body: string;
  attributes: Record<string, Value>;
  resource: Record<string, Value>;
  /** The request that carried it */
  request: Received;
}

// What this worker already fetched of each receiver: only newer requests are asked for
const fetched = new Map<string, Received[]>();

/** Every request the receiver kept, in order */
export async function received(url = ENV.otlpURL): Promise<Received[]> {
  const known = fetched.get(url) ?? [];
  const response = await fetch(`${url}/requests?from=${known.length}`);
  if (!response.ok) throw new Error(`log receiver: HTTP ${response.status}`);
  const all = [...known, ...(await response.json() as Received[])];
  fetched.set(url, all);
  return all;
}

/** Forgets everything the receiver kept. Only for tests that run alone: others share it */
export async function clearReceived(url = ENV.otlpURL): Promise<void> {
  await fetch(`${url}/requests`, { method: 'DELETE' });
  fetched.delete(url);
}

function valueOf(value: Record<string, unknown>): Value {
  if ('stringValue' in value) return value.stringValue as string;
  if ('intValue' in value) return Number(value.intValue);
  if ('doubleValue' in value) return value.doubleValue as number;
  if ('boolValue' in value) return value.boolValue as boolean;
  throw new Error(`unexpected OTLP value ${JSON.stringify(value)}`);
}

function attributes(list: Array<{ key: string; value: Record<string, unknown> }> = []) {
  return Object.fromEntries(list.map(({ key, value }) => [key, valueOf(value)]));
}

// Each request is decoded once
const decoded = new WeakMap<Received, LogRecord[]>();

/** The records in requests, in the order they were sent */
export function decode(requests: Received[]): LogRecord[] {
  return requests.flatMap((request) => {
    let found = decoded.get(request);
    if (!found) {
      found = decodeOne(request);
      decoded.set(request, found);
    }
    return found;
  });
}

function decodeOne(request: Received): LogRecord[] {
  const records: LogRecord[] = [];
  const { resourceLogs } = JSON.parse(request.body);
  for (const { resource, scopeLogs } of resourceLogs) {
    for (const { logRecords } of scopeLogs) {
      for (const record of logRecords) {
        const fields = attributes(record.attributes);
        records.push({
          event: String(fields.event),
          level: record.severityText,
          severityNumber: record.severityNumber,
          timeUnixNano: record.timeUnixNano,
          body: record.body?.stringValue,
          attributes: fields,
          resource: attributes(resource?.attributes),
          request,
        });
      }
    }
  }
  return records;
}

export interface Filter {
  slug?: string;
  event?: string | RegExp;
}

function matches(record: LogRecord, { slug, event }: Filter): boolean {
  if (slug !== undefined && record.attributes.slug !== slug.toLowerCase()) return false;
  if (typeof event === 'string' && record.event !== event) return false;
  if (event instanceof RegExp && !event.test(record.event)) return false;
  return true;
}

/** The records received so far that match */
export async function records(filter: Filter = {}, url = ENV.otlpURL): Promise<LogRecord[]> {
  return decode(await received(url)).filter((record) => matches(record, filter));
}

/** Waits until at least `count` records match, and returns them all */
export async function waitForRecords(
  filter: Filter,
  { count = 1, timeout = 15_000, url = ENV.otlpURL }:
    { count?: number; timeout?: number; url?: string } = {},
): Promise<LogRecord[]> {
  let found: LogRecord[] = [];
  await expect.poll(async () => {
    found = await records(filter, url);
    return found.length;
  }, { timeout, message: `log records matching ${JSON.stringify(filter, regexAsString)}` })
    .toBeGreaterThanOrEqual(count);
  return found;
}

function regexAsString(_key: string, value: unknown) {
  return value instanceof RegExp ? String(value) : value;
}

/** A record's fields, with what changes from run to run (times, sizes, slugs) as its type */
export function shape(record: LogRecord, keep: string[] = []): string {
  const fields = Object.entries(record.attributes)
    .filter(([key]) => key !== 'event')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${keep.includes(key) ? JSON.stringify(value) : `<${typeof value}>`}`);
  return `${record.event} ${record.level} ${fields.join(' ')}`;
}
