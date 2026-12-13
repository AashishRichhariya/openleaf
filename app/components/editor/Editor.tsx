'use client';


import { CodeHighlightNode, CodeNode } from '@lexical/code';
import { AutoLinkNode, LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import { AutoFocusPlugin } from '@lexical/react/LexicalAutoFocusPlugin';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { HorizontalRuleNode } from '@lexical/react/LexicalHorizontalRuleNode';
import { HorizontalRulePlugin } from '@lexical/react/LexicalHorizontalRulePlugin';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { TabIndentationPlugin } from '@lexical/react/LexicalTabIndentationPlugin';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { TableCellNode, TableNode, TableRowNode } from '@lexical/table';
import { CSSProperties, ReactElement, useCallback, useLayoutEffect, useState } from 'react';

import { reportClientEvent } from '../telemetry/report';

import { EquationNode, InlineTableInputNode } from './custom-nodes';
import {
  AutosavePlugin,
  BehaviorParityPlugin,
  CheckListPlugin,
  CodeBlockPlacementPlugin,
  CodeHighlightPlugin,
  ComponentPickerPlugin,
  EquationPlugin,
  LinksPlugin,
  MarkdownShortcutPlugin,
  TablePlugin,
  UsageEventsPlugin,
} from './custom-plugins';
import { OPENLEAF_TRANSFORMERS } from './custom-transformers/OpenleafTransformers';
import { HTML_IMPORT } from './custom-utils/htmlImport';
import DefaultTheme from './themes/DefaultTheme';

import type { SavedDocument } from './autosave/DocumentSaver';

/** The content as HTML, drawn at build time with the editor's own nodes and theme (app/info) */
export interface StaticEditorHtml {
  html: string;
  /** The inline style Lexical gives its root element */
  style: CSSProperties;
}

interface EditorProps {
  initialContent: string | null;
  isReadOnly: boolean;
  savedDocument: SavedDocument;
  /** Shown until the editor has drawn the same content, so that the page has it without JavaScript */
  staticHtml?: StaticEditorHtml;
}

const theme = DefaultTheme;
const HIDDEN: CSSProperties = { display: 'none' };
const MAX_INDENT = 7;

/**
 * Calls onDrawn once the editor has drawn its content, before the browser paints: the HTML drawn at
 * build time is then swapped for the editor with no visible change.
 */
function StaticHtmlSwap({ onDrawn }: { onDrawn: () => void }): null {
  const [editor] = useLexicalComposerContext();
  useLayoutEffect(() => {
    const drawn = () => !!editor.getRootElement()?.childElementCount;
    if (drawn()) {
      onDrawn();
      return undefined;
    }
    return editor.registerUpdateListener(() => {
      if (drawn()) onDrawn();
    });
  }, [editor, onDrawn]);
  return null;
}

function onError(error: Error) {
  console.error(error);
  reportClientEvent({ event: 'editor.error', message: String(error?.message), stack: error?.stack });
}

export default function Editor({
  initialContent,
  isReadOnly,
  savedDocument,
  staticHtml,
}: EditorProps): ReactElement {
  // Until the editor has drawn the content, the HTML drawn at build time stands in for it
  const [showStatic, setShowStatic] = useState(!!staticHtml);
  const onDrawn = useCallback(() => setShowStatic(false), []);

  // Create a ref for the floating anchor element
  const [floatingAnchorElem, setFloatingAnchorElem] =
    useState<HTMLDivElement | null>(null);

  // Function to set the floating anchor ref
  const onRef = (_floatingAnchorElem: HTMLDivElement) => {
    if (_floatingAnchorElem !== null) {
      setFloatingAnchorElem(_floatingAnchorElem);
    }
  };

  const editorConfig = {
    namespace: 'openleaf-editor',
    theme,
    onError,
    nodes: [
      HeadingNode,
      ListNode,
      ListItemNode,
      QuoteNode,
      CodeNode,
      CodeHighlightNode,
      TableNode,
      TableCellNode,
      TableRowNode,
      AutoLinkNode,
      LinkNode,
      InlineTableInputNode,
      HorizontalRuleNode,
      EquationNode,
    ],
    editorState: initialContent,
    html: { import: HTML_IMPORT },
  };

  return (
    <div className="editor-root">
      <LexicalComposer initialConfig={editorConfig}>
        <div className="editor-area">
          <RichTextPlugin
            contentEditable={
              <div ref={onRef} className="editor-wrapper">
                {staticHtml && showStatic && (
                  <div
                    className="editor-input"
                    style={staticHtml.style}
                    dangerouslySetInnerHTML={{ __html: staticHtml.html }}
                  />
                )}
                <ContentEditable
                  className="editor-input"
                  aria-label="Text editor content"
                  role="textbox"
                  style={staticHtml && showStatic ? HIDDEN : undefined}
                />
              </div>
            }
            placeholder={
              <div className="editor-placeholder">Scribble away...</div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <HistoryPlugin />
          {!initialContent && <AutoFocusPlugin />}
          <ListPlugin />
          <ComponentPickerPlugin />
          <CheckListPlugin />
          <CodeHighlightPlugin />
          <CodeBlockPlacementPlugin />
          <TabIndentationPlugin maxIndent={MAX_INDENT} />
          <MarkdownShortcutPlugin transformers={OPENLEAF_TRANSFORMERS} />
          <HorizontalRulePlugin />
          <LinksPlugin/>
          <TablePlugin anchorElem={floatingAnchorElem} />
          <EquationPlugin />
          <BehaviorParityPlugin maxIndent={MAX_INDENT} />
          {staticHtml && showStatic && <StaticHtmlSwap onDrawn={onDrawn} />}
          {/* Last, so that it sees the document as the other plugins set it up */}
          {/* A read-only document can be played with, as on 0.3.0, but is never saved. The server
              refuses to change it anyway. */}
          {!isReadOnly && <AutosavePlugin savedDocument={savedDocument} />}
          {/* What writers do, for Umami (never what they write); not on read-only pages */}
          {!isReadOnly && <UsageEventsPlugin savedDocument={savedDocument} />}
        </div>
      </LexicalComposer>
    </div>
  );
}
