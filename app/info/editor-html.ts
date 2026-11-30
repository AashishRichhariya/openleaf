import 'server-only';

import { CodeHighlightNode, CodeNode } from '@lexical/code';
import { AutoLinkNode, LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { setScrollableTablesActive, TableCellNode, TableNode, TableRowNode } from '@lexical/table';
import { Window } from 'happy-dom';
import {
  addClassNamesToElement,
  createEditor,
  DecoratorNode,
  EditorConfig,
  SerializedEditorState,
} from 'lexical';

import DefaultTheme from '@/app/components/editor/themes/DefaultTheme';

import type { StaticEditorHtml } from '@/app/components/editor/Editor';
import type { CSSProperties } from 'react';

/**
 * The editor's horizontal rule as it draws it: @lexical/react's node only adds a React decorator
 * (for selecting it) to @lexical/extension's, whose createDOM this is. @lexical/react can't load
 * where the page is built, as it creates React contexts.
 */
class HorizontalRuleNode extends DecoratorNode<null> {
  $config() {
    return this.config('horizontalrule', { extends: DecoratorNode });
  }

  createDOM(config: EditorConfig): HTMLElement {
    const element = document.createElement('hr');
    addClassNamesToElement(element, config.theme.hr);
    return element;
  }

  getTextContent(): string {
    return '\n';
  }

  isInline(): false {
    return false;
  }

  updateDOM(): boolean {
    return false;
  }

  decorate(): null {
    return null;
  }
}

/**
 * The editor's nodes (components/editor/Editor.tsx), in its order, without the two that React draws:
 * equations, which KaTeX draws after the page loads, and the table size input, which is never
 * stored. Content holding either fails the build, rather than showing a page that changes once the
 * editor takes over.
 */
const NODES = [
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
  HorizontalRuleNode,
];

/** The globals Lexical draws with, while a DOM stands in for the browser's */
const DOM_GLOBALS = [
  'window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment',
  'MutationObserver', 'getComputedStyle', 'getSelection',
] as const;

function styleObject(style: string | null): CSSProperties {
  const result: Record<string, string> = {};
  for (const declaration of (style ?? '').split(';')) {
    const [name, ...value] = declaration.split(':');
    if (!name.trim() || !value.length) continue;
    const camel = name.trim().replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    result[camel] = value.join(':').trim();
  }
  return result as CSSProperties;
}

/**
 * The HTML the editor draws for `content`, made at build time by the editor itself: the same nodes
 * and theme, drawn into a DOM by Lexical's own code.
 */
export function renderEditorHtml(content: SerializedEditorState): StaticEditorHtml {
  const window = new Window({ url: 'https://www.openleaf.xyz/' });
  const scope = globalThis as Record<string, unknown>;
  const saved = DOM_GLOBALS.map(
    (name) => [name, Object.getOwnPropertyDescriptor(scope, name)] as const,
  );
  for (const name of DOM_GLOBALS) {
    const value = name === 'window' ? window : (window as unknown as Record<string, unknown>)[name];
    Object.defineProperty(scope, name, {
      value: ['getComputedStyle', 'getSelection'].includes(name) ? (value as () => unknown).bind(window) : value,
      configurable: true,
      writable: true,
    });
  }
  try {
    let failure: Error | null = null;
    const editor = createEditor({
      namespace: 'openleaf-editor',
      theme: DefaultTheme,
      nodes: NODES,
      onError: (error) => {
        failure ??= error;
      },
    });
    // As the editor's TablePlugin sets it (hasHorizontalScroll): tables sit in a scrollable wrapper
    setScrollableTablesActive(editor, true);
    const root = window.document.createElement('div');
    window.document.body.appendChild(root);
    editor.setRootElement(root as unknown as HTMLElement);
    try {
      editor.setEditorState(editor.parseEditorState(content), { tag: 'history-merge' });
    } catch (error) {
      throw new Error(`The info page can't be drawn at build time: ${(error as Error).message}`
        + ' (equations and other nodes React draws are not supported in content/info.json)');
    }
    if (failure) throw failure;
    const html = root.innerHTML;
    if (!html) throw new Error('The editor drew nothing');
    return { html, style: styleObject(root.getAttribute('style')) };
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(scope, name, descriptor);
      else delete scope[name];
    }
    void window.happyDOM.close();
  }
}
