import { Dialog } from '@nkzw/design';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { displayPath, prefix, type AttachedFolder } from './attached.ts';
import type { MeetingDocument } from './content.ts';
import type { CreateDocumentKind, CreateDocumentRequest } from './documentApi.ts';
import { FilePath } from './FilePath.tsx';
import {
  basename,
  excerptMatches,
  fuzzyMatcher,
  palettePaths,
  rankedPaths,
} from './paletteSearch.ts';
import { FileIcon, preloadFile, type Navigation } from './ProjectFiles.tsx';
import { defaultWindowAppearance, type WindowAppearance } from './windowAppearance.ts';

type PaletteMode = 'browse' | 'complete-interview' | 'delete-document' | 'kind' | 'name';

const documentKinds: ReadonlyArray<{
  description: string;
  kind: CreateDocumentKind;
  label: string;
  marker: string;
}> = [
  {
    description: 'Create a Markdown file',
    kind: 'doc',
    label: 'Regular doc',
    marker: 'D',
  },
  {
    description: 'Start with the interview questionnaire',
    kind: 'interview',
    label: 'Interview',
    marker: 'I',
  },
  {
    description: 'Create a direct report profile',
    kind: 'report',
    label: 'Report',
    marker: 'R',
  },
  {
    description: 'Start a one-on-one note in People',
    kind: 'person',
    label: 'Person',
    marker: 'P',
  },
  {
    description: 'Prepare an agenda and follow-ups',
    kind: 'meeting',
    label: 'Meeting',
    marker: 'M',
  },
];

const getNamePlaceholder = (kind: CreateDocumentKind | null) =>
  kind === 'doc' || kind === 'meeting'
    ? 'Document title…'
    : kind === 'interview'
      ? 'Candidate name…'
      : 'Full name…';

