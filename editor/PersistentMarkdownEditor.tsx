import { MarkdownEditor, type MarkdownEditorHandle } from '@nkzw/design-editor';
import { CodeEditor } from '@nkzw/design-editor/code';
import { MarkdownSource } from '@nkzw/design-editor/source';
import type { Editor } from '@tiptap/core';
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react';
import { ConflictReview } from './ConflictReview.tsx';
import { EditorNotice, errorMessage, RetryButton } from './EditorNotice.tsx';
import { useMarkdownImages, type ImageOptions } from './MarkdownImages.tsx';
import { markdownLink } from './markdownLinks.ts';
import { matchesStorage, withFinalNewline } from './newline.ts';
export type EditorMode = 'Document' | 'Markdown' | 'Split';
export type MarkdownSaveStatus = 'conflict' | 'error' | 'saved' | 'saving' | 'unsaved';

export type MarkdownDocument = { content: string; id: string; version: string };

export type MarkdownPersistenceAdapter<Document extends MarkdownDocument> = {
  merge?: (base: string, mine: string, disk: string) => string | null;
  retryLater?: (error: unknown) => boolean;
  save: (request: {
    content: string;
    document: Document;
    keepalive: boolean;
  }) => Promise<{ document: Document; status: 'conflict' | 'saved' }>;
};

export type PersistentMarkdownEditorHandle<Document extends MarkdownDocument> = {
  applyExternalChange: (document: Document) => void;
  chooseImage: () => void;
  flush: (options?: { ensureNewline?: boolean; keepalive?: boolean }) => Promise<boolean>;
  focusEnd: () => void;
  getMarkdown: () => string;
  getVersion?: () => string | undefined;
  hasUnsavedChanges: () => boolean;
  insertMarkdown: (markdown: string) => void;
  setMarkdown: (markdown: string) => void;
};

