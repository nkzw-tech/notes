// @ts-check

const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');

// Clear page zoom remembered by Chromium from builds with whole-window zoom.
if (webFrame?.getZoomLevel()) webFrame.setZoomLevel(0);

const bootstrap = ipcRenderer.sendSync('meetings:bootstrap');
let systemAccent = bootstrap.systemAccent;

// Subscribe before requesting the snapshot: edits arriving while renderer
// modules load must survive until React installs its subscriptions.
const bufferedSubscription = (channel, key) => {
  const listeners = new Set();
  const pending = new Map();
  let subscribed = false;
  ipcRenderer.on(channel, (_event, change) => {
    if (!subscribed) {
      pending.set(key(change), change);
    }
    for (const listener of listeners) {
      listener(change);
    }
  });
  return (callback) => {
    listeners.add(callback);
    subscribed = true;
    for (const change of pending.values()) {
      callback(change);
    }
    pending.clear();
    return () => listeners.delete(callback);
  };
};
const onDocumentChange = bufferedSubscription('meetings:document-change', (change) => change.path);
const onWorkspaceMetadataChange = bufferedSubscription(
  'meetings:workspace-metadata-change',
  () => 'metadata',
);
let initialWorkspace = ipcRenderer.invoke('meetings:load-workspace');
// Keep a failed request available for the renderer to report without an
// unhandled rejection if the editor bundle is still loading.
void initialWorkspace.catch(() => {});
if (bootstrap.textPath) ipcRenderer.send('notes:preload-text', bootstrap.textPath);
let rendererReady = false;

const applyAppearance = () => {
  const root = document.documentElement;
  if (!root) {
    return;
  }
  root.setAttribute('data-meetings-platform', process.platform);
  if (typeof systemAccent === 'string' && /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(systemAccent)) {
    root.style.setProperty('--system-accent', systemAccent);
  } else {
    root.style.removeProperty('--system-accent');
  }
};

if (document.documentElement) {
  applyAppearance();
} else {
  window.addEventListener('DOMContentLoaded', applyAppearance, {
    once: true,
  });
}

ipcRenderer.on('meetings:system-accent-changed', (_event, color) => {
  systemAccent = color;
  applyAppearance();
});