function useProjectFiles(folders?: Array<AttachedFolder>) {
  const [files, setFiles] = useState<Array<string>>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!folders) {
      return;
    }
    let alive = true;
    void Promise.all([
      window.meetings!.listTextFiles!().catch((error) => {
        if (!folders.length) {
          throw error;
        }
        return [];
      }),
      ...folders.map(async (folder) => {
        const paths = await window.meetings!.listFolder!(folder.id).catch(() => []);
        return paths.map((path) => prefix(folder) + path);
      }),
    ]).then(
      (paths) => {
        if (alive) {
          setFiles(paths.flat());
        }
      },
      () => {
        if (alive) {
          setFiles([]);
          setError('Could not list project files.');
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [folders]);
  return { error, files };
}

export function DocumentPalette({
  activeDocument,
  documents,
  filesOnly = false,
  kinds,
  onClose,
  onCompleteInterview,
  onCreate,
  onDeleteDocument,
  onNavigate,
  onToggleAlwaysOnTop,
  onToggleTransparency,
  project,
  windowAppearance = defaultWindowAppearance,
}: {
  activeDocument: MeetingDocument | undefined;
  documents: ReadonlyArray<MeetingDocument>;
  filesOnly?: boolean;
  kinds?: Array<CreateDocumentKind>;
  onClose: () => void;
  onCompleteInterview: (path: string) => Promise<void>;
  onCreate: (request: CreateDocumentRequest) => Promise<void>;
  onDeleteDocument: (path: string) => Promise<void>;
  onNavigate: (path: string, match?: string) => void;
  onToggleAlwaysOnTop?: () => Promise<void>;
  onToggleTransparency?: () => Promise<void>;
  project?: Navigation;
  windowAppearance?: WindowAppearance;
}) {
  const [creationKind, setCreationKind] = useState<CreateDocumentKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [mode, setMode] = useState<PaletteMode>('browse');
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const projectWindow = window.meetings?.project;
  const { error: indexError, files } = useProjectFiles(project?.folders);
  const byPath = useMemo(() => new Map(documents.map((doc) => [doc.path, doc])), [documents]);
  const paths = useMemo(
    () => palettePaths(documents, filesOnly ? project?.tabs : undefined, files),
    [documents, filesOnly, project?.tabs, files],
  );
  const excerpts = useMemo(() => excerptMatches(byPath, query), [byPath, query]);
  const ranked = useMemo(
    () => rankedPaths(paths, query, byPath, project?.folders),
    [paths, query, byPath, project?.folders],
  );
  const results = [
    ...new Set([...ranked.slice(0, 80), ...excerpts.keys(), ...ranked.slice(80)]),
  ].slice(0, 100);
  const matches = fuzzyMatcher(query);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const showCreateAction =
    !filesOnly &&
    mode === 'browse' &&
    (!normalizedQuery || Number.isFinite(matches('create document new')));
  const destructiveMode =
    activeDocument?.group === 'Interviews' && (!kinds || kinds.includes('interview'))
      ? 'complete-interview'
      : 'delete-document';
  const destructiveSearchText =
    destructiveMode === 'complete-interview'
      ? 'complete interview delete'
      : 'delete document remove';
  const showDestructiveAction =
    Boolean(activeDocument) &&
    activeDocument?.hash !== 'cloud-only' &&
    !filesOnly &&
    mode === 'browse' &&
    (!normalizedQuery || Number.isFinite(matches(destructiveSearchText)));
  const windowActionStart = Number(showCreateAction) + Number(showDestructiveAction);
  const windowActions = [
    ...(onToggleTransparency
      ? [
          {
            active: windowAppearance.enabled,
            description: 'Clear Liquid Glass at 99% transparency',
            label: 'Transparency mode',
            marker: '◐',
            run: onToggleTransparency,
            search: 'transparency transparent clear glass opacity blur normal rendering visuals',
          },
        ]
      : []),
    ...(onToggleAlwaysOnTop
      ? [
          {
            active: windowAppearance.alwaysOnTop,
            description: 'Keep this window above other windows',
            label: 'Keep window on top',
            marker: '↑',
            run: onToggleAlwaysOnTop,
            search: 'always on top pin unpin floating',
          },
        ]
      : []),
  ].filter(
    ({ label, search }) =>
      !filesOnly &&
      mode === 'browse' &&
      (!normalizedQuery || Number.isFinite(matches(label)) || search.includes(normalizedQuery)),
  );
  const browseActionCount = windowActionStart + windowActions.length;
  const filteredKinds = documentKinds
    .filter(({ kind }) => !kinds || kinds.includes(kind))
    .filter(
      ({ description, label }) =>
        !normalizedQuery || `${label} ${description}`.toLocaleLowerCase().includes(normalizedQuery),
    );
  const itemCount =
    mode === 'browse'
      ? results.length + browseActionCount
      : mode === 'kind'
        ? filteredKinds.length
        : mode === 'name' && !query.trim()
          ? 0
          : 1;
  const clampedIndex = itemCount === 0 ? -1 : Math.min(selectedIndex, itemCount - 1);

  const highlighted = mode === 'browse' ? results[clampedIndex - browseActionCount] : undefined;
  useEffect(() => {
    preloadFile(highlighted, project?.active);
  }, [highlighted, project?.active]);
  const restoreEditorFocusRef = useRef(false);
  useEffect(
    () => () => {
      if (restoreEditorFocusRef.current && document.activeElement === document.body) {
        document
          .querySelector<HTMLElement>('.nkzw-markdown-content[contenteditable=true]')
          ?.focus({ preventScroll: true });
      }
    },
    [],
  );

  const runWindowAction = useCallback(
    async (run: () => Promise<void>) => {
      if (isCreating) {
        return;
      }
      setError(null);
      setIsCreating(true);
      try {
        await run();
        restoreEditorFocusRef.current = true;
        onClose();
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Could not update the window.');
        setIsCreating(false);
      }
    },
    [isCreating, onClose],
  );

  const resetStep = useCallback((nextMode: PaletteMode) => {
    itemRefs.current = [];
    setError(null);
    setMode(nextMode);
    setQuery('');
    setSelectedIndex(0);
  }, []);

  const navigateAndClose = useCallback(
    (path: string) => {
      onClose();
      const excerpt = excerpts.get(path);
      if (excerpt) {
        onNavigate(path, excerpt.match);
      } else if (project && (filesOnly || !byPath.has(path))) {
        project.open(path);
      } else {
        onNavigate(path);
      }
    },
    [byPath, excerpts, filesOnly, onClose, onNavigate, project],
  );

  const chooseKind = useCallback(
    (kind: CreateDocumentKind) => {
      setCreationKind(kind);
      resetStep('name');
    },
    [resetStep],
  );

  const createAndClose = useCallback(async () => {
    const title = query.trim();
    if (!creationKind || !title || isCreating) {
      return;
    }
    setError(null);
    setIsCreating(true);
    try {
      await onCreate({ kind: creationKind, title });
      onClose();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create document.');
      setIsCreating(false);
    }
  }, [creationKind, isCreating, onClose, onCreate, query]);

  const completeInterviewAndClose = useCallback(async () => {
    if (activeDocument?.group !== 'Interviews' || isCreating) {
      return;
    }
    setError(null);
    setIsCreating(true);
    try {
      await onCompleteInterview(activeDocument.path);
      onClose();
    } catch (completionError) {
      setError(
        completionError instanceof Error
          ? completionError.message
          : 'Could not complete interview.',
      );
      setIsCreating(false);
    }
  }, [activeDocument, isCreating, onClose, onCompleteInterview]);

  const deleteDocumentAndClose = useCallback(async () => {
    if (!activeDocument || isCreating) {
      return;
    }
    setError(null);
    setIsCreating(true);
    try {
      await onDeleteDocument(activeDocument.path);
      onClose();
    } catch (deletionError) {
      setError(
        deletionError instanceof Error ? deletionError.message : 'Could not delete document.',
      );
      setIsCreating(false);
    }
  }, [activeDocument, isCreating, onClose, onDeleteDocument]);

  const activateIndex = useCallback(
    (index: number) => {
      if (mode === 'browse') {
        if (showCreateAction && index === 0) {
          resetStep('kind');
          return;
        }
        const destructiveIndex = showCreateAction ? 1 : 0;
        if (showDestructiveAction && index === destructiveIndex) {
          resetStep(destructiveMode);
          return;
        }
        const windowAction = windowActions[index - windowActionStart];
        if (windowAction) {
          void runWindowAction(windowAction.run);
          return;
        }
        const path = results[index - browseActionCount];
        if (path) {
          navigateAndClose(path);
        }
        return;
      }
      if (mode === 'kind') {
        const documentKind = filteredKinds[index];
        if (documentKind) {
          chooseKind(documentKind.kind);
        }
        return;
      }
      if (mode === 'name' && index === 0) {
        void createAndClose();
      } else if (mode === 'complete-interview' && index === 0) {
        void completeInterviewAndClose();
      } else if (mode === 'delete-document' && index === 0) {
        void deleteDocumentAndClose();
      }
    },
    [
      chooseKind,
      browseActionCount,
      completeInterviewAndClose,
      createAndClose,
      deleteDocumentAndClose,
      destructiveMode,
      results,
      filteredKinds,
      mode,
      navigateAndClose,
      resetStep,
      showCreateAction,
      showDestructiveAction,
      windowActionStart,
      windowActions,
      runWindowAction,
    ],
  );

  const scrollIndexIntoView = useCallback((index: number) => {
    itemRefs.current[index]?.scrollIntoView({ block: 'nearest' });
  }, []);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === 'Backspace' && query === '' && mode !== 'browse') {
        event.preventDefault();
        if (mode === 'name') {
          setCreationKind(null);
          resetStep('kind');
        } else {
          resetStep('browse');
        }
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((current) => {
          const next = current + 1 >= itemCount ? 0 : current + 1;
          scrollIndexIntoView(next);
          return next;
        });
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((current) => {
          const next = current - 1 < 0 ? Math.max(itemCount - 1, 0) : current - 1;
          scrollIndexIntoView(next);
          return next;
        });
        return;
      }

      if (event.key === 'Enter' && clampedIndex >= 0) {
        event.preventDefault();
        activateIndex(clampedIndex);
      }
    },
    [activateIndex, clampedIndex, itemCount, mode, query, resetStep, scrollIndexIntoView],
  );

  const placeholder =
    mode === 'browse'
      ? filesOnly
        ? 'Find a file…'
        : 'Search commands and files…'
      : mode === 'kind'
        ? 'Choose a document type…'
        : mode === 'name'
          ? getNamePlaceholder(creationKind)
          : activeDocument
            ? `${mode === 'complete-interview' ? 'Complete' : 'Delete'} ${activeDocument.title}?`
            : '';

  return (
    <Dialog
      className="noteDialog document-palette"
      initialFocus={input}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      title="Quick open"
    >
      <input
        aria-controls="document-palette-results"
        aria-label={placeholder.replace('…', '')}
        autoComplete="off"
        className="document-palette-input"
        disabled={isCreating}
        onChange={(event) => {
          setError(null);
          setQuery(event.currentTarget.value);
          setSelectedIndex(0);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        readOnly={mode === 'complete-interview' || mode === 'delete-document'}
        ref={input}
        spellCheck={false}
        type="text"
        value={query}
      />
      <div className="document-palette-list" id="document-palette-results">
        {mode === 'browse' ? (
          <>
            {showCreateAction ? (
              <button
                className={`document-palette-item document-palette-create${clampedIndex === 0 ? ' selected' : ''}`}
                onClick={() => resetStep('kind')}
                onPointerEnter={() => setSelectedIndex(0)}
                ref={(element) => {
                  itemRefs.current[0] = element;
                }}
                type="button"
              >
                <span className="document-palette-marker">+</span>
                <span className="document-palette-copy">
                  <strong>Create document…</strong>
                  <span>Doc, interview, report, or person</span>
                </span>
                <span className="document-palette-group">New</span>
              </button>
            ) : null}
            {showDestructiveAction && activeDocument ? (
              <button
                className={`document-palette-item document-palette-danger${clampedIndex === (showCreateAction ? 1 : 0) ? ' selected' : ''}`}
                onClick={() => resetStep(destructiveMode)}
                onPointerEnter={() => setSelectedIndex(showCreateAction ? 1 : 0)}
                ref={(element) => {
                  itemRefs.current[showCreateAction ? 1 : 0] = element;
                }}
                type="button"
              >
                <span className="document-palette-marker">×</span>
                <span className="document-palette-copy">
                  <strong>
                    {destructiveMode === 'complete-interview'
                      ? 'Complete Interview'
                      : 'Delete document…'}
                  </strong>
                  <span className="deleteLocation">
                    Permanently delete <FilePath label path={activeDocument.path} />
                  </span>
                </span>
                <span className="document-palette-group">
                  {destructiveMode === 'complete-interview' ? 'Interview' : 'Delete'}
                </span>
              </button>
            ) : null}
            {windowActions.map((action, actionIndex) => {
              const index = windowActionStart + actionIndex;
              return (
                <button
                  aria-pressed={action.active}
                  className={`document-palette-item${clampedIndex === index ? ' selected' : ''}`}
                  disabled={isCreating}
                  key={action.label}
                  onClick={() => void runWindowAction(action.run)}
                  onPointerEnter={() => setSelectedIndex(index)}
                  ref={(element) => {
                    itemRefs.current[index] = element;
                  }}
                  type="button"
                >
                  <span className="document-palette-marker">{action.marker}</span>
                  <span className="document-palette-copy">
                    <strong>{action.label}</strong>
                    <span>{action.description}</span>
                  </span>
                  <span className="document-palette-group">{action.active ? 'On' : 'Off'}</span>
                </button>
              );
            })}
            {results.map((path, documentIndex) => {
              const document = byPath.get(path);
              const excerpt = excerpts.get(path);
              const location = displayPath(path, project?.folders ?? []);
              const index = documentIndex + browseActionCount;
              return (
                <button
                  className={`document-palette-item${index === clampedIndex ? ' selected' : ''}`}
                  key={path}
                  onClick={() => navigateAndClose(path)}
                  onPointerEnter={() => setSelectedIndex(index)}
                  ref={(element) => {
                    itemRefs.current[index] = element;
                  }}
                  type="button"
                >
                  <span className="document-palette-marker">
                    <FileIcon path={path} />
                  </span>
                  <span className="document-palette-copy">
                    <strong>{document && !projectWindow ? document.title : basename(path)}</strong>
                    {excerpt ? (
                      <span>
                        {excerpt.before}
                        <mark>{excerpt.match}</mark>
                        {excerpt.after}
                      </span>
                    ) : document?.cue && !projectWindow ? (
                      <span>{document.cue}</span>
                    ) : (
                      <FilePath label path={location} />
                    )}
                  </span>
                  {document && !projectWindow && (
                    <span className="document-palette-group">{document.group}</span>
                  )}
                </button>
              );
            })}
            {indexError && (
              <div className="document-palette-error" role="alert">
                {indexError}
              </div>
            )}
            {itemCount === 0 && !indexError && (
              <div className="document-palette-empty" role="status">
                {project
                  ? files
                    ? 'No matching files'
                    : 'Looking for files…'
                  : 'No matching documents'}
              </div>
            )}
          </>
        ) : mode === 'kind' ? (
          <>
            {filteredKinds.map((documentKind, index) => (
              <button
                className={`document-palette-item${index === clampedIndex ? ' selected' : ''}`}
                key={documentKind.kind}
                onClick={() => chooseKind(documentKind.kind)}
                onPointerEnter={() => setSelectedIndex(index)}
                ref={(element) => {
                  itemRefs.current[index] = element;
                }}
                type="button"
              >
                <span className="document-palette-marker">{documentKind.marker}</span>
                <span className="document-palette-copy">
                  <strong>{documentKind.label}</strong>
                  <span>{documentKind.description}</span>
                </span>
                <span className="document-palette-group">Type</span>
              </button>
            ))}
            {filteredKinds.length === 0 ? (
              <div className="document-palette-empty">No matching document types</div>
            ) : null}
          </>
        ) : mode === 'name' ? (
          query.trim() ? (
            <button
              className="document-palette-item document-palette-create selected"
              disabled={isCreating}
              onClick={() => void createAndClose()}
              ref={(element) => {
                itemRefs.current[0] = element;
              }}
              type="button"
            >
              <span className="document-palette-marker">+</span>
              <span className="document-palette-copy">
                <strong>{isCreating ? 'Creating…' : `Create “${query.trim()}”`}</strong>
                <span>{documentKinds.find(({ kind }) => kind === creationKind)?.description}</span>
              </span>
              <span className="document-palette-group">Create</span>
            </button>
          ) : (
            <div className="document-palette-empty">
              Type a title or name · Backspace to go back
            </div>
          )
        ) : activeDocument ? (
          <button
            className="document-palette-item document-palette-danger selected"
            disabled={isCreating}
            onClick={() =>
              void (mode === 'complete-interview'
                ? completeInterviewAndClose()
                : deleteDocumentAndClose())
            }
            ref={(element) => {
              itemRefs.current[0] = element;
            }}
            type="button"
          >
            <span className="document-palette-marker">×</span>
            <span className="document-palette-copy">
              <strong>
                {mode === 'complete-interview'
                  ? isCreating
                    ? 'Completing…'
                    : 'Complete Interview'
                  : isCreating
                    ? 'Deleting…'
                    : 'Delete document'}
              </strong>
              <span className="deleteLocation">
                Permanently delete <FilePath label path={activeDocument.path} />
              </span>
              {mode === 'delete-document' && documents.some((doc) => doc.hash === 'cloud-only') && (
                <span>Only downloaded notes can be checked for links.</span>
              )}
            </span>
            <span className="document-palette-group">Delete</span>
          </button>
        ) : null}
        {error ? (
          <div className="document-palette-error" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