type Props<Document extends MarkdownDocument> = ImageOptions & {
  adapter: MarkdownPersistenceAdapter<Document>;
  document: Document;
  lifecycleFlush?: boolean;
  mode?: EditorMode;
  onCheckpoint?: (content: string) => void;
  onDocumentChange?: (document: Document) => void;
  onLocalChange?: (content: string) => void;
  onNavigate?: (path: string) => void;
  onStatusChange?: (status: MarkdownSaveStatus) => void;
  readOnly?: boolean;
  ref?: Ref<PersistentMarkdownEditorHandle<Document>>;
  resolveLink?: (href: string) => string | null | Promise<string | null>;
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
  onCheckpoint,
  onDocumentChange,
  onLocalChange,
  onNavigate,
  onStatusChange,
  onUploadAsset,
  readOnly,
  ref,
  resolveImage,
  resolveLink,
  saveCopy,
  textFile,
}: Props<Document>) {
  const [initialContent] = useState(() => (openedDocument.id ? openedDocument.content : ''));
  const [value, replaceContent] = useState(initialContent);
  const editor = useRef<MarkdownEditorHandle>(null);
  const linkRequest = useRef(0);
  const [base, rememberBase] = useState(initialContent);
  const [conflict, setConflict] = useState<Document | null>(null);
  const [waiting, setWaiting] = useState(false);
  const deferred = useRef(false);
  const waitForUpdate = (next: boolean) => {
    deferred.current = next;
    setWaiting(next);
  };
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
    onCheckpoint,
    onDocumentChange,
    onLocalChange,
    onNavigate,
    onStatusChange,
    resolveLink,
  });
  useLayoutEffect(() => {
    callbacks.current = {
      adapter,
      onCheckpoint,
      onDocumentChange,
      onLocalChange,
      onNavigate,
      onStatusChange,
      resolveLink,
    };
  });

  const images = useMarkdownImages(
    { onUploadAsset, resolveImage },
    mode,
    !!readOnly || !!conflict || !!textFile,
  );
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
    return images.hasPending() || session.latest !== session.saved || session.inFlight !== null;
  };
  const acceptDisk = (document: Document, content: string) => {
    const session = sessionRef.current;
    session.document = document;
    session.saved = content;
    callbacks.current.onDocumentChange?.(document);
  };
  const showConflict = (document: Document) => {
    waitForUpdate(false);
    clearTimers();
    sessionRef.current.conflict = document;
    rememberBase(sessionRef.current.saved);
    setError(null);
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

  const mergeExternal = (document: Document) => {
    const session = sessionRef.current;
    if (
      session.conflict ||
      !session.document.id ||
      document.id !== session.document.id ||
      images.hasPending() ||
      session.latest === session.saved
    ) {
      return false;
    }
    const merged = callbacks.current.adapter.merge?.(
      session.saved,
      session.latest,
      document.content,
    );
    if (merged == null) {
      return false;
    }
    callbacks.current.onCheckpoint?.(session.latest);
    callbacks.current.onCheckpoint?.(document.content);
    waitForUpdate(false);
    session.latest = merged;
    replaceContent(merged);
    acceptDisk(document, document.content);
    // The next save must compare against the new disk version.
    if (merged !== document.content) {
      callbacks.current.onLocalChange?.(merged);
    }
    return true;
  };

  const flush = async ({ ensureNewline = false, keepalive = false } = {}) => {
    if (images.hasPending() && !(await images.wait())) {
      return false;
    }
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
          if (deferred.current) {
            waitForUpdate(false);
          }
          setError(null);
          setStatus('saved');
          return true;
        }

        const content = session.latest;
        const baseDocument = session.document;
        const saveWithKeepalive = session.keepalive;
        session.keepalive = false;
        session.inFlightContent = content;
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
            if (session.document.version !== baseDocument.version) {
              return true;
            }
            if (deferred.current) {
              waitForUpdate(false);
            }
            if (result.status === 'conflict' && stored === undefined) {
              if (mergeExternal(result.document)) {
                return true;
              }
              showConflict(result.document);
              return false;
            }
            // A watcher may have already observed a later disk version while
            // the write acknowledgment was in flight.
            acceptDisk(result.document, result.status === 'saved' ? content : (stored ?? content));
            return true;
          })
          .catch((error: unknown) => {
            if (session.conflict) {
              return false;
            }
            if (callbacks.current.adapter.retryLater?.(error)) {
              clearTimers();
              waitForUpdate(true);
              setError(null);
              setStatus('unsaved');
              return false;
            }
            waitForUpdate(false);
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
      if (deferred.current) {
        waitForUpdate(false);
      }
      clearTimers();
      setError(null);
      setStatus('saved');
      return;
    }
    setStatus('unsaved');
    if (deferred.current) {
      return;
    }
    const save = () => void flush();
    clearTimeout(session.timer);
    session.timer = setTimeout(save, 100);
    session.maxTimer ??= setTimeout(save, 250);
  };

  // CodeMirror applies remote edits as a range. Tiptap replaces the entire
  // document, so restore its selection after an external append.
  const afterAppend = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    afterAppend.current?.();
    afterAppend.current = null;
  }, [value]);
  useImperativeHandle(ref, () => ({
    applyExternalChange(document) {
      const session = sessionRef.current;
      if (document.version === session.document.version && !session.conflict) {
        return;
      }
      const content = document.content;
      const known = knownText(document.content);
      if (known !== undefined) {
        waitForUpdate(false);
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
        if (!session.inFlight && mergeExternal(document)) {
          void flush();
        } else {
          showConflict(document);
        }
      } else {
        callbacks.current.onCheckpoint?.(session.saved);
        if (content.startsWith(session.latest)) {
          const host = images.events.ref.current;
          const rich = host?.querySelector<HTMLElement & { editor?: Editor }>(
            '.ProseMirror',
          )?.editor;
          const scroll = host?.closest('.document-scroll');
          const top = scroll?.scrollTop;
          const selection = rich?.state.selection;
          afterAppend.current = () => {
            if (
              rich &&
              !rich.isDestroyed &&
              selection &&
              selection.to <= rich.state.doc.content.size &&
              session.latest === content
            ) {
              const { view } = rich;
              view.dispatch(
                view.state.tr.setSelection(selection.getBookmark().resolve(view.state.doc)),
              );
            }
            if (scroll && top != null) {
              scroll.scrollTop = top;
            }
          };
        }
        session.latest = content;
        replaceContent(content);
        acceptDisk(document, content);
        setError(null);
        setStatus('saved');
      }
    },
    chooseImage: images.chooseImage,
    flush,
    focusEnd() {
      if (!readOnly) {
        editor.current?.focus({ defaultSelection: 'rootEnd' });
      }
    },
    getMarkdown: () => sessionRef.current.latest,
    getVersion: () => sessionRef.current.document.version,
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

  const retryDeferred = useEffectEvent(() => {
    if (deferred.current && !document.hidden && !readOnly) {
      void flush();
    }
  });
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const resume = () => retryDeferred();
    const timer = window.setInterval(resume, 3000);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [waiting]);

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
        <ConflictReview
          base={base}
          disk={conflict.content}
          key={conflict.version}
          mine={value}
          onResolve={(merged) => {
            // A newer version may have arrived while a copy was being written.
            if (sessionRef.current.conflict !== conflict) {
              return;
            }
            callbacks.current.onCheckpoint?.(sessionRef.current.latest);
            callbacks.current.onCheckpoint?.(conflict.content);
            clearConflict();
            setError(null);
            if (merged === conflict.content) {
              sessionRef.current.latest = merged;
              replaceContent(merged);
              acceptDisk(conflict, merged);
              setStatus('saved');
              return;
            }
            acceptDisk(conflict, conflict.content);
            recordChange(merged);
            void flush();
          }}
          saveCopy={saveCopy}
        />
      ) : waiting ? (
        <EditorNotice kind="info" title="Waiting for the latest version from iCloud">
          Keep typing. Your changes will be checked against the incoming note.
        </EditorNotice>
      ) : error ? (
        <EditorNotice
          actions={
            <RetryButton
              action={async () => {
                await flush();
              }}
            />
          }
          title="Changes haven’t been saved"
        >
          {errorMessage(error)}
        </EditorNotice>
      ) : null}
      {textFile ? (
        <CodeEditor
          autoFocus
          filename={textFile}
          onBlur={props.onBlur}
          onChange={recordChange}
          readOnly={props.readOnly}
          value={value}
          variant="plain"
        />
      ) : (
        <div
          {...images.events}
          className={mode === 'Split' ? 'writing split' : 'writing'}
          onClickCapture={async (event) => {
            if (event.button !== 0 || !(event.metaKey || event.ctrlKey || props.readOnly)) {
              return;
            }
            const href = markdownLink(event, value);
            if (!href) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (typeof href !== 'string') {
              await images.openImage(href.image);
              return;
            }
            const request = ++linkRequest.current;
            if (/^(?:https?:\/\/|mailto:|tel:)/i.test(href)) {
              window.open(href, '_blank', 'noopener,noreferrer');
            } else if ((event.metaKey || event.ctrlKey) && !href.startsWith('#')) {
              const host = event.currentTarget;
              const destination = await resolveLink?.(href);
              if (destination && host.isConnected && request === linkRequest.current) {
                callbacks.current.onNavigate?.(destination);
              }
            }
          }}
          onMouseDownCapture={(event) => {
            if (event.button !== 0 || !(event.metaKey || event.ctrlKey)) {
              return;
            }
            // ProseMirror turns a modified press into a whole-block selection
            // before click. Keep both editors' selections intact during navigation.
            if ((event.target as Element).closest('.ProseMirror, .cm-content')) {
              event.preventDefault();
              event.stopPropagation();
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
      {images.controls}
    </>
  );
}
