import { $isCodeNode, CodeNode } from '@lexical/code';
import { $isListItemNode, $isListNode, ListNode } from '@lexical/list';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { TableNode } from '@lexical/table';
import { $findMatchingParent, mergeRegister } from '@lexical/utils';
import {
  $getNodeByKey,
  $isTextNode,
  COLLABORATION_TAG,
  COMMAND_PRIORITY_LOW,
  createCommand,
  HISTORIC_TAG,
  HISTORY_MERGE_TAG,
} from 'lexical';
import { useEffect } from 'react';

import { isContentEmpty, withoutTransientNodes } from '@/app/utils/storedDocument';

import { firstTime, happenedAt, track } from '../../analytics/track';
import { MERGE_TAG } from '../autosave/applyMerge';
import { isOnlyHighlighted, SavedDocument } from '../autosave/DocumentSaver';
import { $isEquationNode, EquationNode } from '../custom-nodes';

import type { DocumentContent } from '@/app/utils/storedDocument';
import type { EditorState, LexicalCommand, NodeKey } from 'lexical';

/*
 * What writers do in a document, sent to Umami (analytics/track.ts), never what they write:
 * - first-edit: the first change the user makes to the document in this tab, with whether it was
 *   empty when loaded (`state`: new / existing). Not what loading, a merge with another tab's edits
 *   or a recovered draft changes.
 * - long-session: the first edit 5 minutes or more after first-edit, so writers who stay. No timer:
 *   an edit has to happen.
 * - feature-use: the first equation, inline equation, table, code block and check list the user
 *   adds, however (slash menu, markdown, keys, paste), and the first time the slash menu opens
 *   (`kind`). Not those a document already has when it loads.
 * Each at most once per document per tab, reloads included (analytics/track.ts's firstTime).
 * Rendered only where the document saves: read-only pages (the info page, locked documents) send
 * none of them.
 */

export type FeatureKind = 'equation' | 'inline-equation' | 'table' | 'code' | 'checklist' | 'slash-menu';

/** A feature the user used that no node shows, such as opening the slash menu */
export const FEATURE_USED_COMMAND: LexicalCommand<FeatureKind> = createCommand('FEATURE_USED_COMMAND');

export const LONG_SESSION_MS = 5 * 60_000;

/** Updates that are not the user's edits: loading, merges, recovered drafts (undo and redo are) */
const NOT_AN_EDIT = [HISTORY_MERGE_TAG, MERGE_TAG, COLLABORATION_TAG];
/** Updates that are not the user adding something: those, and undo and redo */
const NOT_THE_USER = [...NOT_AN_EDIT, HISTORIC_TAG];

function content(state: EditorState): DocumentContent {
  return withoutTransientNodes(state.toJSON() as unknown as DocumentContent);
}

/**
 * Whether the update changed text outside code: certainly the user's (loading and highlighting
 * change no such text, and merges are tagged), so no comparison is needed, as for most first edits
 */
function changesText(state: EditorState, dirtyLeaves: Set<NodeKey>): boolean {
  return state.read(() => [...dirtyLeaves].some((key) => {
    const node = $getNodeByKey(key);
    return $isTextNode(node) && !$findMatchingParent(node, $isCodeNode);
  }));
}

/**
 * Whether a check list the update created is one the user added, not an existing one Lexical
 * rebuilt: indenting, outdenting, splitting a list or deleting everything make a new list node of
 * items that were in a check list already, or a nested one. Turning another list into a check list
 * makes one of items that were in that list.
 */
function $isNewCheckList(node: ListNode, prev: EditorState): boolean {
  if ($isListItemNode(node.getParent())) return false;
  const items = node.getChildren().map((item) => item.getKey());
  return prev.read(() => items.some((key) => {
    const before = $getNodeByKey(key);
    if (!before) return true;
    const list = before.getParent();
    return !$isListNode(list) || list.getListType() !== 'check';
  }));
}

interface UsageEventsPluginProps {
  savedDocument: SavedDocument;
}

