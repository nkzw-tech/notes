import { MarkdownEditor, type MarkdownEditorHandle } from '@nkzw/design-editor';
import { MarkdownSource } from '@nkzw/design-editor/source';
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react';
import { ConflictReview } from './ConflictReview.tsx';
import { matchesStorage, withFinalNewline } from './draftRecovery.ts';
const CodeEditor = lazy(async () => ({
  default: (await import('@nkzw/design-editor/code')).CodeEditor,
}));
export type EditorMode = 'Document' | 'Markdown' | 'Split';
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
  flush: (options?: { ensureNewline?: boolean; keepalive?: boolean }) => Promise<boolean>;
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
  mode?: EditorMode;
  onDocumentChange?: (document: Document) => void;
  onLocalChange?: (content: string) => void;
  onNavigate?: (path: string) => void;
  onStatusChange?: (status: MarkdownSaveStatus) => void;
  readOnly?: boolean;
  ref?: Ref<PersistentMarkdownEditorHandle<Document>>;
  resolveLink?: (href: string) => string | null;
  saveCopy?: (content: string) => Promise<void>;
  textFile?: string;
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
  mode = 'Document',
  onDocumentChange,
  onLocalChange,
  onNavigate,
  onStatusChange,
  readOnly,
  ref,
  resolveLink,
  saveCopy,
  textFile,
}: Props<Document>) {
  const [initialContent] = useState(() => (openedDocument.id ? openedDocument.content : ''));
  const [value, replaceContent] = useState(initialContent);
  const editor = useRef<MarkdownEditorHandle>(null);
  const [base, rememberBase] = useState(initialContent);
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
    rememberBase(sessionRef.current.saved);
    setConflict(document);
    setStatus('conflict');
  };
  const clearConflict = () => {
    sessionRef.current.conflict = null;
    setConflict(null);
  };
  const knownText = (stored: string) => {
    const session = sessionRef.current;
    return [session.latest, session.saved, session.inFlightContent].find(
      (candidate): candidate is string => candidate !== null && matchesStorage(candidate, stored),
    );
  };

  const flush = async ({ ensureNewline = false, keepalive = false } = {}) => {
    const session = sessionRef.current;
    session.keepalive ||= keepalive;
    clearTimers();
    while (!session.conflict) {
      if (!session.inFlight) {
        if (
          session.latest === session.saved &&
          (!ensureNewline || session.document.content.endsWith('\n'))
        ) {
          // Reflect the saved newline on explicit save. Autosave must leave the
          // live buffer alone while the user is typing at the end of the file.
          if (
            ensureNewline &&
            (textFile || mode !== 'Document') &&
            session.document.id &&
            !session.latest.endsWith('\n') &&
            withFinalNewline(session.latest) === session.document.content
          ) {
            session.latest = session.saved = session.document.content;
            replaceContent(session.latest);
          }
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
          content: withFinalNewline(content),
          document: baseDocument,
          keepalive: saveWithKeepalive,
        };
        session.inFlight = callbacks.current.adapter
          .save(request)
          .then((result) => {
            const stored = knownText(result.document.content);
            if (session.conflict) {
              return false;
            }
            if (result.status === 'conflict' && stored === undefined) {
              showConflict(result.document);
              return false;
            }
            // A watcher may have already observed a later disk version while
            // the write acknowledgment was in flight.
            if (session.document.version === baseDocument.version) {
              acceptDisk(
                result.document,
                result.status === 'saved' ? content : (stored ?? content),
              );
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
    replaceContent(content);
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
    session.timer = setTimeout(save, 100);
    session.maxTimer ??= setTimeout(save, 250);
  };

  useImperativeHandle(ref, () => ({
    applyExternalChange(document) {
      const session = sessionRef.current;
      if (document.version === session.document.version && !session.conflict) {
        return;
      }
      const content = document.content;
      const known = knownText(document.content);
      if (known !== undefined) {
        clearConflict();
        acceptDisk(document, known);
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
      if (!readOnly) {
        editor.current?.focus({ defaultSelection: 'rootEnd' });
      }
    },
    getMarkdown: () => sessionRef.current.latest,
    hasUnsavedChanges,
    insertMarkdown(markdown) {
      if (!readOnly) {
        recordChange(sessionRef.current.latest + markdown);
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

  const props = {
    ariaLabel: 'Note',
    onBlur: () => {
      if (hasUnsavedChanges()) {
        void flush();
      }
    },
    onChange: recordChange,
    placeholder: openedDocument.id === '' ? 'Start writing…' : undefined,
    readOnly: readOnly || !!conflict,
    value,
    variant: 'plain' as const,
  };
  return (
    <>
      {conflict ? (
        <div className="notes-editor-notice" data-kind="conflict" role="alert">
          <span>The file on disk changed while you were editing.</span>
          <ConflictReview
            base={base}
            disk={conflict.content}
            key={conflict.version}
            mine={value}
            onResolve={(merged) => {
              clearConflict();
              setError(null);
              acceptDisk(conflict, conflict.content);
              recordChange(merged);
              void flush();
            }}
            saveCopy={saveCopy}
          />
          <div>
            <button
              onClick={() => {
                const content = conflict.content;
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
                acceptDisk(conflict, conflict.content);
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
      {textFile ? (
        <Suspense fallback={null}>
          <CodeEditor
            autoFocus
            filename={textFile}
            onBlur={props.onBlur}
            onChange={recordChange}
            readOnly={props.readOnly}
            value={value}
            variant="plain"
          />
        </Suspense>
      ) : (
        <div
          className={mode === 'Split' ? 'writing split' : 'writing'}
          onClickCapture={(event) => {
            const href = (event.target as Element).closest('a')?.getAttribute('href');
            if (!href) {
              return;
            }
            event.preventDefault();
            if (event.metaKey || event.ctrlKey) {
              const destination = resolveLink?.(href);
              if (destination) {
                onNavigate?.(destination);
              } else if (/^https?:\/\//i.test(href)) {
                window.open(href, '_blank', 'noopener,noreferrer');
              }
            }
          }}
        >
          {mode !== 'Markdown' && (
            <MarkdownEditor
              {...props}
              autoFocus={openedDocument.id === ''}
              ref={editor}
              toolbar={false}
            />
          )}
          {mode !== 'Document' && (
            <MarkdownSource
              {...props}
              ariaLabel={mode === 'Split' ? 'Markdown source' : 'Note'}
              autoFocus={openedDocument.id === '' && mode === 'Markdown'}
              headingMarkers="inline"
              ref={mode === 'Markdown' ? editor : undefined}
            />
          )}
        </div>
      )}
    </>
  );
}
