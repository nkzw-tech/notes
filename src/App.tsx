import { Button, DropdownMenu, SearchField, SegmentedControl } from '@nkzw/design';
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react/ClockCounterClockwise';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/MagnifyingGlass';
import { SquareSplitHorizontalIcon } from '@phosphor-icons/react/SquareSplitHorizontal';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
} from 'react';
import { flushSync } from 'react-dom';
import { FateClient } from 'react-fate';
import { EditorFeedback, EditorNotice, errorMessage } from '../editor/EditorNotice.tsx';
import { Actions } from './Actions.tsx';
import { AppleSurface } from './AppleSurface.tsx';
import { displayPath, folderFor, isAttached } from './attached.ts';
import { AttachedFolders } from './AttachedFolders.tsx';
import { CloudNotice, OfflineNotes, useCloud } from './Cloud.tsx';
import { usePreferenceSync } from './cloudPreferences.tsx';
import {
  applyStoredDocumentChanges,
  createMeetingDocument,
  createMeetingDocuments,
  replaceDocument,
  resolveMarkdownPath,
  type MeetingDocument,
  type StoredDocument,
} from './content.ts';
import { CoverImage, coverFor, discardCover } from './Covers.tsx';
import { reconcileDeletedDocumentNavigation } from './deletedDocumentState.ts';
import {
  completeInterview,
  createDocument,
  deleteDocument as deleteStoredDocument,
  loadWorkspace,
  manageFile,
  restoreDocument,
  subscribeToDocumentChanges,
  subscribeToWorkspaceMetadataChanges,
  type CreateDocumentRequest,
  type DocumentChangeEvent,
  type FolderDeletion,
  type WorkspaceSnapshot,
} from './documentApi.ts';
import { DocumentPalette } from './DocumentPalette.tsx';
import {
  clearRecoveryDraft,
  matchesStorage,
  withFinalNewline,
  readRecoveryDraft,
  textDraftStorage,
  type RecoveryDraft,
} from './draftRecovery.ts';
import EditableMarkdown, { type EditableMarkdownHandle } from './EditableMarkdown.tsx';
import { fileManagerLabel, FilePath } from './FilePath.tsx';
import { useFileUndo } from './FileUndo.tsx';
import { FindInFile } from './FindInFile.tsx';
import { Library, Tool, WorkspaceButton } from './Library.tsx';
import { FileStrip, TextFile, isMarkdown } from './ProjectFiles.tsx';
import { SidebarFiles } from './SidebarFiles.tsx';
import { bindSidebarSwipe } from './sidebarSwipe.ts';
import { isSidebarToggleShortcut } from './sidebarVisibility.ts';
import {
  createNotesClient,
  useNotesWindow,
  contentsKey,
  formatKey,
  paperToolsKey,
  readSwitch,
} from './state.ts';
import {
  CalendarBlank as IconCalendarBlank,
  CaretLeft as IconCaretLeft,
  DeviceTablet as IconDeviceTablet,
  DotsThree as IconDotsThree,
  FolderOpen as IconFolderOpen,
  FolderPlus,
  GearSix as IconGearSix,
  FileText as IconFileText,
  NotePencil as IconNotePencil,
  PushPin as IconPushPin,
  ShareNetwork as IconShareNetwork,
  SidebarSimple as IconSidebarSimple,
  SquaresFour as IconSquaresFour,
  X as IconX,
} from './symbols.ts';
import { applyTheme, readTheme, themeKey, type Theme } from './theme.ts';
import { useFileTabs } from './useFileTabs.ts';
import { useResizableSidebar } from './useResizableSidebar.ts';
import { defaultWindowAppearance, type WindowAppearance } from './windowAppearance.ts';
import {
  readLastNote,
  readWindowLayout,
  rememberLastNote,
  persistWindowLayout,
  textSizeRange,
  type CollapsibleGroup,
} from './windowLayout.ts';
import {
  creationKinds,
  labelFor,
  readPreferences,
  Setup,
  writePreferences,
  type Choose,
  type Preferences,
} from './Workspace.tsx';

// An empty path is never a valid file. The first edit claims a real name.
const blankNote: StoredDocument = { content: '\n', hash: '', mtimeMs: 0, path: '' };

