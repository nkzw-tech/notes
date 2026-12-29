import type { CloudState } from './Cloud.tsx';
import type { StoredDocument } from './content.ts';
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
  const monitor = createPreviewWorkspacePoller(load, 12_000);
  let writes = 0;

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
    loadWorkspace: async () => {
      const snapshot = await load();
      monitor.seed(snapshot);
      return snapshot;
    },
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
    saveDocument: async (request) => {
      const result = await call<{ document: StoredDocument; status: 'saved' | 'conflict' }>(
        'save',
        { ...request, workspace: root },
      );
      writes++;
      monitor.observe(result.document, false);
      return result;
    },
    sendPDF: (name, data) => call('pdf', { data, name }),
    setTheme: (theme) => void call('theme', { theme }),
    share: (path) => call('share', { path }),
    watchNote: (path) => {
      let generation = 0;
      let stopped = false;
      let timer: number | undefined;
      const refresh = async () => {
        const id = ++generation;
        const started = writes;
        try {
          const note = await call<StoredDocument>('read', { path, workspace: root });
          if (generation === id && writes === started) {
            monitor.observe(note, true);
          }
        } catch {
          // A move or deletion needs the full directory snapshot.
          if (generation === id) {
            void monitor.poll();
          }
        }
      };
      const changed = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(refresh, 80);
      };
      const resume = () => {
        if (!stopped && !document.hidden) {
          void refresh();
        }
      };
      window.addEventListener('idee-note-change', changed);
      document.addEventListener('visibilitychange', resume);
      void call('watch', { path, workspace: root }).then(resume, resume);
      return () => {
        stopped = true;
        generation++;
        window.clearTimeout(timer);
        window.removeEventListener('idee-note-change', changed);
        document.removeEventListener('visibilitychange', resume);
        void call('watch', { path: '', workspace: root }).catch(noop);
      };
    },
    workspaceNames,
    workspaces,
  };
}