export function UsageEventsPlugin({ savedDocument }: UsageEventsPluginProps): null {
  const [editor] = useLexicalComposerContext();
  const { slug } = savedDocument;
  const loadedEmpty = isContentEmpty(savedDocument.content);

  useEffect(() => {
    // Until the user's first change in this page, updates can be Lexical setting up what was loaded
    // or highlighting arriving: as DocumentSaver does, they are edits only if the content differs
    // from what was loaded by more than highlighting
    let editedHere = false;
    let loaded = content(editor.getEditorState());
    let firstEditAt = happenedAt(['first-edit', slug]);
    let longSessionSent = happenedAt(['long-session', slug]) !== null;

    const feature = (kind: FeatureKind) => {
      if (firstTime(['feature-use', slug, kind])) track('feature-use', { kind });
    };

    const onUserEdit = () => {
      if (firstEditAt === null) {
        if (firstTime(['first-edit', slug])) track('first-edit', { state: loadedEmpty ? 'new' : 'existing' });
        firstEditAt = happenedAt(['first-edit', slug]) ?? Date.now();
        return;
      }
      if (!longSessionSent && Date.now() - firstEditAt >= LONG_SESSION_MS) {
        longSessionSent = true;
        if (firstTime(['long-session', slug])) track('long-session');
      }
    };

    const byTheUser = (tags: Set<string>) => !NOT_THE_USER.some((tag) => tags.has(tag));

    return mergeRegister(
      editor.registerUpdateListener((update) => {
        const { editorState, dirtyElements, dirtyLeaves, tags } = update;
        if (editedHere && longSessionSent) return;
        // Only the selection moved
        if (dirtyElements.size === 0 && dirtyLeaves.size === 0) return;
        if (NOT_AN_EDIT.some((tag) => tags.has(tag))) {
          // What a merge brought in is what the user's edits are compared with
          if (!editedHere) loaded = content(editorState);
          return;
        }
        if (!editedHere && !changesText(editorState, dirtyLeaves)) {
          const now = content(editorState);
          if (isOnlyHighlighted(now, loaded)) {
            loaded = now;
            return;
          }
        }
        editedHere = true;
        onUserEdit();
      }),

      editor.registerMutationListener(EquationNode, (mutations, { updateTags }) => {
        if (!byTheUser(updateTags)) return;
        editor.getEditorState().read(() => {
          mutations.forEach((mutation, key) => {
            const node = $getNodeByKey(key);
            if (mutation === 'created' && $isEquationNode(node)) {
              feature(node.__inline ? 'inline-equation' : 'equation');
            }
          });
        });
      }, { skipInitialization: true }),

      editor.registerMutationListener(TableNode, (mutations, { updateTags }) => {
        if (!byTheUser(updateTags)) return;
        if ([...mutations.values()].includes('created')) feature('table');
      }, { skipInitialization: true }),

      editor.registerMutationListener(CodeNode, (mutations, { updateTags }) => {
        if (!byTheUser(updateTags)) return;
        if ([...mutations.values()].includes('created')) feature('code');
      }, { skipInitialization: true }),

      // A check list is a list of type check: a new one of new items, or another list turned into one
      editor.registerMutationListener(ListNode, (mutations, { updateTags, prevEditorState }) => {
        if (!byTheUser(updateTags)) return;
        const isCheck = (state: EditorState, key: NodeKey) => state.read(() => {
          const node = $getNodeByKey(key);
          return $isListNode(node) && node.getListType() === 'check';
        });
        mutations.forEach((mutation, key) => {
          if (mutation === 'destroyed' || !isCheck(editor.getEditorState(), key)) return;
          const added = mutation === 'created'
            ? editor.getEditorState().read(() => {
              const node = $getNodeByKey(key);
              return $isListNode(node) && $isNewCheckList(node, prevEditorState);
            })
            : !isCheck(prevEditorState, key);
          if (added) feature('checklist');
        });
      }, { skipInitialization: true }),

      editor.registerCommand(FEATURE_USED_COMMAND, (kind) => {
        feature(kind);
        return false;
      }, COMMAND_PRIORITY_LOW),
    );
  }, [editor, slug, loadedEmpty]);

  return null;
}

export default UsageEventsPlugin;
