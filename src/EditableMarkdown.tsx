import { Button } from '@nkzw/design';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorNotice } from '../editor/EditorNotice.tsx';
import { isAttached } from './attached.ts';
import type { StoredDocument } from './content.ts';
import {
  formatDocument,
  manageFile,
  SaveConflictError,
  restoreDocument,
  saveDocument,
} from './documentApi.ts';
import {
  clearRecoveryDraft,
  matchesStorage,
  textDraftStorage,
  readRecoveryDraft,
  type RecoveryDraft,
  withFinalNewline,
  writeRecoveryDraft,
} from './draftRecovery.ts';
import { captureEditorView, restoreEditorView } from './editorView.ts';
import { mergeNote } from './mergeNote.ts';
import { NoteContents } from './NoteContents.tsx';
import { checkpoint } from './noteHistory.ts';
import { useNoteImages } from './noteImages.ts';
import {
  PersistentMarkdownEditor,
  type EditorMode,
  type MarkdownDocument,
  type MarkdownPersistenceAdapter,
  type MarkdownSaveStatus,
  type PersistentMarkdownEditorHandle,
} from './PersistentMarkdownEditor.tsx';

type PersistedMeetingDocument = MarkdownDocument & StoredDocument;

const toPersistentDocument = (document: StoredDocument): PersistedMeetingDocument => ({
  ...document,
  id: document.path,
  version: document.hash,
});

const toStoredDocument = (document: PersistedMeetingDocument): StoredDocument => ({
  content: document.content,
  hash: document.version,
  mtimeMs: document.mtimeMs,
  path: document.path,
});

const persistenceAdapter: MarkdownPersistenceAdapter<PersistedMeetingDocument> = {
  merge: mergeNote,
  retryLater: (error) =>
    (error instanceof Error ? error.message : String(error)).endsWith(
      'Waiting for the latest version from iCloud.',
    ),
  async save({ content, document, keepalive }) {
    if (!document.path) {
      const result = await manageFile({ content, folder: '', type: 'create' });
      if (!('document' in result)) {
        throw new Error('Could not create the note.');
      }
      return {
        document: toPersistentDocument(result.document),
        status: result.document.content === content ? 'saved' : 'conflict',
      };
    }
    try {
      return {
        document: toPersistentDocument(
          await saveDocument({
            baseHash: document.version,
            content,
            keepalive,
            path: document.path,
          }),
        ),
        status: 'saved',
      };
    } catch (error) {
      if (error instanceof SaveConflictError) {
        return {
          document: toPersistentDocument(error.document),
          status: 'conflict',
        };
      }
      throw error;
    }
  },
};

const textAdapter: MarkdownPersistenceAdapter<PersistedMeetingDocument> = {
  async save({ content, document }) {
    const result = await window.meetings!.saveText!({
      baseHash: document.version,
      content,
      path: document.path,
    });
    return { document: toPersistentDocument(result.document), status: result.status };
  },
};

export type SaveStatus = MarkdownSaveStatus;

export type EditableMarkdownHandle = {
  append: (text: string) => Promise<boolean>;
  applyExternalChange: (document: StoredDocument) => void;
  chooseImage?: () => void;
  flush: (options?: { ensureNewline?: boolean }) => Promise<boolean>;
  formatAndSave: () => Promise<boolean>;
  getMarkdown: () => string | null;
  getVersion?: () => string | undefined;
  hasUnsavedChanges: () => boolean;
  restoreDeletedDocument: () => Promise<boolean>;
  restoreVersion?: (expected: string, content: string) => Promise<boolean>;
};

export const EditableMarkdown = forwardRef<
  EditableMarkdownHandle,
  {
    cloudReadOnly?: boolean;
    document: StoredDocument;
    header?: React.ReactNode;
    historyRoot?: string;
    literal?: boolean;
    mode?: EditorMode;
    onLocalChange: (path: string, content: string) => void;
    onNavigate: (path: string) => void;
    onStatusChange: (status: SaveStatus) => void;
    onStoredChange: (document: StoredDocument) => void;
    resolveLink: (href: string) => string | null | Promise<string | null>;
    tableOfContents?: boolean;
  }
