import type { StoredDocument } from './content.ts';
import type { DocumentChangeEvent } from './documentApi.ts';
import type { WorkspaceMetadataChangeEvent, WorkspaceSnapshot } from './documentApi.ts';
import type { Theme } from './theme.ts';
import type { WindowAppearance } from './windowAppearance.ts';
import type { WindowLayout } from './windowLayout.ts';

type SaveDocumentResult =
  | {
      document: StoredDocument;
      status: 'conflict' | 'saved';
    }
  | {
      error: string;
      status: 'error';
    };

declare global {
  interface Window {
    ideeSidebarPan?: (
      phase: 'start' | 'move' | 'end' | 'cancel',
      distance: number,
      velocity: number,
    ) => void;
    meetings?: {
      attachments?: Array<import('./attached.ts').AttachedFolder>;
      cancelClose?: () => void;
      chooseWorkspace: (options?: {
        cloud?: boolean;
        confirm?: boolean;
        path?: string;
        pick?: boolean;
        plan?: import('./Workspace.tsx').FolderPlan;
      }) => Promise<
        | { canceled: true; workspacePath?: never }
        | {
            canceled: false;
            displayName?: string;
            paths?: Array<string>;
            populated?: boolean;
            workspacePath: string;
          }
      >;
      clearGlassAvailable?: boolean;
      closeMarkdown?: () => Promise<void>;
      closeWindowIfOthersOpen?: () => Promise<boolean>;
      cloud?: import('./Cloud.tsx').CloudRequest;
      cloudSettings?: import('./cloudPreferences.tsx').SettingsRequest;
      completeInterview: (request: { path: string }) => Promise<{ path: string }>;
      copyMarkdown: (content: string) => Promise<void>;
      createDocument: (request: {
        kind: 'doc' | 'meeting' | 'interview' | 'person' | 'report';
        organized?: boolean;
        person?: string;
        title: string;
        when?: string;
      }) => Promise<StoredDocument>;
      deleteDocument: (request: {
        allowOffline?: boolean;
        baseHash?: string;
        path: string;
      }) => Promise<{ path: string }>;
      explicitWorkspace?: boolean;
      fileName?: string;
      folderAction?: (id: string, action: import('./attached.ts').FolderAction) => Promise<void>;
      formatDocument: (request: { content: string; path: string }) => Promise<string>;
      initialWindowAppearance?: WindowAppearance;
      initialWindowLayout?: WindowLayout | null;
      isIOS?: boolean;
      listFolder?: (id: string) => Promise<Array<string>>;
      listTextFiles?: () => Promise<Array<string>>;
      loadWorkspace: () => Promise<WorkspaceSnapshot>;
      manageFile?: (
        request: import('./documentApi.ts').FileRequest,
      ) => Promise<import('./documentApi.ts').FileResult>;
      onChooseWorkspaceRequested: (callback: () => void) => () => void;
      onCloseBlocked: (callback: (message: string) => void) => () => void;
      onCloseTab?: (callback: () => void) => () => void;
      onDocumentChange: (callback: (change: DocumentChangeEvent) => void) => () => void;
      onEditorTextSize?: (callback: (step: -1 | 0 | 1) => void) => () => void;
      onFolderIndex?: (callback: (id: string) => void) => () => void;
      onFolderRenamed?: (callback: (rename: { from: string; to: string }) => void) => () => void;
      onFolders?: (
        callback: (value: {
          error?: string;
          folders?: Array<import('./attached.ts').AttachedFolder>;
          reveal?: boolean;
        }) => void,
      ) => () => void;
      onSidebarPan?: (open: boolean, pan: NonNullable<Window['ideeSidebarPan']>) => () => void;
      onTextChange?: (callback: (path: string) => void) => () => void;
      onWorkspaceMetadataChange: (
        callback: (change: WorkspaceMetadataChangeEvent) => void,
      ) => () => void;
      openLocalLink?: (from: string, href: string) => Promise<string | null>;
      openMarkdown?: () => Promise<void>;
      preloadText?: (path: string) => void;
      project?: boolean;
      readText?: (path: string) => Promise<StoredDocument>;
      readyToClose: () => void;
      recoveryDraftKey?: string;
      rendererReady?: () => void;
      restoreDocument: (request: { content: string; path: string }) => Promise<StoredDocument>;
      saveDocument: (
        request: {
          baseHash: string;
          content: string;
          path: string;
        },
        keepalive: boolean,
      ) => Promise<SaveDocumentResult> | SaveDocumentResult;
      saveText?: (request: {
        baseHash: string;
        content: string;
        path: string;
      }) => Promise<{ document: StoredDocument; status: 'conflict' | 'saved' }>;
      sendPDF?: (name: string, data: string) => Promise<void>;
      setTheme?: (theme: Theme) => void;
      share?: (path: string, reveal?: boolean) => Promise<void>;
      tabs?: Array<string>;
      textPath?: string;
      updateWindowAppearance?: (appearance: WindowAppearance) => Promise<WindowAppearance>;
      updateWindowState?: (state: {
        activePath?: string | null;
        layout: WindowLayout;
        tabs?: Array<string>;
        textPath?: string | null;
      }) => void;
      workspaceNames?: Record<string, string>;
      workspaces?: Array<string>;
    };
  }
}

export {};
