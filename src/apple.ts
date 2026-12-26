import type { CloudState } from './Cloud.tsx';
import { createPreviewWorkspacePoller, type WorkspaceSnapshot } from './documentApi.ts';

const noop = () => () => {};
type Handler = { postMessage: (request: unknown) => Promise<unknown> };
export async function installApple() {
  const handler = (window as Window & { webkit?: { messageHandlers?: { notes?: Handler } } }).webkit
    ?.messageHandlers?.notes;
  if (!handler || location.protocol !== 'notes:') {
    return;
  }
  const call = <T>(method: string, params: object = {}) =>
    handler.postMessage({ method, ...params }) as Promise<T>;
  const { fileName, root, workspaceNames, workspaces } = await call<{
    fileName?: string;
    root: string;
    workspaceNames?: Record<string, string>;
    workspaces: Array<string>;
  }>('bootstrap');
  const load = () => call<WorkspaceSnapshot>('load');
  const monitor = createPreviewWorkspacePoller(load, 4000);

  window.meetings = {
    chooseWorkspace: (options) => call('choose', options),
    closeMarkdown: async () => {
      await call('closeFile');
      history.replaceState(null, '', location.pathname);
      location.reload();
    },
    cloud: async (path, action) => {
      const state = await call<CloudState>('cloud', { action, path });
      if (action === 'refresh' && !state.missing && !state.error) {
        void monitor.poll();
      }
      return state;
    },
    cloudSettings: (request) => call('preferences', { request }),
    completeInterview: (request) => call('complete', request),
    copyMarkdown: (content) => call('copy', { content }),
    createDocument: (request) => call('create', request),
    deleteDocument: (request) => call('delete', request),
    fileName,
    formatDocument: async ({ content }) => content,
    isIOS: true,
    loadWorkspace: load,
    manageFile: (request) => call('manage', request),
    onChooseWorkspaceRequested: noop,
    onCloseBlocked: noop,
    onDocumentChange: monitor.subscribeToDocumentChanges,
    onSidebarPan: (open, pan) => {
      window.ideeSidebarPan = pan;
      void call('sidebar', { open });
      return () => {
        delete window.ideeSidebarPan;
        void call('sidebar');
      };
    },
    onWorkspaceMetadataChange: monitor.subscribeToWorkspaceMetadataChanges,
    openMarkdown: async () => {
      const { canceled } = await call<{ canceled: boolean }>('openFile');
      if (!canceled) {
        history.replaceState(null, '', location.pathname);
        location.reload();
      }
    },
    readyToClose: () => {},
    recoveryDraftKey: 'notes.apple.draft:' + root,
    restoreDocument: (request) => call('restore', request),
    saveDocument: (request) => call('save', request),
    sendPDF: (name, data) => call('pdf', { data, name }),
    setTheme: (theme) => void call('theme', { theme }),
    share: (path) => call('share', { path }),
    workspaceNames,
    workspaces,
  };
}
