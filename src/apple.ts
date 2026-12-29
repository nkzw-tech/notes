import type { CloudState } from './Cloud.tsx';
import { createPreviewWorkspacePoller, type WorkspaceSnapshot } from './documentApi.ts';
import { readRecoveryDraft } from './draftRecovery.ts';
import { rememberLastNote } from './windowLayout.ts';

const draftKey = (id: string) => 'notes.apple.draft:' + id;

const noop = () => () => {};
type Handler = { postMessage: (request: unknown) => Promise<unknown> };
export async function installApple() {
  const handler = (window as Window & { webkit?: { messageHandlers?: { notes?: Handler } } }).webkit
    ?.messageHandlers?.notes;
  if (!handler || location.protocol !== 'notes:') {
    return;
  }
  document.documentElement.dataset.density = 'touch';
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute(
      'content',
      'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
    );
  const call = <T>(method: string, params: object = {}) =>
    handler.postMessage({ method, ...params }) as Promise<T>;
  const { fileName, isIPad, root, workspaceNames, workspaces } = await call<{
    fileName?: string;
    isIPad: boolean;
    root: string;
    workspaceNames?: Record<string, string>;
    workspaces: Array<string>;
  }>('bootstrap');
  const load = () => call<WorkspaceSnapshot>('load', { draftPath: readRecoveryDraft()?.path });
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
    forgetWorkspace: async (id) => {
      if (localStorage.getItem(draftKey(id))) {
        throw Error('Restore or discard the recovered draft in this workspace first.');
      }
      await call('forgetWorkspace', { id });
      const index = workspaces.indexOf(id);
      if (index !== -1) {
        workspaces.splice(index, 1);
      }
      rememberLastNote(id, null);
      if (id === root || !root) {
        history.replaceState(null, '', location.pathname);
        location.reload();
      }
    },
    formatDocument: async ({ content }) => content,
    image: fileName ? undefined : (request) => call('image', { ...request, workspace: root }),
    isIOS: true,
    isIPad,
    loadWorkspace: load,
    manageFile: async (request) => {
      if (request.type === 'move') {
        const { content, hash } = await call<{ content: string; hash: string }>('read', {
          path: request.path,
          workspace: root,
        });
        if (hash !== request.baseHash) {
          throw Error('The note changed. Review it before moving it.');
        }
        const next = (request.folder ? request.folder + '/' : '') + request.path.split('/').at(-1);
        const { rebaseImageLinks } = await import('../electron/imageLinks.mjs');
        const moved = rebaseImageLinks(content, request.path, next);
        if (content !== moved) {
          return call('manage', { ...request, content: moved, workspace: root });
        }
      }
      return call('manage', { ...request, workspace: root });
    },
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
    recoveryDraftKey: draftKey(root),
    restoreDocument: (request) => call('restore', request),
    saveDocument: (request) => call('save', request),
    sendPDF: (name, data) => call('pdf', { data, name }),
    setTheme: (theme) => void call('theme', { theme }),
    share: (path) => call('share', { path }),
    workspaceNames,
    workspaces,
  };
}
