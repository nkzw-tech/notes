import { Slice } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react';
import { fromStorageContent } from './draftRecovery.ts';
import {
  markdownExtensions,
  parseEditorMarkdown,
  serializeEditorMarkdown,
} from './editorMarkdown.ts';

export type MarkdownSaveStatus = 'conflict' | 'error' | 'saved' | 'saving' | 'unsaved';

export type MarkdownDocument = { content: string; id: string; version: string };

export type MarkdownPersistenceAdapter<Document extends MarkdownDocument> = {
  save: (request: {
    content: string;
    document: Document;
    keepalive: boolean;
  }) => Promise<{ document: Document; status: 'conflict' | 'saved' }>;
};

export type PersistentMarkdownEditorHandle<Document extends MarkdownDocument> = {
  applyExternalChange: (document: Document) => void;
  flush: (options?: { keepalive?: boolean }) => Promise<boolean>;
  focusEnd: () => void;
  getMarkdown: () => string;
  hasUnsavedChanges: () => boolean;
  insertMarkdown: (markdown: string) => void;
  setMarkdown: (markdown: string) => void;
};

type Props<Document extends MarkdownDocument> = {
  adapter: MarkdownPersistenceAdapter<Document>;
  document: Document;
  lifecycleFlush?: boolean;
  onDocumentChange?: (document: Document) => void;
  onLocalChange?: (content: string) => void;
  onNavigate?: (path: string) => void;
  onStatusChange?: (status: MarkdownSaveStatus) => void;
  readOnly?: boolean;
  ref?: Ref<PersistentMarkdownEditorHandle<Document>>;
  resolveLink?: (href: string) => string | null;
};

type SaveSession<Document> = {
  conflict: Document | null;
  document: Document;
  inFlight: Promise<boolean> | null;
  inFlightContent: string | null;
  keepalive: boolean;
  latest: string;
  maxTimer: ReturnType<typeof setTimeout> | undefined;
  saved: string;
  timer: ReturnType<typeof setTimeout> | undefined;
};