const listen = (channel, callback) => {
  const listener = (_, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
// Only an OS drop can supply paths. The renderer never receives a general path-to-access API.
window.addEventListener(
  'dragover',
  (event) => {
    if (event.isTrusted && event.dataTransfer?.types.includes('Files')) event.preventDefault();
  },
  true,
);
window.addEventListener(
  'drop',
  (event) => {
    if (!event.isTrusted || !event.dataTransfer) return;
    const folders = Array.from(event.dataTransfer.items)
      .filter((item) => item.webkitGetAsEntry()?.isDirectory)
      .map((item) => item.getAsFile())
      .filter(Boolean)
      .map((file) => webUtils.getPathForFile(file))
      .filter(Boolean);
    if (!folders.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    ipcRenderer.send('notes:drop-folders', folders);
  },
  true,
);
const onFolders = bufferedSubscription('notes:folders', () => 'window');
// Limit the native handoff to one actual click inside an editor. The event
// returns to phase NONE as soon as dispatch finishes.
let linkClick;
window.addEventListener(
  'click',
  (event) => {
    if (
      event.isTrusted &&
      event.button === 0 &&
      (event.metaKey || event.ctrlKey) &&
      event.target?.closest?.('.writing')
    ) {
      linkClick = event;
      setTimeout(() => {
        if (linkClick === event) linkClick = undefined;
      }, 0);
    }
  },
  true,
);
const captureCheck = (channel, callback) =>
  listen(channel, async ({ path, token }) => {
    let result = false;
    try {
      result = await callback(path);
    } catch {
      // A failed check cannot authorize an append.
    }
    ipcRenderer.send('notes:capture-result', token, result);
  });
const meetings = {
  image: (request) =>
    ipcRenderer.invoke('notes:image', { ...request, workspace: bootstrap.workspaceRoot }),
  recordingShortcut: (onCurrent) => {
    const remove = listen('idee:record-current-shortcut', onCurrent);
    ipcRenderer.send('idee:recording-shortcut', true);
    return () => {
      remove();
      ipcRenderer.send('idee:recording-shortcut', false);
    };
  },
  captureFiles: (root) => ipcRenderer.invoke('idee:capture-files', root),
  captureSettings: (change) => ipcRenderer.invoke('idee:capture-settings', change),
  onCapturePrepare: (callback) => captureCheck('notes:capture-prepare', callback),
  onCaptureFlush: (callback) => captureCheck('notes:capture-flush', callback),
  openLocalLink: (from, href) => {
    if (!linkClick?.eventPhase) return Promise.reject(Error('Click a link to open it.'));
    linkClick = undefined;
    return ipcRenderer.invoke('notes:open-local-link', from, href);
  },
  attachments: bootstrap.attachments,
  onFolderRenamed: (callback) => listen('meetings:folder-renamed', callback),
  onFolders,
  onFolderIndex: (callback) => listen('notes:folder-index', callback),
  listFolder: (id) => ipcRenderer.invoke('notes:list-folder', id),
  folderAction: (id, action) => ipcRenderer.invoke('notes:folder-action', id, action),
  textPath: bootstrap.textPath,
  tabs: bootstrap.tabs,
  listTextFiles: () => ipcRenderer.invoke('notes:index'),
  preloadText: (path) => ipcRenderer.send('notes:preload-text', path),
  readText: (path) => ipcRenderer.invoke('notes:read-text', path),
  saveText: (request) => ipcRenderer.invoke('notes:save-text', request),
  onTextChange: (callback) => listen('notes:text-changed', callback),
  onEditorTextSize: (callback) => listen('notes:editor-text-size', callback),
  onNewNote: (callback) => listen('notes:new-note', callback),
  onCloseTab: (callback) => listen('notes:close-tab', callback),
  clearGlassAvailable: bootstrap.clearGlassAvailable === true,
  initialWindowAppearance: bootstrap.windowAppearance,
  updateWindowAppearance: (appearance) =>
    ipcRenderer.invoke('meetings:window-appearance', appearance),
  initialWindowLayout: bootstrap.layout,
  setTheme: (theme) => ipcRenderer.send('notes:theme', theme),
  updateWindowState: (state) => ipcRenderer.send('meetings:window-state', state),
  cancelClose: () => ipcRenderer.send('meetings:cancel-close'),
  closeWindowIfOthersOpen: () => ipcRenderer.invoke('meetings:close-window-if-others-open'),
  copyMarkdown: (content) => ipcRenderer.invoke('meetings:copy-markdown', content),
  recoveryDraftKey: bootstrap.recoveryDraftKey,
  explicitWorkspace: bootstrap.explicitWorkspace,
  project: bootstrap.project,
  fileName: bootstrap.fileName,
  openMarkdown: () => ipcRenderer.invoke('meetings:open-markdown'),
  workspaceNames: bootstrap.workspaceNames,
  workspaces: bootstrap.workspaces,
  cloudSettings: bootstrap.appleCloud
    ? (request) => ipcRenderer.invoke('meetings:preferences', request)
    : undefined,
  cloud: bootstrap.appleCloud
    ? (path, action) => ipcRenderer.invoke('meetings:cloud', path, action)
    : undefined,
  share: (path, reveal) => ipcRenderer.invoke('meetings:share', path, reveal),
  chooseWorkspace: (request) =>
    request
      ? ipcRenderer.invoke('meetings:choose-workspace', request)
      : ipcRenderer.invoke('meetings:choose-workspace'),
  completeInterview: (request) => ipcRenderer.invoke('meetings:complete-interview', request),
  createDocument: (request) => ipcRenderer.invoke('meetings:create-document', request),
  manageFile: (request) => ipcRenderer.invoke('meetings:manage-file', request),
  deleteDocument: (request) => ipcRenderer.invoke('meetings:delete-document', request),
  formatDocument: (request) => ipcRenderer.invoke('meetings:format-document', request),
  loadWorkspace: () => {
    const request = initialWorkspace;
    initialWorkspace = null;
    return request ?? ipcRenderer.invoke('meetings:load-workspace');
  },
  onDocumentChange,
  onCloseBlocked: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('meetings:close-blocked', listener);
    return () => ipcRenderer.removeListener('meetings:close-blocked', listener);
  },
  onChooseWorkspaceRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('meetings:choose-workspace-requested', listener);
    return () => ipcRenderer.removeListener('meetings:choose-workspace-requested', listener);
  },
  onWorkspaceMetadataChange,
  readyToClose: () => ipcRenderer.send('meetings:close-ready'),
  rendererReady: () => {
    if (!rendererReady) {
      rendererReady = true;
      ipcRenderer.send('meetings:renderer-ready');
    }
  },
  restoreDocument: (request) => ipcRenderer.invoke('meetings:restore-document', request),
  saveDocument: (request, keepalive) =>
    // The save-aware close handshake waits for the async coordinated write on Mac.
    keepalive && process.platform !== 'darwin'
      ? ipcRenderer.sendSync('meetings:save-document-sync', {
          ...request,
          keepalive: true,
        })
      : ipcRenderer.invoke('meetings:save-document', request),
};

ipcRenderer.on('meetings:retry-close', () => window.close());

contextBridge.exposeInMainWorld('meetings', meetings);
