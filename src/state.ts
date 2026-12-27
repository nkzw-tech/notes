import { useMemo, type SetStateAction } from 'react';
import {
  clientSchema,
  createClient,
  dataView,
  useFateClient,
  useView,
  view,
  type EntityOf,
} from 'react-fate';
import type { Panel } from './Actions.tsx';
import type { CreateDocumentKind } from './documentApi.ts';
import type { Collection } from './Library.tsx';
import type { Theme } from './theme.ts';
import type { WindowAppearance } from './windowAppearance.ts';
import type { WindowLayout } from './windowLayout.ts';
import type { Preferences } from './Workspace.tsx';

export const contentsKey = 'notes.tableOfContents';
export const formatKey = 'notes.formatOnSave';
export const paperToolsKey = 'notes.paperTools';
export function readSwitch(key: string, fallback = false) {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === 'true';
  } catch {
    return fallback;
  }
}

type Session = WindowLayout & {
  activePath: string | null;
  adding: boolean;
  attachments: Array<import('./attached.ts').AttachedFolder>;
  clipboardError: string | null;
  closeBlockedError: string | null;
  companion: boolean;
  createdNote: { generation: number; path: string };
  deletedActivePath: string | null;
  documentPaletteScope: 'all' | 'files' | null;
  fileEdit: { folder: string } | { path: string } | null;
  formatOnSave: boolean;
  gate: boolean;
  initialKind: CreateDocumentKind;
  library: Collection | null;
  loadError: string | null;
  mobileNavigationOpen: boolean;
  panel: Panel | null;
  paperTools: boolean;
  prefs: Preferences;
  query: string;
  tableOfContents: boolean;
  tabs: Array<string>;
  textPath: string | null;
  theme: Theme;
  windowAppearance: WindowAppearance;
  workspaceMetadataError: string | null;
  workspacePath: string | null;
  workspaceSelectionPending: boolean;
};
const fields = {
  activePath: true,
  adding: true,
  attachments: true,
  clipboardError: true,
  closeBlockedError: true,
  companion: true,
  createdNote: true,
  deletedActivePath: true,
  documentPaletteScope: true,
  editorMode: true,
  fileEdit: true,
  formatOnSave: true,
  gate: true,
  initialKind: true,
  library: true,
  loadError: true,
  mobileNavigationOpen: true,
  panel: true,
  paperTools: true,
  prefs: true,
  query: true,
  sectionExpanded: true,
  sidebarCollapsed: true,
  sidebarWidth: true,
  tableOfContents: true,
  tabs: true,
  textPath: true,
  textSizeOffset: true,
  theme: true,
  windowAppearance: true,
  workspaceMetadataError: true,
  workspacePath: true,
  workspaceSelectionPending: true,
} as const;
const session = dataView<Session & { id: string }>('NotesWindow')({ id: true, ...fields });

// One graph per window. Markdown, save queues and recovery drafts have their own
// file ownership and must never be duplicated in the client graph.
export function createNotesClient(initial: Session) {
  const schema = clientSchema({
    roots: { window: { id: 'main', type: 'NotesWindow' } },
    types: { NotesWindow: { defaults: (id) => ({ id, ...initial }), view: session } },
  });
  return createClient().registerClientSchema(schema, ({ mutation }) => ({
    'window.change': mutation('NotesWindow', {
      input: { parse: (value: Partial<Session>) => value },
      resolve: ({ input, store }) => store.patch('NotesWindow', 'main', input),
    }),
  }));
}
type NotesClient = ReturnType<typeof createNotesClient>;
declare module '@nkzw/fate' {
  interface ClientRegistration {
    client: NotesClient;
  }
}
const WindowView = view<EntityOf<NotesClient, 'NotesWindow'>>()(fields);

export function useNotesWindow() {
  const client = useFateClient();
  const current = client.ref('NotesWindow', 'main', WindowView);
  const state = useView(WindowView, current);
  const actions = useMemo(() => {
    function change(input: Partial<Session>) {
      void client.mutations.window.change({ input });
    }
    function setter<K extends keyof Session>(key: K) {
      return (action: SetStateAction<Session[K]>) => {
        const value =
          typeof action === 'function'
            ? action(
                client.peekView(WindowView, client.ref('NotesWindow', 'main', WindowView))!.data[
                  key
                ],
              )
            : action;
        change({ [key]: value });
      };
    }
    return {
      add: setter('adding'),
      adoptNote: (path: string, generation: number) =>
        change({ activePath: path, createdNote: { generation, path } }),
      browse: setter('library'),
      chooseKind: setter('initialKind'),
      enter: setter('gate'),
      openFile: (path: string | null, text: boolean) =>
        change({
          ...(text ? {} : { activePath: path }),
          companion: false,
          documentPaletteScope: null,
          library: null,
          mobileNavigationOpen: false,
          panel: null,
          textPath: text ? path : null,
        }),
      setActivePath: setter('activePath'),
      setAttachments: setter('attachments'),
      setClipboardError: setter('clipboardError'),
      setCloseBlockedError: setter('closeBlockedError'),
      setCompanion: setter('companion'),
      setDeletedActivePath: setter('deletedActivePath'),
      setDocumentPaletteScope: setter('documentPaletteScope'),
      setEditorMode: setter('editorMode'),
      setFileEdit: setter('fileEdit'),
      setFormatOnSave: setter('formatOnSave'),
      setLoadError: setter('loadError'),
      setMobileNavigationOpen: setter('mobileNavigationOpen'),
      setPaperTools: setter('paperTools'),
      setPrefs: setter('prefs'),
      setQuery: setter('query'),
      setSectionExpanded: setter('sectionExpanded'),
      setSidebarCollapsed: setter('sidebarCollapsed'),
      setSidebarWidth: setter('sidebarWidth'),
      setTableOfContents: setter('tableOfContents'),
      setTabs: setter('tabs'),
      setTextPath: setter('textPath'),
      setTextSizeOffset: setter('textSizeOffset'),
      setTheme: setter('theme'),
      setWindowAppearance: setter('windowAppearance'),
      setWorkspaceMetadataError: setter('workspaceMetadataError'),
      setWorkspacePath: setter('workspacePath'),
      setWorkspaceSelectionPending: setter('workspaceSelectionPending'),
      show: setter('panel'),
    };
  }, [client]);
  return { actions, state };
}
