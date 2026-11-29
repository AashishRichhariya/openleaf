import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { ReactElement, useEffect, useMemo, useState } from 'react';

import { Toast } from '../../ui';
import { DocumentSaver, SavedDocument, SaveProblem, SaveStatus } from '../autosave/DocumentSaver';

// A failed save is not shown: it is retried, and the next save carries every edit since the last
// one the server confirmed.
// Users never asked for the save, so a notice would only suggest that something is broken.
// A document locked while open is not shown either: it stays editable and is never saved.
const PROBLEMS: Partial<Record<SaveProblem, string>> = {
  'too-large': 'Changes not saved: this document is too large or too deeply nested.',
};
const CONFLICT = 'This document was also edited elsewhere. Both versions were kept.';

interface AutosavePluginProps {
  savedDocument: SavedDocument;
}

export function AutosavePlugin({ savedDocument }: AutosavePluginProps): ReactElement {
  const [editor] = useLexicalComposerContext();
  const [status, setStatus] = useState<SaveStatus>({ problem: null, conflict: false });
  const saver = useMemo(
    () => new DocumentSaver(editor, savedDocument, setStatus),
    [editor, savedDocument],
  );

  useEffect(() => saver.start(), [saver]);

  const problem = status.problem ? PROBLEMS[status.problem] : undefined;

  return (
    <>
      <OnChangePlugin
        onChange={(editorState, _editor, tags) => saver.onChange(editorState, tags)}
        ignoreSelectionChange={true}
        ignoreHistoryMergeTagChange={false}
      />
      {problem ? (
        // Edits stay unsaved until it is solved, so it stays until it is closed, and the next
        // refused save shows it again
        <Toast
          key="problem"
          message={problem}
          dismissible
          duration={null}
          onClose={() => saver.dismissProblem()}
        />
      ) : status.conflict && (
        // Both versions are already kept: there is nothing to do, so it goes by itself
        <Toast
          key="conflict"
          message={CONFLICT}
          dismissible
          onClose={() => saver.dismissConflict()}
        />
      )}
    </>
  );
}

export default AutosavePlugin;