export function PersistentMarkdownEditor<Document extends MarkdownDocument>({
  adapter,
  document: openedDocument,
  lifecycleFlush,
  onDocumentChange,
  onLocalChange,
  onNavigate,
  onStatusChange,
  readOnly,
  ref,
  resolveLink,
}: Props<Document>) {
  const [initialContent] = useState(() => fromStorageContent(openedDocument.content));
  const [initialEditorContent] = useState(() => parseEditorMarkdown(initialContent));
  const [conflict, setConflict] = useState<Document | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<SaveSession<Document>>({
    conflict: null,
    document: openedDocument,
    inFlight: null,
    inFlightContent: null,
    keepalive: false,
    latest: initialContent,
    maxTimer: undefined,
    saved: initialContent,
    timer: undefined,
  });
  const callbacks = useRef({
    adapter,
    onDocumentChange,
    onLocalChange,
    onNavigate,
    onStatusChange,
    resolveLink,
  });
  useLayoutEffect(() => {
    callbacks.current = {
      adapter,
      onDocumentChange,
      onLocalChange,
      onNavigate,
      onStatusChange,
      resolveLink,
    };
  });

  const setStatus = (status: MarkdownSaveStatus) => callbacks.current.onStatusChange?.(status);
  const clearTimers = () => {
    const session = sessionRef.current;
    clearTimeout(session.timer);
    clearTimeout(session.maxTimer);
    session.timer = undefined;
    session.maxTimer = undefined;
  };
  const hasUnsavedChanges = () => {
    const session = sessionRef.current;
    return session.latest !== session.saved || session.inFlight !== null;
  };
  const acceptDisk = (document: Document, content: string) => {
    const session = sessionRef.current;
    session.document = document;
    session.saved = content;
    callbacks.current.onDocumentChange?.(document);
  };
  const showConflict = (document: Document) => {
    clearTimers();
    sessionRef.current.conflict = document;
    setConflict(document);
    setStatus('conflict');
  };
  const clearConflict = () => {
    sessionRef.current.conflict = null;
    setConflict(null);
  };
  const isKnownText = (content: string) => {
    const session = sessionRef.current;
    return (
      content === session.latest || content === session.saved || content === session.inFlightContent
    );
  };

  const flush = async ({ keepalive = false } = {}) => {
    const session = sessionRef.current;
    session.keepalive ||= keepalive;
    clearTimers();
    while (!session.conflict) {
      if (!session.inFlight) {
        if (session.latest === session.saved) {
          session.keepalive = false;
          setStatus('saved');
          return true;
        }

        const content = session.latest;
        const baseDocument = session.document;
        const saveWithKeepalive = session.keepalive;
        session.keepalive = false;
        session.inFlightContent = content;
        setError(null);
        setStatus('saving');
        const request = {
          content: content.endsWith('\n') ? content : `${content}\n`,
          document: baseDocument,
          keepalive: saveWithKeepalive,
        };
        session.inFlight = callbacks.current.adapter
          .save(request)
          .then((result) => {
            const stored = fromStorageContent(result.document.content);
            if (session.conflict) {
              return false;
            }
            if (result.status === 'conflict' && !isKnownText(stored)) {
              showConflict(result.document);
              return false;
            }
            // A watcher may have already observed a later disk version while
            // the write acknowledgment was in flight.
            if (session.document.version === baseDocument.version) {
              acceptDisk(result.document, result.status === 'saved' ? content : stored);
            }
            return true;
          })
          .catch((error: unknown) => {
            setError(error instanceof Error ? error.message : 'Failed to save the document.');
            setStatus('error');
            return false;
          })
          .finally(() => {
            session.inFlight = null;
            session.inFlightContent = null;
          });
      }
      if (!(await session.inFlight)) {
        return false;
      }
    }
    return false;
  };

  const recordChange = (content: string) => {
    const session = sessionRef.current;
    if (content === session.latest) {
      return;
    }
    session.latest = content;
    callbacks.current.onLocalChange?.(content);
    if (session.conflict) {
      return;
    }
    if (!hasUnsavedChanges()) {
      clearTimers();
      setError(null);
      setStatus('saved');
      return;
    }
    setStatus('unsaved');
    const save = () => void flush();
    clearTimeout(session.timer);
    session.timer = setTimeout(save, 50);
    session.maxTimer ??= setTimeout(save, 250);
  };

  const editor = useEditor({
    content: initialEditorContent,
    editable: !readOnly,
    editorProps: {
      attributes: {
        'aria-label': 'Note',
        'aria-multiline': 'true',
        class: 'notes-editor-content',
        role: 'textbox',
      },
      handleDOMEvents: {
        click(_view, event) {
          const anchor = (event.target as Element | null)?.closest?.('a');
          const href = anchor?.getAttribute('href');
          if (!href) {
            return false;
          }
          event.preventDefault();
          if (event.metaKey || event.ctrlKey) {
            const destination = callbacks.current.resolveLink?.(href);
            if (destination) {
              callbacks.current.onNavigate?.(destination);
            } else if (/^https?:\/\//i.test(href)) {
              window.open(href, '_blank', 'noopener,noreferrer');
            }
            return true;
          }
          return false;
        },
      },
      handlePaste(view, event) {
        const clipboard = event.clipboardData;
        const text = clipboard?.getData('text/plain');
        if (
          !text ||
          clipboard?.getData('text/html') ||
          view.state.selection.$from.parent.type.spec.code ||
          !/(?:^|\n)\s*(?:#{1,6} |[-+*>] |\d+\. |```)|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*/.test(text)
        ) {
          return false;
        }
        const parsed = view.state.schema.nodeFromJSON(parseEditorMarkdown(text));
        view.dispatch(view.state.tr.replaceSelection(Slice.maxOpen(parsed.content, false)));
        return true;
      },
    },
    extensions: markdownExtensions,
    onBlur: () => {
      if (hasUnsavedChanges()) {
        void flush();
      }
    },
    onUpdate: ({ editor }) => recordChange(serializeEditorMarkdown(editor.getJSON())),
    shouldRerenderOnTransaction: false,
  });

  useLayoutEffect(() => {
    editor?.setEditable(!readOnly, false);
  }, [editor, readOnly]);

  const replaceContent = (content: string) => {
    editor?.commands.setContent(parseEditorMarkdown(content), { emitUpdate: false });
  };

  useImperativeHandle(ref, () => ({
    applyExternalChange(document) {
      const session = sessionRef.current;
      if (document.version === session.document.version && !session.conflict) {
        return;
      }
      const content = fromStorageContent(document.content);
      if (isKnownText(content)) {
        clearConflict();
        acceptDisk(document, content);
        if (session.latest === session.saved) {
          clearTimers();
          setError(null);
          setStatus('saved');
        } else {
          void flush();
        }
      } else if (hasUnsavedChanges() || session.conflict) {
        showConflict(document);
      } else {
        session.latest = content;
        replaceContent(content);
        acceptDisk(document, content);
        setStatus('saved');
      }
    },
    flush,
    focusEnd() {
      if (editor?.isEditable) {
        const { state, view } = editor;
        view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)));
        view.focus();
      }
    },
    getMarkdown: () => sessionRef.current.latest,
    hasUnsavedChanges,
    insertMarkdown(markdown) {
      if (editor?.isEditable) {
        const { state, view } = editor;
        const content = state.schema.nodeFromJSON(parseEditorMarkdown(markdown));
        view.dispatch(state.tr.replaceSelection(Slice.maxOpen(content.content)));
      }
    },
    setMarkdown(content) {
      const session = sessionRef.current;
      if (content !== session.latest) {
        replaceContent(content);
        recordChange(content);
      }
    },
  }));

  const flushIfDirty = useEffectEvent(() => {
    if (hasUnsavedChanges()) {
      void flush({ keepalive: true });
    }
  });
  useEffect(() => {
    callbacks.current.onStatusChange?.('saved');
  }, []);
  useEffect(() => {
    if (lifecycleFlush === false) {
      return;
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushIfDirty();
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const session = sessionRef.current;
      if (session.latest !== session.saved || session.inFlight) {
        flushIfDirty();
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const onPageHide = () => flushIfDirty();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      flushIfDirty();
    };
  }, [lifecycleFlush]);

  return (
    <>
      {conflict ? (
        <div className="notes-editor-notice" data-kind="conflict" role="alert">
          <span>The file on disk changed while you were editing.</span>
          <div>
            <button
              onClick={() => {
                const content = fromStorageContent(conflict.content);
                sessionRef.current.latest = content;
                replaceContent(content);
                clearConflict();
                setError(null);
                acceptDisk(conflict, content);
                setStatus('saved');
              }}
              type="button"
            >
              Use disk version
            </button>
            <button
              onClick={() => {
                clearConflict();
                setError(null);
                acceptDisk(conflict, fromStorageContent(conflict.content));
                void flush();
              }}
              type="button"
            >
              Keep my version
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <div className="notes-editor-notice" data-kind="error" role="alert">
          <span>{error}</span>
          <button onClick={() => void flush()} type="button">
            Retry
          </button>
        </div>
      ) : null}
      <EditorContent editor={editor} />
    </>
  );
}
