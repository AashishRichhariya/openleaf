import { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { after } from 'next/server';

import { agentFields, type AgentFields } from '@/server/agent';
import { getDocumentBySlug } from '@/server/document-service';
import { flushLogs, isColdStart, log, newUnits, since } from '@/server/log';
import { isValidSlug } from '@/server/request-utils';
import { readDocumentContent } from '@/server/save-document';

import EditorContainer from '../components/editor/EditorContainer';
import { NOT_FOUND_TITLE } from '../utils/site';
import { isNeverDocumentSlug, isServedSlug } from '../utils/slugs';

interface EditorPageProps {
  params: Promise<{ slug: string }>;
}

type MetadataProps = {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata(
  { params }: MetadataProps,
): Promise<Metadata> {
  const { slug } = await params;
  // A name that is never a document shows the 404 page (app/not-found), under its title
  const notADocument = !isValidSlug(slug) || isNeverDocumentSlug(slug);

  return {
    title: notADocument ? NOT_FOUND_TITLE : `openleaf | ${slug}`,
    // Documents belong to whoever writes them: kept out of search results (only /info is listed)
    robots: { index: false, follow: false },
  };
}

// Slower than this, a page load is logged as a warning
const SLOW_MS = 1000;

/** A page's document and its content, logged as document.load */
async function loadDocument(slug: string, visitor: AgentFields) {
  const started = performance.now();
  const coldStart = isColdStart();
  // Sent once the page is, even if it fails
  after(flushLogs);
  const units = newUnits();
  const document = await getDocumentBySlug(slug, { units });
  // Content that can't be read fails the page, rather than showing a blank document a save could
  // overwrite
  const content = readDocumentContent(document);
  const durationMs = since(started);
  log[durationMs > SLOW_MS ? 'warn' : 'info']('document.load', {
    slug,
    found: !!document,
    read_only: !!document?.read_only,
    bytes_stored: document?.content_gz instanceof Uint8Array ? document.content_gz.byteLength : 0,
    rcu: units.rcu,
    duration_ms: durationMs,
    cold_start: coldStart,
    ...visitor,
  });
  return { document, content };
}

// The start of a name too long to be a document, as logged
const LOGGED_SLUG_CHARS = 200;

/**
 * A name that is never a document: logged as page.not_found (lowercase, as document.load logs
 * slugs), then the 404 page (app/not-found)
 */
function notADocument(slug: string, reason: 'too_long' | 'reserved', visitor: AgentFields): never {
  after(flushLogs);
  log.info('page.not_found', {
    slug: slug.toLowerCase().slice(0, LOGGED_SLUG_CHARS),
    reason,
    bytes: new TextEncoder().encode(slug).byteLength,
    ...visitor,
  });
  notFound();
}

export default async function EditorPage(props: EditorPageProps) {
  const { slug } = await props.params;
  // Who asked, for the logs
  const visitor = agentFields((await headers()).get('user-agent'));
  // A slug too long to be stored was never a document
  if (!isValidSlug(slug)) notADocument(slug, 'too_long', visitor);
  // Names that are never documents, before any read: those a route serves (app/info, robots.txt...)
  // go to their lowercase URL, and the others, which crawlers and browsers ask for, don't exist
  if (isServedSlug(slug)) permanentRedirect(`/${slug.toLowerCase()}`);
  if (isNeverDocumentSlug(slug)) notADocument(slug, 'reserved', visitor);
  const { document, content } = await loadDocument(slug.toLowerCase(), visitor);
  const pageContent = content?.root.children?.length ? JSON.stringify(content) : null;

  return (
    <EditorContainer
      slug={slug}
      initialContent={pageContent}
      isReadOnly={!!document?.read_only}
      revision={document?.updated_at ?? null}
      saveLog={document?.save_log}
    />
  );
}
