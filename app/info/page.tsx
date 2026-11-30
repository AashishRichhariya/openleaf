import content from '@/content/info.json';

import EditorContainer from '../components/editor/EditorContainer';

import { renderEditorHtml } from './editor-html';

import type { SerializedEditorState } from 'lexical';
import type { Metadata } from 'next';

/*
 * The info page, built once from content/info.json (pnpm info:edit / info:save change it). Its HTML
 * holds the whole content, drawn by the editor's own code at build time, and the editor then takes
 * over with the same content. Visitors can type and play, but nothing is ever sent: the editor runs
 * as for a read-only document, without saving, and the server refuses saves to `info` anyway.
 */
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'openleaf | info',
};

const INFO = content as unknown as SerializedEditorState;

export default function InfoPage() {
  return (
    <EditorContainer
      slug="info"
      initialContent={JSON.stringify(INFO)}
      isReadOnly
      staticHtml={renderEditorHtml(INFO)}
    />
  );
}