const getPathFromHash = () =>
  window.location.hash === '#new'
    ? null
    : decodeURIComponent(window.location.hash.replace(/^#\/?/, ''));

const VersionHistory = lazy(() => import('./VersionHistory.tsx'));

const navigateTo = (path: string | null, replace = false) => {
  const hash = path === null ? '#new' : `#/${encodeURI(path)}`;
  if (replace) {
    window.history.replaceState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = hash;
  }
};

const normalizeSearchText = (value: string) => value.toLocaleLowerCase();

type AppProps = { initialLoadError?: string | null; initialWorkspace?: WorkspaceSnapshot };
function App({ initialLoadError = null, initialWorkspace }: AppProps) {
  const [initial] = useState(() => {
    const documents = initialWorkspace ? createMeetingDocuments(initialWorkspace.documents) : [];
    const draft = initialWorkspace && readRecoveryDraft();
    const root = initialWorkspace?.workspacePath ?? '';
    const file = window.meetings?.fileName;
    const mobileWorkspace = window.meetings?.isIOS && !file && !!root;
    let requested = getPathFromHash();
    if (mobileWorkspace) {
      if (requested === '') {
        requested = readLastNote(root);
      }
      // Never substitute an unrelated file for a missing note.
      if (!documents.some(({ path }) => path === requested)) {
        requested = null;
      }
    } else if (requested === '' && window.meetings?.project) {
      requested = documents.find(({ path }) => /^readme\.(md|markdown)$/i.test(path))?.path ?? '';
    }
    const activePath =
      draft &&
      documents.some(
        ({ content, path }) => path === draft.path && !matchesStorage(draft.content, content),
      )
        ? draft.path
        : requested === null || draft?.path === '' || (initialWorkspace && !documents.length)
          ? null
          : (documents.find(({ path }) => path === requested)?.path ??
            documents[0]?.path ??
            requested);
    const textPath = window.meetings?.readText
      ? (readRecoveryDraft(textDraftStorage)?.path ?? window.meetings.textPath ?? null)
      : null;
    const client = createNotesClient({
      attachments: window.meetings?.attachments ?? [],
      companion: Boolean(textPath && draft),
      tabs: window.meetings?.tabs ?? [],
      textPath,
      textSizeOffset: 0,
      ...readWindowLayout(root),
      activePath,
      adding: false,
      clipboardError: null,
      closeBlockedError: null,
      createdNote: { generation: 0, path: '' },
      deletedActivePath: null,
      documentPaletteScope: null,
      fileEdit: null,
      formatOnSave: readSwitch(formatKey, true),
      gate: Boolean(
        !mobileWorkspace &&
        !file &&
        !window.meetings?.attachments?.length &&
        !textPath &&
        !window.meetings?.explicitWorkspace &&
        location.hash !== '#new' &&
        sessionStorage.getItem('notes.enter') !== root &&
        (window.meetings?.workspaces?.length ?? 0) > 1 &&
        !draft,
      ),
      initialKind: 'doc',
      library: null,
      loadError: initialLoadError,
      mobileNavigationOpen: false,
      panel: null,
      paperTools: readSwitch(paperToolsKey),
      prefs: readPreferences(root),
      query: '',
      tableOfContents: readSwitch(contentsKey, true),
      theme: readTheme(),
      windowAppearance: window.meetings?.initialWindowAppearance ?? defaultWindowAppearance,
      workspaceMetadataError: null,
      workspacePath: initialWorkspace ? initialWorkspace.workspacePath : '',
      workspaceSelectionPending: false,
    });
    return { client, documents };
  });
  return (
    <FateClient client={initial.client}>
      <NotesWindow
        initialDocuments={initial.documents}
        initialLoadError={initialLoadError}
        initialWorkspace={initialWorkspace}
      />
    </FateClient>
  );
}
function NotesWindow({
  initialDocuments,
  initialLoadError,
  initialWorkspace,
}: AppProps & { initialDocuments: Array<MeetingDocument> }) {
  const [documents, setDocuments] = useState(initialDocuments);
  const [folders, setFolders] = useState(initialWorkspace?.folders ?? []);
  const [textPaths, setTextPaths] = useState(() => new Set(initialWorkspace?.textPaths));
  const [historyNote, setHistoryNote] = useState<{ current: string; path: string } | null>(null);
  const [changingFile, setChangingFile] = useState(false);
  const fileLock = useRef(false);
  const { actions: windowActions, state } = useNotesWindow();
  const {
    activePath,
    adding,
    attachments,
    clipboardError,
    closeBlockedError,
    companion,
    createdNote,
    deletedActivePath,
    documentPaletteScope,
    editorMode = 'Document',
    fileEdit,
    formatOnSave,
    gate,
    initialKind,
    library,
    loadError,
    mobileNavigationOpen,
    panel,
    paperTools,
    prefs,
    query,
    sectionExpanded,
    sidebarCollapsed,
    sidebarWidth,
    tableOfContents,
    textPath,
    textSizeOffset = 0,
    theme,
    windowAppearance,
    workspaceMetadataError,
    workspacePath,
    workspaceSelectionPending,
  } = state;
  const {
    add,
    adoptNote,
    browse,
    chooseKind,
    enter,
    setActivePath,
    setAttachments,
    setClipboardError,
    setCloseBlockedError,
    setCompanion,
    setDeletedActivePath,
    setDocumentPaletteScope,
    setEditorMode,
    setFileEdit,
    setFormatOnSave,
    setLoadError,
    setMobileNavigationOpen,
    setPaperTools,
    setPrefs,
    setQuery,
    setSectionExpanded,
    setSidebarCollapsed,
    setSidebarWidth,
    setTableOfContents,
    setTabs,
    setTextPath,
    setTextSizeOffset,
    setTheme,
    setWindowAppearance,
    setWorkspaceMetadataError,
    setWorkspacePath,
    setWorkspaceSelectionPending,
    show,
  } = windowActions;
  useLayoutEffect(() => {
    document.documentElement.dataset.notesTransparent = String(windowAppearance.enabled);
    return () => {
      delete document.documentElement.dataset.notesTransparent;
    };
  }, [windowAppearance.enabled]);
  useLayoutEffect(() => applyTheme(theme), [theme]);

  const updateWindowAppearance = useCallback(
    async (appearance: WindowAppearance) => {
      const update = window.meetings?.updateWindowAppearance;
      if (!update) {
        throw new Error('Window controls are not available.');
      }
      setWindowAppearance(await update(appearance));
    },
    [setWindowAppearance],
  );
  const fileName = window.meetings?.fileName;
  const root = workspacePath ?? '';
  const changeContents = (enabled: boolean) => {
    setTableOfContents(enabled);
    try {
      localStorage.setItem(contentsKey, String(enabled));
    } catch {
      setLoadError('Could not save the table of contents preference.');
    }
  };
  const changeFormat = (enabled: boolean) => {
    setFormatOnSave(enabled);
    try {
      localStorage.setItem(formatKey, String(enabled));
    } catch {
      setLoadError('Could not save the formatting preference.');
    }
  };
  const changeTheme = (theme: Theme) => {
    setTheme(theme);
    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      setLoadError('Could not save the theme preference.');
    }
  };
  const changePaperTools = (enabled: boolean) => {
    setPaperTools(enabled);
    try {
      localStorage.setItem(paperToolsKey, String(enabled));
    } catch {
      // Keep the choice for this session if storage is unavailable.
    }
  };
  useEffect(() => {
    function syncSettings(event: StorageEvent) {
      if (event.key === 'notes.settings:' + root || event.key === null) {
        const {
          accent,
          browseBy,
          cloudBase,
          covers,
          fileDetails,
          folderColors,
          organized,
          pins,
          tools,
        } = readPreferences(root);
        setPrefs((current) => ({
          ...current,
          accent,
          browseBy,
          cloudBase,
          covers,
          fileDetails,
          folderColors,
          organized,
          pins,
          tools,
        }));
      }
      if (event.key === contentsKey || event.key === null) {
        setTableOfContents(readSwitch(contentsKey, true));
      }
      if (event.key === formatKey || event.key === null) {
        setFormatOnSave(readSwitch(formatKey, true));
      }
      if (event.key === themeKey || event.key === null) {
        setTheme(readTheme());
      }
      if (event.key === paperToolsKey || event.key === null) {
        const enabled = readSwitch(paperToolsKey);
        setPaperTools(enabled);
        if (!enabled) {
          show((current) =>
            current === 'reMarkable' || current === 'Annotations' ? null : current,
          );
        }
      }
    }
    window.addEventListener('storage', syncSettings);
    return () => window.removeEventListener('storage', syncSettings);
  }, [root, setPrefs, show, setTableOfContents, setFormatOnSave, setPaperTools, setTheme]);
  const name = labelFor(root, prefs);
  useEffect(() => {
    if (fileName) {
      document.title = fileName;
    }
  }, [fileName]);
  const update = (changes: Partial<Preferences>) => {
    const next = { ...prefs, ...changes };
    setPrefs(next);
    try {
      writePreferences(root, next);
      // Drop the previous image only after its replacement is durable.
      if (changes.covers) {
        const retained = new Set(Object.values(changes.covers));
        for (const cover of Object.values(prefs.covers)) {
          if (typeof cover === 'string' && !retained.has(cover)) {
            void discardCover(cover).catch(() => setLoadError('Could not remove the local cover.'));
          }
        }
      }
    } catch {
      setLoadError('Could not save workspace settings.');
    }
  };
  const togglePin = (path: string) =>
    update({
      pins: prefs.pins.includes(path)
        ? prefs.pins.filter((p) => p !== path)
        : [...prefs.pins, path],
    });
  const preferenceSync = usePreferenceSync(root, prefs, update);
  useLayoutEffect(() => {
    document.documentElement.dataset.nkzwAccent = prefs.accent;
  }, [prefs.accent]);
  useLayoutEffect(() => {
    if (root && sessionStorage.getItem('notes.enter') === root) {
      sessionStorage.removeItem('notes.enter');
    }
  }, [root]);
  const [orphanedRecoveryDraft, setOrphanedRecoveryDraft] = useState<RecoveryDraft | null>(() => {
    const draft = initialWorkspace && readRecoveryDraft();
    return initialWorkspace &&
      draft?.path &&
      !initialWorkspace.documents.some(({ path }) => path === draft.path)
      ? draft
      : null;
  });
  const activePathRef = useRef(activePath);
  const documentsRef = useRef(documents);
  const latestSave = useRef<StoredDocument | null>(null);
  const editorRef = useRef<EditableMarkdownHandle>(null);
  const initialDocumentChangesRef = useRef(new Map<string, DocumentChangeEvent>());
  const initialLoadPendingRef = useRef(!initialWorkspace && !initialLoadError);
  const intentionalDocumentDeletionsRef = useRef(new Set<string>());
  const metadataRevisionRef = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const resizeSidebar = useResizableSidebar(setSidebarWidth);

  const documentByPath = useMemo(
    () => new Map(documents.map((document) => [document.path, document])),
    [documents],
  );
  const activeDocument =
    activePath === null
      ? undefined
      : (documentByPath.get(activePath) ??
        // A renamed file may already be in the new snapshot while navigation is updating.
        documentByPath.get(getPathFromHash() ?? '') ??
        documents[0]);
  // Keep the editor mounted across the first write, including its selection,
  // undo history and any newer text queued while the file was being created.
  const editorDocument =
    activeDocument ?? (!textPath && !fileName && !orphanedRecoveryDraft ? blankNote : undefined);
  const editorKey = activeDocument
    ? activeDocument.path === createdNote.path
      ? createdNote.generation
      : activeDocument.path
    : createdNote.generation + 1;
  const cloudOnly = activeDocument?.hash === 'cloud-only';
  const cloud = useCloud(activeDocument?.path ?? '', cloudOnly);
  const { closeFolder, flushText, nav, openedFile, recordTab, switchFile, text } = useFileTabs(
    documents,
    activeDocument?.path ?? '',
    prefs.pins,
    editorRef,
    navigateTo,
  );
  const solo = !!fileName && !attachments.length;
  const supportsFiles = Boolean(window.meetings?.listTextFiles && !solo);
  const activeFolder =
    textPath && isMarkdown(textPath) ? folderFor(textPath, attachments) : undefined;
  useEffect(
    () =>
      window.meetings?.onFolders?.(({ error, folders, reveal }) => {
        if (error) {
          setLoadError(error);
        }
        if (folders) {
          setAttachments(folders);
        }
        if (reveal) {
          enter(false);
          setQuery('');
          setLoadError(null);
          browse(null);
          requestAnimationFrame(() => {
            const sections = document.querySelectorAll('.navigation [data-attachment]');
            sections
              .item(sections.length - 1)
              ?.firstElementChild?.scrollIntoView({ block: 'nearest' });
          });
          setDocumentPaletteScope(null);
          setSidebarCollapsed(false);
          if (window.matchMedia('(max-width: 780px)').matches) {
            setMobileNavigationOpen(true);
          }
        }
      }),
    [
      setAttachments,
      setLoadError,
      setSidebarCollapsed,
      setMobileNavigationOpen,
      setQuery,
      browse,
      setDocumentPaletteScope,
      enter,
    ],
  );
  const { abandonedPath: abandonedDeletedPath, activeDeletedPath } =
    reconcileDeletedDocumentNavigation(deletedActivePath, activePath);

  useEffect(() => {
    const subscribe = window.meetings?.onEditorTextSize;
    if (!subscribe) {
      return;
    }
    const adjust = (step: -1 | 0 | 1) =>
      setTextSizeOffset((current) =>
        step === 0
          ? 0
          : Math.max(textSizeRange.min, Math.min(textSizeRange.max, (current ?? 0) + step)),
      );
    const unsubscribe = subscribe(adjust);
    // Also accept the unshifted equals key and alternate keyboard layouts.
    function onKeyDown(event: KeyboardEvent) {
      if ((event.target as Element | null)?.closest?.('.shortcut-field')) {
        return;
      }
      const shortcut =
        document.documentElement.dataset.meetingsPlatform === 'darwin'
          ? event.metaKey
          : event.ctrlKey;
      const { key } = event;
      if (!shortcut || event.altKey || event.isComposing || !['+', '=', '-', '0'].includes(key)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      adjust(key === '0' ? 0 : key === '-' ? -1 : 1);
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      unsubscribe();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [setTextSizeOffset]);

  useLayoutEffect(() => {
    persistWindowLayout(
      { editorMode, sectionExpanded, sidebarCollapsed, sidebarWidth, textSizeOffset },
      activePath === null ? null : activeDocument?.path,
      supportsFiles ? { tabs: nav.tabs, textPath } : undefined,
    );
  }, [
    editorMode,
    sidebarCollapsed,
    sidebarWidth,
    textSizeOffset,
    sectionExpanded,
    activeDocument?.path,
    activePath,
    supportsFiles,
    nav.tabs,
    textPath,
  ]);

  useLayoutEffect(() => {
    if (!window.meetings?.isIOS || fileName || !root) {
      return;
    }
    if (activePath && activeDocument?.path === activePath) {
      rememberLastNote(root, activePath);
    } else if (activePath === null && location.hash === '#new') {
      rememberLastNote(root, null);
    }
  }, [root, fileName, activePath, activeDocument?.path]);

  const blockSwipe = !!panel || adding || !!documentPaletteScope || changingFile || !!fileEdit;
  const sidebarSwipe = useCallback(
    (shell: HTMLDivElement | null) =>
      shell
        ? bindSidebarSwipe(shell, mobileNavigationOpen, setMobileNavigationOpen, blockSwipe)
        : undefined,
    [blockSwipe, mobileNavigationOpen, setMobileNavigationOpen],
  );
  useEffect(() => {
    if (!mobileNavigationOpen) {
      return;
    }
    const media = window.matchMedia('(max-width: 780px)');
    const close = () => setMobileNavigationOpen(false);
    media.addEventListener?.('change', close);
    return () => media.removeEventListener?.('change', close);
  }, [mobileNavigationOpen, setMobileNavigationOpen]);

  const toggleSidebar = useCallback(() => {
    if (window.matchMedia('(max-width: 780px)').matches) {
      setMobileNavigationOpen((current) => !current);
    } else {
      setSidebarCollapsed((current) => !current);
    }
  }, [setSidebarCollapsed, setMobileNavigationOpen]);

  const filteredDocuments = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query.trim());
    if (!normalizedQuery) {
      return documents;
    }

    return documents.filter((document) =>
      normalizeSearchText(
        `${document.path}\n${document.title}\n${document.cue ?? ''}\n${document.content}`,
      ).includes(normalizedQuery),
    );
  }, [documents, query]);

  const navigateAfterDocumentDeletion = useCallback((path: string) => {
    const fallback = documentsRef.current.find((document) => document.path !== path);
    navigateTo(fallback?.path ?? null);
  }, []);

  useEffect(() => {
    if (initialLoadError) {
      return;
    }
    if (initialWorkspace) {
      const recoveryDraft = readRecoveryDraft();
      if (recoveryDraft) {
        const diskDocument = initialWorkspace.documents.find(
          ({ path }) => path === recoveryDraft.path,
        );
        if (diskDocument && matchesStorage(recoveryDraft.content, diskDocument.content)) {
          clearRecoveryDraft(recoveryDraft.path);
        }
      }
      if (activePathRef.current && getPathFromHash() !== activePathRef.current) {
        navigateTo(activePathRef.current, true);
      }
      return;
    }
    let cancelled = false;
    const metadataRevision = metadataRevisionRef.current;
    void loadWorkspace()
      .then((workspace) => {
        if (cancelled) {
          return;
        }
        if (metadataRevision === metadataRevisionRef.current) {
          setFolders(workspace.folders ?? []);
          setTextPaths(new Set(workspace.textPaths));
        }
        setWorkspacePath(workspace.workspacePath);
        setPrefs(readPreferences(workspace.workspacePath ?? ''));
        const storedDocuments = applyStoredDocumentChanges(
          workspace.documents,
          initialDocumentChangesRef.current.values(),
        );
        initialLoadPendingRef.current = false;
        initialDocumentChangesRef.current.clear();
        setDocuments(createMeetingDocuments(storedDocuments));
        const recoveryDraft = readRecoveryDraft();
        if (!storedDocuments.length && !recoveryDraft) {
          setActivePath(null);
        }
        if (recoveryDraft) {
          const diskDocument = storedDocuments.find(({ path }) => path === recoveryDraft.path);
          if (recoveryDraft.path === '') {
            setActivePath(null);
          } else if (!diskDocument) {
            setOrphanedRecoveryDraft(recoveryDraft);
          } else if (matchesStorage(recoveryDraft.content, diskDocument.content)) {
            clearRecoveryDraft(recoveryDraft.path);
          } else if (activePathRef.current !== recoveryDraft.path) {
            navigateTo(recoveryDraft.path, true);
          }
        }
        setLoadError(null);
      })
      .catch((error: unknown) => {
        initialLoadPendingRef.current = false;
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Failed to load documents.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [setActivePath, setWorkspacePath, setLoadError, setPrefs, initialLoadError, initialWorkspace]);

  useEffect(() => {
    if ((!textPath && workspacePath !== '') || loadError) {
      window.meetings?.rendererReady?.();
    }
  }, [workspacePath, loadError, textPath]);

  useEffect(() => {
    if (!window.meetings) {
      return;
    }
    return window.meetings.onCloseBlocked(setCloseBlockedError);
  }, [setCloseBlockedError]);

  const handleChooseWorkspace = useCallback(
    async (options?: Parameters<Choose>[0], settings?: Preferences) => {
      if (options?.path && options.path === workspacePath) {
        enter(false);
        return;
      }
      if (!window.meetings || workspaceSelectionPending) {
        return;
      }
      if (orphanedRecoveryDraft) {
        setLoadError('Restore or discard the recovered text before switching workspaces.');
        return;
      }
      const canNavigate =
        (await flushText()) && (await (editorRef.current?.flush() ?? Promise.resolve(true)));
      if (!canNavigate) {
        setLoadError('Resolve the current save issue before switching workspaces.');
        return;
      }
      setWorkspaceSelectionPending(true);
      setLoadError(null);
      try {
        const result = await window.meetings.chooseWorkspace(options);
        if (!result.canceled) {
          try {
            if (settings) {
              writePreferences(result.workspacePath, settings);
            }
            sessionStorage.setItem('notes.enter', result.workspacePath);
          } finally {
            window.history.replaceState(null, '', location.pathname + location.search);
            window.location.reload();
          }
        }
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : 'Failed to open the workspace.');
      } finally {
        setWorkspaceSelectionPending(false);
      }
    },
    [
      setWorkspaceSelectionPending,
      flushText,
      enter,
      setLoadError,
      orphanedRecoveryDraft,
      workspaceSelectionPending,
      workspacePath,
    ],
  );

  useEffect(() => {
    if (!orphanedRecoveryDraft) {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
      window.meetings?.cancelClose?.();
      setCloseBlockedError('Restore or discard the recovered text before closing this window.');
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [setCloseBlockedError, orphanedRecoveryDraft]);

  useEffect(() => {
    if (!window.meetings) {
      return;
    }
    return window.meetings.onChooseWorkspaceRequested(() => {
      show(null);
      setDocumentPaletteScope(null);
      if (workspacePath && !gate) {
        add(true);
      }
    });
  }, [show, setDocumentPaletteScope, add, workspacePath, gate]);

  useEffect(() => {
    const onDocumentChange = (change: DocumentChangeEvent) => {
      if (initialLoadPendingRef.current) {
        initialDocumentChangesRef.current.set(change.path, change);
      }
      if (change.deleted) {
        // The deletion command owns closing or navigating after its disk operation finishes.
        if (intentionalDocumentDeletionsRef.current.has(change.path)) {
          return;
        }
        if (change.path === activePathRef.current) {
          setDeletedActivePath(change.path);
          return;
        }
        setDocuments((current) => current.filter((document) => document.path !== change.path));
        return;
      }

      if (change.path === activePathRef.current && editorRef.current) {
        setDeletedActivePath(null);
        // A provider eviction carries no text. Keep the open editor and its draft intact.
        if (change.document.hash !== 'cloud-only') {
          editorRef.current.applyExternalChange(change.document);
        }
        return;
      }

      setDocuments((current) => replaceDocument(current, change.document));
    };

    return subscribeToDocumentChanges(onDocumentChange);
  }, [setDeletedActivePath]);

  useEffect(
    () =>
      subscribeToWorkspaceMetadataChanges((change) => {
        metadataRevisionRef.current += 1;
        if (!change.metadata) {
          setWorkspaceMetadataError(change.error ?? 'Failed to load workspace metadata.');
          return;
        }

        setFolders(change.metadata.folders);
        setTextPaths(new Set(change.metadata.textPaths));
        setWorkspaceMetadataError(change.error ?? null);
      }),
    [setWorkspaceMetadataError],
  );

  useEffect(() => {
    documentsRef.current = documents;
    latestSave.current = null;
  }, [documents]);

  useEffect(() => {
    activePathRef.current = activePath;
  }, [activePath]);

  useEffect(() => {
    if (!abandonedDeletedPath) {
      return;
    }
    // Keep a deleted document's draft until navigation has moved away from it.
    // eslint-disable-next-line react/set-state-in-effect
    setDocuments((current) => current.filter((document) => document.path !== abandonedDeletedPath));
    setDeletedActivePath((current) => (current === abandonedDeletedPath ? null : current));
  }, [setDeletedActivePath, abandonedDeletedPath]);

  useEffect(() => {
    const updatePath = () => {
      const path = getPathFromHash();
      setActivePath(path);
      setDocumentPaletteScope(null);
      setMobileNavigationOpen(false);
    };

    window.addEventListener('hashchange', updatePath);
    return () => window.removeEventListener('hashchange', updatePath);
  }, [setDocumentPaletteScope, setActivePath, setMobileNavigationOpen]);

  useEffect(() => {
    if (!activeDocument) {
      return;
    }
    if (activeDocument.path !== activePath && getPathFromHash() !== activeDocument.path) {
      navigateTo(activeDocument.path, true);
    }
  }, [activeDocument, activePath]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (panel || adding || gate || document.querySelector('.conflictReview[role="dialog"]')) {
        return;
      }
      if (documentPaletteScope && event.key === 'Escape') {
        return;
      }
      if (library && !mobileNavigationOpen && event.key === 'Escape') {
        browse(null);
        return;
      }
      const commandKey = event.metaKey || event.ctrlKey;
      const key = event.key.toLocaleLowerCase();

      const target = event.target as HTMLElement | null;
      const editing =
        commandKey && target?.closest?.('.writing .nkzw-markdown-content, .writing .cm-content');
      if (editing && !event.altKey) {
        // Let the editor handle strikethrough and format a selection before app shortcuts.
        if (event.shiftKey && key === 's') {
          return;
        }
        if ((!event.shiftKey && key === 'k') || (event.shiftKey && key === 'b')) {
          const selection = window.getSelection();
          if (
            selection &&
            editing.contains(selection.anchorNode) &&
            editing.contains(selection.focusNode) &&
            selection.toString().trim()
          ) {
            return;
          }
        }
      }

      if (commandKey && key === 's') {
        event.preventDefault();
        event.stopPropagation();
        const focusedEditor =
          textPath && (!target?.closest('.writing') || target.closest('.textPane'))
            ? text.current
            : editorRef.current;
        if (formatOnSave && !window.meetings?.isIOS) {
          void focusedEditor?.formatAndSave();
        } else {
          void focusedEditor?.flush({ ensureNewline: true });
        }
        return;
      }

      if (commandKey && event.shiftKey && !event.altKey && key === 'c' && !documentPaletteScope) {
        const markdown = (textPath ? text : editorRef).current?.getMarkdown();
        if (markdown === null || markdown === undefined) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const copy =
          window.meetings?.copyMarkdown?.(markdown) ?? navigator.clipboard?.writeText(markdown);
        if (copy) {
          void copy
            .then(() => setClipboardError(null))
            .catch(() => {
              setClipboardError('Could not copy Markdown to the clipboard.');
            });
        } else {
          setClipboardError('Clipboard access is unavailable.');
        }
        return;
      }

      if (commandKey && key === ',' && workspacePath && !documentPaletteScope) {
        event.preventDefault();
        show('Settings');
        return;
      }

      if (solo || (fileName && key === 'k')) {
        return;
      }
      if (
        commandKey &&
        event.shiftKey &&
        !event.altKey &&
        key === 'f' &&
        !documentPaletteScope &&
        !library
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (window.matchMedia('(max-width: 780px)').matches) {
          setMobileNavigationOpen(true);
        } else {
          setSidebarCollapsed(false);
        }
        requestAnimationFrame(() => {
          if (window.meetings?.surface) {
            window.meetings.surface('files', { focusSearch: true });
            return;
          }
          searchRef.current?.focus();
          searchRef.current?.select();
        });
        return;
      }
      if (isSidebarToggleShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        toggleSidebar();
        return;
      }

      if (commandKey && !event.altKey && !event.shiftKey && (key === 'k' || key === 'p')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setMobileNavigationOpen(false);
        const scope = key === 'p' ? 'files' : 'all';
        setDocumentPaletteScope((current) => (current === scope ? null : scope));
        return;
      }

      const editorHasFocus = Boolean(
        target?.isContentEditable ||
        target?.closest?.('.nkzw-markdown-content,.cm-content, input, textarea, select'),
      );

      if (event.key === 'Escape' && !target?.closest?.('.fileNameEdit, [role="menu"]')) {
        setMobileNavigationOpen(false);
        if (!editorHasFocus) {
          searchRef.current?.blur();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [
    browse,
    setClipboardError,
    show,
    setDocumentPaletteScope,
    setMobileNavigationOpen,
    documentPaletteScope,
    toggleSidebar,
    setSidebarCollapsed,
    adding,
    gate,
    library,
    mobileNavigationOpen,
    panel,
    solo,
    fileName,
    workspacePath,
    formatOnSave,
    text,
    textPath,
  ]);

  const handleStoredChange = (storedDocument: StoredDocument) => {
    // A save can finish in the same turn that an inline rename flushes the editor.
    latestSave.current = storedDocument;
    if (!activeDocument) {
      flushSync(() => {
        setDocuments((current) => replaceDocument(current, storedDocument));
      });
      // This is still the same editor. Preserve any open picker or sidebar.
      window.history.replaceState(null, '', '#/' + encodeURI(storedDocument.path));
      adoptNote(storedDocument.path, createdNote.generation + 1);
      if (supportsFiles) {
        recordTab(storedDocument.path);
      }
      return;
    }
    setDocuments((current) => replaceDocument(current, storedDocument));
  };

  const handleLocalChange = (path: string, content: string) => {
    setDocuments((current) => {
      const existing = current.find((document) => document.path === path);
      if (!existing) {
        return current;
      }
      return replaceDocument(current, {
        content,
        hash: existing.hash,
        mtimeMs: existing.mtimeMs,
        path,
      });
    });
  };

  const handleSectionExpandedChange = (group: CollapsibleGroup, expanded: boolean) => {
    setSectionExpanded((current) => {
      if (current[group] === expanded) {
        return current;
      }
      return { ...current, [group]: expanded };
    });
  };

  const handleNavigate = useCallback(
    async (path: string) => {
      if (supportsFiles) {
        await switchFile(path);
        return;
      }
      browse(null);
      show(null);
      if (path === activePathRef.current) {
        setMobileNavigationOpen(false);
        return;
      }

      const canNavigate = await (editorRef.current?.flush() ?? Promise.resolve(true));
      if (canNavigate) {
        navigateTo(path);
      }
    },
    [show, browse, setMobileNavigationOpen, supportsFiles, switchFile],
  );

  const handleCreateDocument = async (request: CreateDocumentRequest) => {
    const canNavigate =
      (await flushText()) && (await (editorRef.current?.flush() ?? Promise.resolve(true)));
    if (!canNavigate) {
      throw new Error('Resolve the current save issue before creating another document.');
    }
    const storedDocument = await createDocument({ ...request, organized: prefs.organized });
    setDocuments((current) => replaceDocument(current, storedDocument));
    setDeletedActivePath(null);
    browse(null);
    show(null);
    if (supportsFiles) {
      recordTab(storedDocument.path);
    }
    setTextPath(null);
    navigateTo(storedDocument.path);
  };

  const documentHash = (path: string) => {
    const doc = documentsRef.current.find((doc) => doc.path === path);
    if (!doc) {
      throw new Error('This file is no longer available.');
    }
    return latestSave.current?.path === path ? latestSave.current.hash : doc.hash;
  };

  const captureStatus = useEffectEvent((path: string): 'clean' | 'dirty' | 'blocked' => {
    if (fileLock.current || orphanedRecoveryDraft?.path === path || activeDeletedPath === path) {
      return 'blocked';
    }
    if (textPath === path && text.current?.hasUnsavedChanges()) {
      return 'dirty';
    }
    if (readRecoveryDraft(textDraftStorage)?.path === path) {
      return 'blocked';
    }
    if (activePathRef.current === path && editorRef.current?.hasUnsavedChanges()) {
      return 'dirty';
    }
    return readRecoveryDraft()?.path === path ? 'blocked' : 'clean';
  });
  const activeCapturePath = useEffectEvent((isText: boolean) =>
    isText ? textPath : activePathRef.current,
  );
  const flushCapture = useEffectEvent(async (path: string) => {
    if (captureStatus(path) !== 'dirty') {
      return false;
    }
    const ref = textPath === path ? text : editorRef;
    const editor = ref.current;
    if (
      !editor ||
      !(await editor.flush()) ||
      activeCapturePath(ref === text) !== path ||
      captureStatus(path) !== 'clean'
    ) {
      return false;
    }
    return ref.current?.getVersion?.() ?? false;
  });
  useEffect(() => {
    const prepare = window.meetings?.onCapturePrepare?.(async (path) => captureStatus(path));
    const flush = window.meetings?.onCaptureFlush?.(flushCapture);
    return () => {
      prepare?.();
      flush?.();
    };
  }, []);

  const changeFiles = async (action: () => Promise<void>) => {
    if (fileLock.current) {
      throw new Error('Wait for the current file change to finish.');
    }
    fileLock.current = true;
    setChangingFile(true);
    try {
      if (
        !(await flushText()) ||
        !(await (editorRef.current?.flush() ?? true)) ||
        editorRef.current?.hasUnsavedChanges()
      ) {
        throw new Error('Resolve the current save issue before changing files.');
      }
      await action();
    } finally {
      fileLock.current = false;
      setChangingFile(false);
    }
  };

  const revealSidebar = () => {
    browse(null);
    show(null);
    setQuery('');
    if (window.matchMedia('(max-width: 780px)').matches) {
      setMobileNavigationOpen(true);
    } else {
      setSidebarCollapsed(false);
    }
  };

  const createBlank = (folder: string) =>
    changeFiles(async () => {
      const result = await manageFile({ folder, type: 'create' });
      if (!('document' in result)) {
        throw new Error('Could not create the note.');
      }
      const { document } = result;
      // A newly allocated name can have belonged to an earlier, renamed draft.
      if (latestSave.current?.path === document.path) {
        latestSave.current = null;
      }
      intentionalDocumentDeletionsRef.current.delete(document.path);
      setLoadError(null);
      // Commit the disk snapshot and Fate navigation together. Otherwise a missing
      // route briefly falls back to the first file while React still has the old list.
      flushSync(() => {
        setDocuments((current) => replaceDocument(current, document));
        setDeletedActivePath(null);
        if (supportsFiles) {
          recordTab(document.path);
        }
        setTextPath(null);
        navigateTo(document.path, true);
        revealSidebar();
        setFileEdit({ path: document.path });
      });
    });
  const createFolder = (folder: string) => {
    revealSidebar();
    if (prefs.browseBy === 'recent') {
      update({ browseBy: 'tree' });
    }
    setFileEdit({ folder });
  };
  const commitFolder = async (folder: string, name: string) => {
    const result = await manageFile({ folder, name, type: 'folder' });
    if ('folder' in result) {
      setFolders((current) => [...new Set([...current, result.folder])]);
    }
  };

  const applyFolderRename = (from: string, to: string, remote = false) => {
    const inside = (path: string) => path.startsWith(from + '/');
    const move = (path: string) =>
      path === from || inside(path) ? to + path.slice(from.length) : path;
    const moveKeys = <T,>(values: Record<string, T>) =>
      Object.fromEntries(Object.entries(values).map(([path, value]) => [move(path), value]));
    if (!remote) {
      update({
        covers: moveKeys(prefs.covers),
        folderColors: moveKeys(prefs.folderColors),
        pins: prefs.pins.map(move),
      });
    }
    const active = activePathRef.current;
    // Keep a live draft in a second window mounted if it hasn't saved yet.
    const pendingNote =
      remote && active && inside(active) && editorRef.current?.hasUnsavedChanges();
    const pendingText = remote && textPath && inside(textPath) && text.current?.hasUnsavedChanges();
    if (latestSave.current && inside(latestSave.current.path)) {
      latestSave.current = null;
    }
    flushSync(() => {
      setFolders((current) => [...new Set(current.map(move))]);
      setTextPaths((current) => new Set([...current].map(move)));
      setDocuments((current) =>
        current.map((doc) =>
          inside(doc.path) && !(pendingNote && doc.path === active)
            ? createMeetingDocument({ ...doc, path: move(doc.path) })
            : doc,
        ),
      );
      setTabs((paths) =>
        paths.map((path) =>
          (pendingNote && path === active) || (pendingText && path === textPath)
            ? path
            : move(path),
        ),
      );
      if (textPath && inside(textPath) && !pendingText) {
        setTextPath(move(textPath));
      }
      if (active && inside(active)) {
        if (pendingNote) {
          setDeletedActivePath(active);
        } else {
          setDeletedActivePath(null);
          navigateTo(move(active), true);
          if (mobileNavigationOpen) {
            setMobileNavigationOpen(true);
          }
        }
      }
      if (!remote) {
        setQuery('');
      }
    });
  };
  const onFolderRenamed = useEffectEvent(({ from, to }: { from: string; to: string }) => {
    applyFolderRename(from, to, true);
  });
  useEffect(() => window.meetings?.onFolderRenamed?.((change) => onFolderRenamed(change)), []);

  const renameFolder = (folder: string, name: string) =>
    changeFiles(async () => {
      const result = await manageFile({ folder, name, type: 'renameFolder' });
      if (!('folder' in result)) {
        throw new Error('Could not rename the folder.');
      }
      applyFolderRename(folder, result.folder);
    });

  const [jump, setJump] = useState<{ match: string; path: string } | null>(null);
  const relocate = (
    path: string,
    destination: { folder: string } | { name: string },
    undo: string | ReturnType<typeof useFileUndo>['record'],
  ): Promise<void> =>
    changeFiles(async () => {
      const baseHash = documentHash(path);
      if (typeof undo === 'string' && baseHash !== undo) {
        throw new Error('The note changed after the file operation.');
      }
      intentionalDocumentDeletionsRef.current.add(path);
      try {
        const result = await manageFile(
          'folder' in destination
            ? { baseHash, folder: destination.folder, path, type: 'move' }
            : { baseHash, name: destination.name, path, type: 'rename' },
        );
        if (!('document' in result)) {
          throw new Error('Could not move the note.');
        }
        const next = result.document;
        if (typeof undo === 'function') {
          undo(path, next.path, next.hash, 'folder' in destination);
        }
        const covers = { ...prefs.covers };
        if (Object.hasOwn(covers, path) && path !== next.path) {
          covers[next.path] = covers[path];
          delete covers[path];
        }
        update({
          covers,
          pins: prefs.pins.map((pin) => (pin === path ? next.path : pin)),
        });
        flushSync(() => {
          setDocuments((current) =>
            replaceDocument(
              current.filter((doc) => doc.path !== path),
              next,
            ),
          );
          setTabs((paths) => paths.map((p) => (p === path ? next.path : p)));
          if (activePathRef.current === path) {
            navigateTo(next.path, true);
            if (mobileNavigationOpen) {
              setMobileNavigationOpen(true);
            }
          }
          setQuery('');
        });
      } finally {
        intentionalDocumentDeletionsRef.current.delete(path);
      }
    });

  const fileUndo = useFileUndo(root, relocate);

  const forgetFiles = (paths: Set<string>, removedFolders: Array<string> = []) => {
    const covers = { ...prefs.covers };
    const folderColors = { ...prefs.folderColors };
    for (const folder of removedFolders) {
      delete folderColors[folder];
    }
    for (const path of paths) {
      clearRecoveryDraft(path);
      delete covers[path];
    }
    update({
      covers,
      folderColors,
      pins: prefs.pins.filter((path) => !paths.has(path)),
    });
  };
  const prepareDeleteFolder = async (folder: string): Promise<FolderDeletion> => {
    if (!(await flushText()) || !(await (editorRef.current?.flush() ?? true))) {
      throw new Error('Resolve the current save issue before deleting a folder.');
    }
    const prefix = folder + '/';
    const plan: FolderDeletion = {
      documents: documentsRef.current
        .filter((doc) => doc.path.startsWith(prefix))
        .map(({ hash, path }) => ({
          hash: latestSave.current?.path === path ? latestSave.current.hash : hash,
          path,
        })),
      folder,
      folders: [folder, ...folders.filter((dir) => dir.startsWith(prefix))],
      type: 'deleteFolder',
    };
    if (!window.meetings?.isIOS) {
      const preview = await manageFile({ ...plan, type: 'checkDeleteFolder' });
      if ('extras' in preview && preview.extras) {
        plan.extras = preview.extras;
      }
    }
    return plan;
  };
  const deleteFolder = (plan: FolderDeletion) =>
    changeFiles(async () => {
      const paths = new Set(plan.documents.map((doc) => doc.path));
      for (const path of paths) {
        intentionalDocumentDeletionsRef.current.add(path);
      }
      try {
        await manageFile(plan);
        forgetFiles(paths, plan.folders);
        const active = activePathRef.current;
        const remaining = documentsRef.current.filter((doc) => !paths.has(doc.path));
        const outside = (path: string) => !path.startsWith(plan.folder + '/');
        setFolders((current) => current.filter((dir) => dir !== plan.folder && outside(dir)));
        setTextPaths((current) => new Set([...current].filter(outside)));
        setTabs((current) => current.filter(outside));
        if (textPath && !outside(textPath)) {
          setTextPath(null);
          setCompanion(false);
        }
        setDocuments((current) => current.filter((doc) => !paths.has(doc.path)));
        if (active && paths.has(active)) {
          setDeletedActivePath(null);
          navigateTo(remaining[0]?.path ?? null, true);
        }
      } finally {
        for (const path of paths) {
          intentionalDocumentDeletionsRef.current.delete(path);
        }
      }
    });

  const performDocumentDeletion = async (
    path: string,
    removeFromDisk: () => Promise<{ path: string }>,
    keepWindow = false,
  ) => {
    const editor = editorRef.current;
    if (editor) {
      // Only time out the save. Once a delete has reached the OS it may still
      // complete, so never report it as cancelled or allow a second attempt.
      let timer: number | undefined;
      try {
        const saved = await Promise.race([
          editor.flush(),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(() => {
              reject(
                new Error('Still saving your changes. Try deleting again after they’re saved.'),
              );
            }, 10_000);
          }),
        ]);
        if (!saved || editor.hasUnsavedChanges()) {
          throw new Error('Resolve the current save issue before deleting this document.');
        }
      } finally {
        window.clearTimeout(timer);
      }
    }
    intentionalDocumentDeletionsRef.current.add(path);
    try {
      await removeFromDisk();
    } catch (error) {
      intentionalDocumentDeletionsRef.current.delete(path);
      throw error;
    }
    forgetFiles(new Set([path]));
    window.setTimeout(() => intentionalDocumentDeletionsRef.current.delete(path), 2000);
    if (
      !keepWindow &&
      activePathRef.current === path &&
      (await window.meetings?.closeWindowIfOthersOpen?.())
    ) {
      return;
    }
    setDocuments((current) => current.filter((document) => document.path !== path));
    setDeletedActivePath((current) => (current === path ? null : current));
    if (activePathRef.current === path) {
      navigateAfterDocumentDeletion(path);
    }
  };

  const hasOfflineNotes = documents.some((doc) => doc.hash === 'cloud-only');
  const deleteNote = (confirmed: StoredDocument, keepWindow: boolean) =>
    performDocumentDeletion(
      confirmed.path,
      async () => {
        const { path } = confirmed;
        // Acknowledging our own autosave can change the hash while the dialog
        // is open. Only accept the exact text that was confirmed.
        const current =
          latestSave.current?.path === path
            ? latestSave.current
            : documentsRef.current.find((doc) => doc.path === path);
        if (
          !current ||
          current.hash === 'cloud-only' ||
          confirmed.hash === 'cloud-only' ||
          !matchesStorage(confirmed.content, current.content)
        ) {
          throw new Error('The file changed. Review it before deleting it.');
        }
        return deleteStoredDocument(path, current.hash, hasOfflineNotes);
      },
      keepWindow,
    );

  const handleDeleteDocument = async (path: string) => {
    if (!activeDocument || activeDocument.path !== path) {
      throw new Error('This document is no longer available.');
    }
    await deleteNote(activeDocument, false);
  };

  const handleCompleteInterview = async (path: string) => {
    const interview = documentsRef.current.find((document) => document.path === path);
    if (interview?.group !== 'Interviews') {
      throw new Error('Only an active interview can be completed here.');
    }
    await performDocumentDeletion(path, () => completeInterview(path));
  };

  const changeFile = async (close = false) => {
    const bridge = window.meetings;
    try {
      if (
        bridge?.closeMarkdown &&
        (orphanedRecoveryDraft || !(await (editorRef.current?.flush() ?? true)))
      ) {
        setLoadError('Resolve the current note before opening another file.');
        return;
      }
      if (close) {
        await bridge?.closeMarkdown?.();
      } else {
        await bridge?.openMarkdown?.();
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not open the file.');
    }
  };
  const newNote = (kind: CreateDocumentRequest['kind'] = 'doc') => {
    if (kind === 'doc') {
      void createBlank(prefs.organized && folders.includes('docs') ? 'docs' : '').catch(
        (error: Error) => setLoadError(error.message),
      );
    } else {
      chooseKind(kind);
      show('New note');
    }
  };
  const onNewNote = useEffectEvent(() => {
    if (
      !workspacePath ||
      fileName ||
      gate ||
      adding ||
      panel ||
      documentPaletteScope ||
      fileEdit ||
      changingFile ||
      orphanedRecoveryDraft ||
      document.querySelector('[role="dialog"]')
    ) {
      return;
    }
    newNote();
  });
  useEffect(() => window.meetings?.onNewNote?.(() => onNewNote()), []);

  const openFile = window.meetings?.openMarkdown ? () => changeFile() : undefined;
  if (workspacePath === null || gate) {
    return (
      <Setup
        choose={handleChooseWorkspace}
        error={loadError}
        gate={gate || !!(window.meetings?.isIOS && window.meetings.workspaces?.length)}
        openFile={openFile}
        pending={workspaceSelectionPending}
      />
    );
  }
  const actions = (
    <>
      {adding && (
        <div className="setupOverlay">
          <Setup
            choose={handleChooseWorkspace}
            error={loadError}
            onCancel={() => add(false)}
            pending={workspaceSelectionPending}
          />
        </div>
      )}
      {panel && (
        <Actions
          add={() => {
            show(null);
            add(true);
          }}
          append={(text) => editorRef.current?.append(text) ?? Promise.resolve(false)}
          choose={handleChooseWorkspace}
          create={handleCreateDocument}
          doc={activeDocument}
          editorMode={editorMode}
          flush={() => editorRef.current?.flush() ?? Promise.resolve(true)}
          formatOnSave={formatOnSave}
          initialKind={initialKind}
          key={panel}
          offline={<OfflineNotes documents={documents} />}
          onEditorModeChange={setEditorMode}
          onFormatChange={changeFormat}
          onPaperToolsChange={changePaperTools}
          onTableOfContentsChange={changeContents}
          onTextSizeChange={setTextSizeOffset}
          onThemeChange={changeTheme}
          openFile={openFile}
          panel={panel}
          paperTools={paperTools}
          preferenceSync={preferenceSync}
          prefs={prefs}
          root={root}
          show={show}
          tableOfContents={tableOfContents}
          textSizeOffset={textSizeOffset}
          theme={theme}
          update={update}
        />
      )}
    </>
  );
  if (!textPath && !activeDocument && !orphanedRecoveryDraft && (fileName || !workspacePath)) {
    if (fileName) {
      return (
        <main className="app-state">
          <h1>Could not open {fileName}</h1>
          <p>{loadError || 'The file is no longer available.'}</p>
          {window.meetings?.closeMarkdown && (
            <Button action={() => changeFile(true)}>Back to Idee</Button>
          )}
          <Button action={openFile}>
            {window.meetings?.readText ? 'Open file' : 'Open Markdown file'}
          </Button>
        </main>
      );
    }
    return (
      <main className="app-state">
        <h1>{loadError ? 'Could not load notes' : 'Loading notes'}</h1>
        {loadError && window.meetings && (
          <Button onClick={() => add(true)}>Choose another folder</Button>
        )}
        {loadError ? <p>{loadError}</p> : null}
        {actions}
      </main>
    );
  }

  const cover = activeDocument && !fileName ? coverFor(activeDocument.path, prefs) : null;
  const attached = attachments.length ? (
    <AttachedFolders
      closeFolder={closeFolder}
      nav={nav}
      query={query.trim()}
      quick={() => setDocumentPaletteScope('files')}
    />
  ) : null;
  const current = textPath && !companion ? '' : (activeDocument?.path ?? '');
  const pinned = prefs.pins.includes(current);
  const openSpaces = () => show('Workspaces');
  const openSettings = () => show('Settings');
  const noteItems = [
    ...(window.meetings?.image ? ([{ label: 'Insert image…', value: 'image' }] as const) : []),
    { label: cover !== null ? 'Change cover' : 'Add cover', value: 'Cover' },
    { label: 'Share', value: 'Share' },
    ...(!cloudOnly ? ([{ label: 'Version history', value: 'versions' }] as const) : []),
    ...(paperTools
      ? ([
          { label: 'reMarkable', separatorBefore: true, value: 'reMarkable' },
          { label: 'Annotations', value: 'Annotations' },
        ] as const)
      : []),
    { label: 'All commands', separatorBefore: true, value: 'commands' },
  ] as const;
  const noteAction = (value: (typeof noteItems)[number]['value']) => {
    if (!activeDocument) {
      return;
    }
    if (value === 'image') {
      editorRef.current?.chooseImage?.();
    } else if (value === 'versions') {
      const content = editorRef.current?.getMarkdown();
      if (content != null) {
        setHistoryNote({ current: content, path: activeDocument.path });
      }
    } else if (value === 'commands') {
      setDocumentPaletteScope('all');
    } else {
      show(value);
    }
  };
  const resolveLink = async (from: string, href: string) => {
    if (!isAttached(from)) {
      const note = resolveMarkdownPath(from, href);
      if (note && documentByPath.has(note)) {
        return note;
      }
    }
    if (!window.meetings?.openLocalLink) {
      return null;
    }
    try {
      const path = await window.meetings.openLocalLink(from, href);
      if (path && !isAttached(path) && isMarkdown(path) && !documentByPath.has(path)) {
        throw Error('Missing note');
      }
      return path;
    } catch {
      setLoadError('Couldn’t open the linked file. Check its location and permissions.');
      return null;
    }
  };

  return (
    <div
      className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}${mobileNavigationOpen ? ' mobile-navigation-open' : ''}`}
      data-file={solo ? true : undefined}
      data-native={window.meetings?.surface ? true : undefined}
      onKeyDownCapture={(event) => event.currentTarget.removeAttribute('data-pointer-input')}
      onPointerDownCapture={(event) =>
        event.currentTarget.toggleAttribute('data-pointer-input', true)
      }
      ref={solo || window.meetings?.surface ? undefined : sidebarSwipe}
      style={
        sidebarCollapsed || solo
          ? undefined
          : {
              gridTemplateColumns: `${sidebarWidth}px 0 minmax(0, 1fr)`,
            }
      }
    >
      {window.meetings?.surface && (
        <AppleSurface
          dispatch={(action, id) => {
            switch (action) {
              case 'sidebar':
                toggleSidebar();
                break;
              case 'search':
                setQuery(id);
                break;
              case 'spaces':
                openSpaces();
                break;
              case 'settings':
                openSettings();
                break;
              case 'new':
                newNote();
                break;
              case 'folder':
                createFolder('');
                break;
              case 'open':
                void changeFile();
                break;
              case 'back':
                void changeFile(true);
                break;
              case 'Recent':
              case 'Schedule':
                setMobileNavigationOpen(false);
                browse(action);
                break;
              case 'Document':
              case 'Markdown':
              case 'Split':
                setEditorMode(action);
                break;
              case 'pin':
                if (current) {
                  togglePin(current);
                }
                break;
              case 'image':
              case 'versions':
              case 'commands':
              case 'Cover':
              case 'Share':
              case 'reMarkable':
              case 'Annotations':
                noteAction(action);
                break;
            }
          }}
          name="toolbar"
          state={{
            accent: prefs.accent,
            active: !!activeDocument,
            blocked: !!panel || adding || !!documentPaletteScope || !!library || !!historyNote,
            busy: changingFile,
            collapsed: sidebarCollapsed,
            editor: !!editorDocument,
            fileName,
            mode: editorMode,
            name,
            noteItems: fileName ? [{ label: 'Share', value: 'Share' }] : noteItems,
            open: mobileNavigationOpen,
            pinned,
            query,
            schedule: !!prefs.tools.length,
          }}
        />
      )}
      {fileUndo.notice}
      {!solo && (
        <>
          <aside
            className={`sidebar${mobileNavigationOpen ? ' mobile-open' : ''}`}
            id="sidebar"
            inert={(!!library && !mobileNavigationOpen) || adding}
          >
            {fileName ? (
              <>
                <header className="sidebar-header">
                  <button
                    className="openFilesHeading"
                    onClick={() => nav.open(fileName)}
                    type="button"
                  >
                    {fileName}
                  </button>
                </header>
                <div className="sidebarFilter">
                  <SearchField
                    className="sidebarSearch"
                    icon={false}
                    label="Search files"
                    onChange={setQuery}
                    placeholder="Search files"
                    ref={searchRef}
                    value={query}
                  />
                </div>
                <nav aria-label="Folders" className="navigation">
                  {attached}
                </nav>
              </>
            ) : (
              <SidebarFiles
                attached={attached}
                current={textPath && !companion ? textPath : current}
                documents={filteredDocuments}
                edit={fileEdit}
                folders={folders}
                hasOfflineNotes={hasOfflineNotes}
                key={root}
                onCreate={createBlank}
                onCreateFolder={createFolder}
                onDelete={(doc) => deleteNote(doc, true)}
                onDeleteFolder={deleteFolder}
                onEdit={setFileEdit}
                onFolder={commitFolder}
                onFolderColor={(folder, color) => {
                  const folderColors = { ...prefs.folderColors };
                  if (color) {
                    folderColors[folder] = color;
                  } else {
                    delete folderColors[folder];
                  }
                  update({ folderColors });
                }}
                onNavigate={handleNavigate}
                onRelocate={(path, destination) => relocate(path, destination, fileUndo.record)}
                onRenameFolder={renameFolder}
                onToggle={handleSectionExpandedChange}
                prefs={prefs}
                prepareDeleteFolder={prepareDeleteFolder}
                search={query.trim()}
                sectionExpanded={sectionExpanded}
                textPaths={textPaths}
              >
                <header className="sidebar-header">
                  <WorkspaceButton name={name} onClick={openSpaces} />
                  <div className="fileTools row">
                    <Tool
                      icon={<FolderPlus />}
                      label="New folder"
                      onClick={() => createFolder('')}
                    />
                    <Tool icon={<IconNotePencil />} label="New note" onClick={() => newNote()} />
                  </div>
                  <Tool
                    className="mobile-close"
                    icon={<IconX />}
                    label="Close navigation"
                    onClick={() => setMobileNavigationOpen(false)}
                  />
                </header>
                <div className="sidebarFilter">
                  <SearchField
                    className="sidebarSearch"
                    icon={false}
                    label="Search notes"
                    onChange={setQuery}
                    placeholder={
                      window.meetings?.isIOS
                        ? 'Search…'
                        : attachments.length
                          ? 'Search files'
                          : 'Search ' + name
                    }
                    ref={searchRef}
                    value={query}
                  />
                  {!query && (
                    <kbd aria-hidden>
                      {document.documentElement.dataset.meetingsPlatform === 'darwin'
                        ? '⌘⇧F'
                        : 'Ctrl ⇧ F'}
                    </kbd>
                  )}
                </div>
                {supportsFiles && !query && (
                  <FileStrip
                    nav={nav}
                    sidebar
                    treePaths={prefs.browseBy === 'recent' ? undefined : textPaths}
                  />
                )}
              </SidebarFiles>
            )}

            {!window.meetings?.surface && (
              <footer className="sidebar-footer row">
                {supportsFiles && (
                  <Button
                    aria-label="Quick open"
                    className="quickLink"
                    icon={<MagnifyingGlassIcon />}
                    onClick={() => setDocumentPaletteScope('files')}
                    title="Quick open (⌘P)"
                    variant="quiet"
                  >
                    <span className="quickLabel">Quick open</span>
                  </Button>
                )}
                {!supportsFiles && window.meetings?.openMarkdown && (
                  <Tool
                    icon={<IconFileText />}
                    label={window.meetings?.readText ? 'Open file' : 'Open Markdown file'}
                    onClick={() => void changeFile()}
                  />
                )}
                {!fileName && (
                  <>
                    <Tool icon={<IconGearSix />} label="Settings" onClick={openSettings} />
                    <div className="grow" />
                    {prefs.tools.length > 0 && (
                      <Tool
                        icon={<IconCalendarBlank />}
                        label="Schedule"
                        onClick={() => {
                          setMobileNavigationOpen(false);
                          browse('Schedule');
                        }}
                      />
                    )}
                    <Tool
                      icon={
                        window.meetings?.isIOS ? <ClockCounterClockwiseIcon /> : <IconSquaresFour />
                      }
                      label={window.meetings?.isIOS ? 'Recent notes' : 'Library'}
                      onClick={() => {
                        setMobileNavigationOpen(false);
                        browse(window.meetings?.isIOS ? 'Recent' : 'Gallery');
                      }}
                    />
                  </>
                )}
              </footer>
            )}
          </aside>

          <div aria-hidden className="sidebar-resizer" onPointerDown={resizeSidebar} />

          <button
            aria-hidden={!mobileNavigationOpen}
            aria-label="Close navigation"
            className="sidebar-backdrop"
            disabled={!mobileNavigationOpen}
            onClick={() => setMobileNavigationOpen(false)}
            type="button"
          />
        </>
      )}
      <main className="main" inert={mobileNavigationOpen || !!library || adding || changingFile}>
        <header className="toolbar">
          {!window.meetings?.surface && (
            <>
              {fileName && window.meetings?.closeMarkdown && (
                <Tool
                  icon={<IconCaretLeft />}
                  label="Back to Idee"
                  onClick={() => void changeFile(true)}
                />
              )}
              {solo ? (
                <strong className="fileName" title={fileName}>
                  {fileName}
                </strong>
              ) : (
                <>
                  <button
                    aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    className="sidebar-toggle-button"
                    onClick={toggleSidebar}
                    title={`${sidebarCollapsed ? 'Expand' : 'Collapse'} sidebar (⌘⇧B)`}
                    type="button"
                  >
                    <IconSidebarSimple size={19} />
                  </button>
                  <button
                    aria-controls="sidebar"
                    aria-expanded={mobileNavigationOpen}
                    aria-label="Open navigation"
                    className="mobile-menu"
                    onClick={() => setMobileNavigationOpen(true)}
                    onPointerDown={(event) => {
                      if (event.button === 0) {
                        setMobileNavigationOpen(true);
                      }
                    }}
                    title="Expand sidebar (⌘⇧B)"
                    type="button"
                  >
                    <IconSidebarSimple size={19} />
                  </button>
                  {!fileName && !window.meetings?.isIOS && (
                    <Tool
                      className="libraryToggle"
                      icon={<IconSquaresFour />}
                      label="Library"
                      onClick={() => browse('Gallery')}
                    />
                  )}
                </>
              )}
              {supportsFiles &&
                (editorDocument === blankNote && !nav.tabs.length ? (
                  <div aria-hidden className="fileTabs" />
                ) : (
                  <FileStrip nav={{ ...nav, togglePin }} />
                ))}
              <div className="grow" />
              {textPath && activeDocument && (
                <Tool
                  icon={<SquareSplitHorizontalIcon />}
                  label="Show note beside file"
                  onClick={async () => {
                    if (!companion || (await (editorRef.current?.flush() ?? true))) {
                      setCompanion(!companion);
                    }
                  }}
                  pressed={companion}
                />
              )}
              {activeFolder && (
                <SegmentedControl
                  label="Editor"
                  onChange={(mode) => void window.meetings?.folderAction?.(activeFolder.id, mode)}
                  options={(['Document', 'Markdown'] as const).map((value) => ({
                    label: value,
                    value,
                  }))}
                  value={activeFolder.mode}
                />
              )}
              {editorDocument && !textPath && (
                <>
                  <SegmentedControl
                    label="Editor"
                    onChange={setEditorMode}
                    options={(['Document', 'Markdown'] as const).map((value) => ({
                      label: value,
                      value,
                    }))}
                    value={editorMode === 'Split' ? 'Document' : editorMode}
                  />
                  <Tool
                    className="wideTool"
                    icon={
                      <svg
                        aria-hidden
                        fill="none"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeWidth="1.8"
                        viewBox="0 0 24 24"
                      >
                        <rect height="16" rx="2.5" width="20" x="2" y="4" />
                        <path d="M12 4v16M5.5 9h3m-3 3.5h2m8-3.5h3m-3 3.5h3" />
                      </svg>
                    }
                    label="Split view"
                    onClick={() => setEditorMode(editorMode === 'Split' ? 'Document' : 'Split')}
                    pressed={editorMode === 'Split'}
                  />
                  {fileName && window.meetings?.cloud && (
                    <Tool icon={<IconShareNetwork />} label="Share" onClick={() => show('Share')} />
                  )}
                  {fileName && !window.meetings?.isIOS && (
                    <Tool icon={<IconGearSix />} label="Settings" onClick={openSettings} />
                  )}
                  {activeDocument && !fileName && (
                    <>
                      <Tool
                        className="wideTool"
                        icon={<IconShareNetwork />}
                        label="Share"
                        onClick={() => show('Share')}
                      />
                      {paperTools && (
                        <Tool
                          className="wideTool"
                          icon={<IconDeviceTablet />}
                          label="reMarkable"
                          onClick={() => show('reMarkable')}
                        />
                      )}
                      {(!supportsFiles || !nav.tabs.includes(current)) && (
                        <Tool
                          className="notePin"
                          icon={<IconPushPin weight={pinned ? 'fill' : 'regular'} />}
                          label={pinned ? 'Unpin' : 'Pin'}
                          onClick={() => togglePin(current)}
                          pressed={pinned}
                        />
                      )}
                      <DropdownMenu
                        action={noteAction}
                        align="end"
                        items={noteItems}
                        label="Note actions"
                        trigger={
                          <Button
                            aria-label="Note actions"
                            icon={<IconDotsThree weight="bold" />}
                            iconOnly
                            variant="quiet"
                          />
                        }
                      />
                    </>
                  )}
                </>
              )}
            </>
          )}
          {!library &&
            !adding &&
            !panel &&
            !documentPaletteScope &&
            (textPath || activeDocument) && (
              <FindInFile
                consume={() => setJump(null)}
                jump={jump?.path === current ? jump.match : undefined}
                key={JSON.stringify([
                  textPath,
                  activeDocument?.path,
                  editorMode,
                  activeFolder?.mode,
                  companion,
                ])}
              />
            )}
        </header>

        {historyNote && activeDocument?.path === historyNote.path && (
          <Suspense fallback={null}>
            <VersionHistory
              current={historyNote.current}
              onClose={() => setHistoryNote(null)}
              onRestore={async (content) =>
                (await editorRef.current?.restoreVersion?.(historyNote.current, content)) ?? false
              }
              path={historyNote.path}
              root={root}
            />
          </Suspense>
        )}
        <EditorFeedback>
          {activeDocument && !cloudOnly && (!textPath || companion) && !activeDeletedPath && (
            <CloudNotice {...cloud} key={activeDocument.path} />
          )}
          {loadError && <EditorNotice onDismiss={() => setLoadError(null)} title={loadError} />}
          {workspaceMetadataError && (
            <EditorNotice
              onDismiss={() => setWorkspaceMetadataError(null)}
              title="Couldn’t refresh the workspace"
            >
              {errorMessage(workspaceMetadataError)}
            </EditorNotice>
          )}
          {closeBlockedError && (
            <EditorNotice onDismiss={() => setCloseBlockedError(null)} title={closeBlockedError} />
          )}
          {clipboardError && (
            <EditorNotice onDismiss={() => setClipboardError(null)} title={clipboardError} />
          )}
          {activeDeletedPath && (
            <EditorNotice
              actions={
                <Button
                  action={async () => {
                    const restored = await editorRef.current?.restoreDeletedDocument();
                    if (restored) {
                      setDeletedActivePath((current) =>
                        current === activeDeletedPath ? null : current,
                      );
                    } else {
                      setLoadError('Couldn’t restore the file.');
                    }
                  }}
                  shimmer
                >
                  Restore deleted file
                </Button>
              }
              title="This file was deleted"
            >
              Your current text is preserved.
            </EditorNotice>
          )}

          {orphanedRecoveryDraft && (
            <EditorNotice
              actions={
                <>
                  <Button
                    action={async () => {
                      try {
                        const restored = await restoreDocument({
                          content: withFinalNewline(orphanedRecoveryDraft.content),
                          path: orphanedRecoveryDraft.path,
                        });
                        clearRecoveryDraft(restored.path);
                        setDocuments((current) => replaceDocument(current, restored));
                        setOrphanedRecoveryDraft(null);
                        navigateTo(restored.path);
                      } catch (error) {
                        setLoadError(
                          error instanceof Error
                            ? error.message
                            : 'Failed to restore recovered text.',
                        );
                      }
                    }}
                    shimmer
                  >
                    Restore recovered file
                  </Button>
                  <Button
                    onClick={() => {
                      clearRecoveryDraft(orphanedRecoveryDraft.path);
                      setOrphanedRecoveryDraft(null);
                    }}
                    tone="danger"
                    variant="quiet"
                  >
                    Discard recovered text
                  </Button>
                </>
              }
              kind="conflict"
              title="Recovered text from a deleted file"
            >
              <FilePath path={orphanedRecoveryDraft.path} />
            </EditorNotice>
          )}

          <div
            className="documentPanes"
            data-companion={!!(textPath && companion && activeDocument)}
            style={
              {
                '--nkzw-editor-size': textSizeRange.base + textSizeOffset + 'px',
              } as React.CSSProperties
            }
          >
            {editorDocument && (!textPath || companion) ? (
              cloudOnly ? (
                <CloudNotice
                  {...cloud}
                  filename={editorDocument.path.split('/').at(-1)}
                  key={editorDocument.path}
                />
              ) : (
                <EditableMarkdown
                  cloudReadOnly={cloud.readOnly}
                  document={editorDocument}
                  header={
                    cover !== null && (
                      <button
                        aria-label="Change cover"
                        className="hero"
                        onClick={() => show('Cover')}
                        type="button"
                      >
                        <CoverImage cover={cover} />
                      </button>
                    )
                  }
                  historyRoot={fileName ? undefined : root}
                  key={editorKey}
                  mode={editorMode}
                  onLocalChange={handleLocalChange}
                  onNavigate={(path) => void handleNavigate(path)}
                  onStatusChange={(status) => {
                    if (status === 'saved') {
                      setCloseBlockedError(null);
                    }
                  }}
                  onStoredChange={handleStoredChange}
                  ref={editorRef}
                  resolveLink={(href) => resolveLink(editorDocument.path, href)}
                  tableOfContents={tableOfContents}
                />
              )
            ) : null}
            {textPath && (
              <TextFile
                editor={text}
                initialFile={openedFile?.path === textPath ? openedFile : undefined}
                key={textPath}
                location={
                  isAttached(textPath)
                    ? displayPath(textPath, attachments)
                    : fileName
                      ? root
                      : textPath
                }
                markdownMode={activeFolder?.mode}
                onNavigate={handleNavigate}
                onStatusChange={(status) => {
                  if (status === 'saved') {
                    setCloseBlockedError(null);
                  }
                }}
                path={textPath}
                resolveLink={(href) => resolveLink(textPath, href)}
                tableOfContents={tableOfContents}
              />
            )}
          </div>
          {activeDocument && fileName && !textPath && (
            <footer className="row deskFoot">
              <div className="row fileLocation">
                {window.meetings?.share && !window.meetings.isIOS && (
                  <Tool
                    icon={<IconFolderOpen />}
                    label={fileManagerLabel()}
                    onClick={() => void window.meetings?.share?.(fileName, true)}
                  />
                )}
                <FilePath path={window.meetings?.isIOS ? 'Files/' + fileName : root} />
              </div>
              {activeDocument.content.trim().split(/\s+/).filter(Boolean).length} words
            </footer>
          )}
        </EditorFeedback>
      </main>
      {library && (
        <Library
          add={newNote}
          change={browse}
          close={() => browse(null)}
          docs={filteredDocuments}
          go={(path) => void handleNavigate(path)}
          inert={mobileNavigationOpen}
          name={name}
          prefs={prefs}
          query={query}
          search={setQuery}
          settings={openSettings}
          spaces={openSpaces}
          view={library}
        />
      )}
      {actions}
      {documentPaletteScope ? (
        <DocumentPalette
          activeDocument={textPath ? undefined : activeDocument}
          documents={documents}
          filesOnly={documentPaletteScope === 'files'}
          key={documentPaletteScope}
          kinds={creationKinds(prefs.tools)}
          onClose={() => setDocumentPaletteScope(null)}
          onCompleteInterview={handleCompleteInterview}
          onCreate={handleCreateDocument}
          onDeleteDocument={handleDeleteDocument}
          onNavigate={(path, match) => {
            setJump(match ? { match, path } : null);
            void handleNavigate(path);
          }}
          onToggleAlwaysOnTop={
            window.meetings?.updateWindowAppearance
              ? () =>
                  updateWindowAppearance({
                    ...windowAppearance,
                    alwaysOnTop: !windowAppearance.alwaysOnTop,
                  })
              : undefined
          }
          onToggleTransparency={
            window.meetings?.updateWindowAppearance && window.meetings.clearGlassAvailable
              ? () =>
                  updateWindowAppearance({
                    ...windowAppearance,
                    enabled: !windowAppearance.enabled,
                  })
              : undefined
          }
          project={supportsFiles ? nav : undefined}
          windowAppearance={windowAppearance}
        />
      ) : null}
    </div>
  );
}

export default App;