>(function EditableMarkdown(
  {
    cloudReadOnly,
    document,
    header,
    historyRoot = '',
    literal = false,
    mode,
    onLocalChange,
    onNavigate,
    onStatusChange,
    onStoredChange,
    resolveLink,
    tableOfContents = true,
  },
  forwardedRef,
) {
  // The parent also uses document.content for live sidebar/title previews.
  // It is not a persistence input after opening this keyed editor. Feeding
  // render snapshots back into persistence can roll back an acknowledged save.
  // Disk changes enter exclusively through applyExternalChange instead.
  const external = literal || isAttached(document.path);
  const storage = external ? textDraftStorage : undefined;
  const [openedDocument] = useState(() => toPersistentDocument(document));
  const [openedDraft] = useState(() => {
    const draft = readRecoveryDraft(storage);
    return draft?.path === openedDocument.path ? draft : null;
  });
  const scroll = useRef<HTMLDivElement>(null);
  const editorRef = useRef<PersistentMarkdownEditorHandle<PersistedMeetingDocument>>(null);
  const images = useNoteImages(openedDocument.path || 'untitled.md');
  const formatAndSaveRef = useRef<Promise<boolean> | null>(null);
  const storedDocumentRef = useRef<StoredDocument>(openedDocument);
  const checkpointTime = useRef(0);
  const editing = useRef(false);
  const pendingVersion = useRef<{ finish: () => void; timer: number } | null>(null);
  // Keep the result of a session as well as the starting text. Coalesce
  // autosaves and flush the final snapshot when leaving this note.
  useEffect(() => {
    if (!historyRoot) {
      return;
    }
    const finish = () => pendingVersion.current?.finish();
    const onVisibilityChange = () => {
      if (window.document.hidden) {
        finish();
      }
    };
    window.document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.document.removeEventListener('visibilitychange', onVisibilityChange);
      finish();
    };
  }, [historyRoot]);
  const saveVersion = (content: string) => {
    checkpoint(historyRoot, storedDocumentRef.current.path, content);
  };
  const [recoveryDraft, setRecoveryDraft] = useState<RecoveryDraft | null>(() => {
    return openedDraft &&
      !matchesStorage(openedDraft.content, openedDocument.content) &&
      openedDraft.baseHash !== openedDocument.hash
      ? openedDraft
      : null;
  });
  const [formatError, setFormatError] = useState(false);
  const [recoveryStorageError, setRecoveryStorageError] = useState(false);

  const recoveredRef = useRef(false);
  useEffect(() => {
    // Crash recovery is an opening operation, never a reaction to autosave or
    // parent rendering. The live draft is maintained by the save callbacks.
    if (recoveredRef.current || !openedDraft) {
      return;
    }
    recoveredRef.current = true;
    if (matchesStorage(openedDraft.content, openedDocument.content)) {
      clearRecoveryDraft(openedDocument.path, storage);
      return;
    }
    if (openedDraft.baseHash !== openedDocument.hash) {
      return;
    }

    const editor = editorRef.current;
    if (editor && editor.getMarkdown() !== openedDraft.content) {
      editor.setMarkdown(openedDraft.content);
      void editor.flush();
    }
  }, [storage, openedDocument, openedDraft]);

  useEffect(() => {
    // Own lifecycle flushing here. A second beforeunload listener in the
    // persistence component can finish a synchronous save and block unloading
    // before this listener runs, leaving no one to acknowledge the close.
    const editor = editorRef.current;
    const flushPending = () => formatAndSaveRef.current ?? editor?.flush({ keepalive: true });
    const onPageHide = () => {
      if (!recoveryDraft && (formatAndSaveRef.current || editor?.hasUnsavedChanges())) {
        void flushPending();
      }
    };
    const onVisibilityChange = () => {
      if (globalThis.document.visibilityState === 'hidden') {
        onPageHide();
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (recoveryDraft) {
        window.meetings?.cancelClose?.();
        event.preventDefault();
        event.returnValue = '';
        return;
      }
      const pendingFormat = formatAndSaveRef.current;
      if (!pendingFormat && !editor?.hasUnsavedChanges()) {
        return;
      }

      event.preventDefault();
      event.returnValue = '';
      void (async () => {
        let saved = await (pendingFormat ?? editor!.flush({ keepalive: true }));
        // Editor updates can arrive between a completed flush and this
        // continuation. Drain them too; only a failed save cancels closing.
        while (saved && editor?.hasUnsavedChanges()) {
          saved = await editor.flush({ keepalive: true });
        }
        if (saved && !editor?.hasUnsavedChanges()) {
          window.meetings?.readyToClose();
        } else {
          window.meetings?.cancelClose?.();
        }
      })();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    globalThis.document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      globalThis.document.removeEventListener('visibilitychange', onVisibilityChange);
      onPageHide();
    };
  }, [recoveryDraft]);

  useImperativeHandle(
    forwardedRef,
    () => ({
      async append(text) {
        const editor = editorRef.current;
        if (!editor || recoveryDraft || !(await editor.flush())) {
          return false;
        }
        editor.setMarkdown(editor.getMarkdown().trimEnd() + '\n\n' + text);
        return editor.flush();
      },
      applyExternalChange(storedDocument) {
        editorRef.current?.applyExternalChange(toPersistentDocument(storedDocument));
      },
      chooseImage: () => editorRef.current?.chooseImage(),
      flush(options) {
        if (recoveryDraft) {
          return Promise.resolve(false);
        }
        return (
          formatAndSaveRef.current ?? editorRef.current?.flush(options) ?? Promise.resolve(true)
        );
      },
      formatAndSave() {
        if (recoveryDraft) {
          return Promise.resolve(false);
        }
        const editor = editorRef.current;
        if (!editor) {
          return Promise.resolve(true);
        }
        if (formatAndSaveRef.current) {
          return formatAndSaveRef.current;
        }

        setFormatError(false);
        const request = (async () => {
          let content = editor.getMarkdown();
          if (!storedDocumentRef.current.path) {
            if (!editor.hasUnsavedChanges()) {
              return true;
            }
            if (!(await editor.flush())) {
              return false;
            }
            content = editor.getMarkdown();
          }

          while (true) {
            const formattedContent = await formatDocument({
              content,
              path: storedDocumentRef.current.path,
            });
            const currentContent = editor.getMarkdown();

            if (currentContent !== content) {
              content = currentContent;
              continue;
            }

            const editorContent = withFinalNewline(formattedContent);
            if (editorContent === withFinalNewline(currentContent)) {
              return editor.flush({ ensureNewline: true });
            }

            const contentEditable = literal
              ? null
              : globalThis.document.querySelector<HTMLElement>(
                  '.nkzw-markdown-content[contenteditable="true"]',
                );
            const scrollContainer = contentEditable?.closest<HTMLElement>('.document-scroll');
            const viewSnapshot =
              contentEditable && scrollContainer
                ? captureEditorView(contentEditable, scrollContainer)
                : null;
            editor.setMarkdown(editorContent);
            if (contentEditable && scrollContainer && viewSnapshot) {
              restoreEditorView(contentEditable, scrollContainer, viewSnapshot);
            }
            return editor.flush({ ensureNewline: true });
          }
        })()
          .catch(async () => {
            // A syntax error must never prevent saving a work in progress.
            const saved = await editor.flush({ ensureNewline: true });
            if (saved) {
              setFormatError(true);
            }
            return saved;
          })
          .finally(() => {
            formatAndSaveRef.current = null;
          });

        formatAndSaveRef.current = request;
        return request;
      },
      getMarkdown() {
        return editorRef.current?.getMarkdown() ?? null;
      },
      getVersion: () => editorRef.current?.getVersion?.(),
      hasUnsavedChanges() {
        return (
          recoveryDraft !== null ||
          formatAndSaveRef.current !== null ||
          editorRef.current?.hasUnsavedChanges() === true
        );
      },
      async restoreDeletedDocument() {
        if (external) {
          return false;
        }
        const editor = editorRef.current;
        if (!editor) {
          return false;
        }
        try {
          const restored = await restoreDocument({
            content: withFinalNewline(editor.getMarkdown()),
            path: document.path,
          });
          editor.applyExternalChange(toPersistentDocument(restored));
          return true;
        } catch {
          onStatusChange('error');
          return false;
        }
      },
      async restoreVersion(expected, content) {
        const editor = editorRef.current;
        if (
          !editor ||
          external ||
          recoveryDraft ||
          cloudReadOnly ||
          editor.getMarkdown() !== expected ||
          !(await editor.flush()) ||
          editor.getMarkdown() !== expected ||
          editor.hasUnsavedChanges()
        ) {
          return false;
        }
        checkpoint(historyRoot, storedDocumentRef.current.path, expected);
        editor.setMarkdown(content);
        return editor.flush();
      },
    }),
    [document.path, onStatusChange, recoveryDraft, literal, external, cloudReadOnly, historyRoot],
  );

  const editor = (
    <div className={literal ? 'textScroll' : 'document-scroll'} ref={scroll}>
      {recoveryDraft && (
        <EditorNotice
          actions={
            <>
              <Button
                onClick={() => {
                  const editor = editorRef.current;
                  if (editor) {
                    editor.setMarkdown(recoveryDraft.content);
                    setRecoveryDraft(null);
                    void editor.flush();
                  }
                }}
              >
                Restore recovered text
              </Button>
              <Button
                onClick={() => {
                  clearRecoveryDraft(document.path, storage);
                  setRecoveryDraft(null);
                }}
                tone="danger"
                variant="quiet"
              >
                Discard recovered text
              </Button>
            </>
          }
          kind="conflict"
          title="Unsaved text from the previous session was recovered"
        >
          The file also changed on disk.
        </EditorNotice>
      )}
      {formatError && (
        <EditorNotice
          kind="info"
          onDismiss={() => setFormatError(false)}
          title="Saved without formatting"
        >
          Oxfmt couldn’t format this file.
        </EditorNotice>
      )}
      {recoveryStorageError && (
        <EditorNotice title="Crash recovery is unavailable">
          Keep Idee open until the save succeeds.
        </EditorNotice>
      )}
      {header}
      <PersistentMarkdownEditor
        {...images}
        adapter={external ? textAdapter : persistenceAdapter}
        document={openedDocument}
        lifecycleFlush={false}
        mode={mode}
        onCheckpoint={historyRoot ? saveVersion : undefined}
        onDocumentChange={(persistentDocument) => {
          const storedDocument = toStoredDocument(persistentDocument);
          const previousPath = storedDocumentRef.current.path;
          storedDocumentRef.current = storedDocument;
          let editorContent = editorRef.current?.getMarkdown();
          if (editorContent === undefined) {
            // A navigation flush may acknowledge after the editor detaches.
            const draft = readRecoveryDraft(storage);
            if (draft?.path === previousPath) {
              editorContent = draft.content;
            }
          }
          // Keep recovered text until the user resolves it, even if another window saves.
          if (
            !recoveryDraft &&
            editorContent !== undefined &&
            matchesStorage(editorContent, storedDocument.content)
          ) {
            if (historyRoot && editing.current) {
              editing.current = false;
              window.clearTimeout(pendingVersion.current?.timer);
              const finish = () => {
                window.clearTimeout(pendingVersion.current?.timer);
                pendingVersion.current = null;
                checkpoint(historyRoot, storedDocument.path, storedDocument.content);
              };
              pendingVersion.current = { finish, timer: window.setTimeout(finish, 8000) };
            }
            clearRecoveryDraft(previousPath, storage);
          } else if (!recoveryDraft && editorContent !== undefined) {
            setRecoveryStorageError(
              !writeRecoveryDraft(
                {
                  baseHash: storedDocument.hash,
                  content: editorContent,
                  path: storedDocument.path,
                },
                storage,
              ),
            );
          }
          onStoredChange(storedDocument);
        }}
        onLocalChange={(content) => {
          setFormatError(false);
          const storedDocument = storedDocumentRef.current;
          editing.current = true;
          if (historyRoot && Date.now() - checkpointTime.current >= 5 * 60_000) {
            checkpointTime.current = Date.now();
            saveVersion(storedDocument.content);
          }
          if (!storedDocument.path && !content) {
            clearRecoveryDraft('', storage);
            return;
          }
          setRecoveryStorageError(
            !writeRecoveryDraft(
              {
                baseHash: storedDocument.hash,
                content,
                path: storedDocument.path,
              },
              storage,
            ),
          );
          onLocalChange(storedDocument.path, content);
        }}
        onNavigate={onNavigate}
        onStatusChange={onStatusChange}
        readOnly={cloudReadOnly || recoveryDraft !== null}
        ref={editorRef}
        resolveLink={resolveLink}
        saveCopy={
          external || window.meetings?.fileName
            ? undefined
            : async (content) => {
                const copy = await restoreDocument({
                  content: withFinalNewline(content),
                  path: document.path.replace(/\.(md|markdown)$/i, '-copy-' + Date.now() + '.md'),
                });
                onStoredChange(copy);
              }
        }
        textFile={literal ? document.path : undefined}
      />
    </div>
  );
  return literal ? (
    editor
  ) : (
    <div className="noteFrame" data-contents={tableOfContents}>
      {editor}
      {tableOfContents && <NoteContents key={mode} mode={mode ?? 'Document'} scroll={scroll} />}
    </div>
  );
});

export default EditableMarkdown;
