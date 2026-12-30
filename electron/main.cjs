// @ts-check

const { homedir } = require('node:os');
const { existsSync, realpathSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { basename, dirname, isAbsolute, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  screen,
  shell,
  ShareMenu,
  systemPreferences,
  webContents: contents,
} = require('electron');
const squirrelStartup = require('electron-squirrel-startup');
const {
  createWorkspaceDocument,
  deleteDocument,
  deleteInterview,
  folderPrefix,
  formatDocumentContent,
  isWorkspaceRoot,
  manageFile,
  normalizeDocumentPath,
  resolveDocumentPath,
  restoreDocument,
} = require('./document-service.cjs');
const {
  readWindowState,
  validateWindowStateOnScreen,
  writeWindowState,
} = require('./window-state.cjs');
const {
  readWorkspacePath,
  readWorkspacePaths,
  writeWorkspacePath,
} = require('./workspace-config.cjs');

const { inspectFolder, organizeFolder } = require('./folder-plan.cjs');
const {
  attachedTarget,
  attachFolders,
  describeFolders,
  disposeFolder,
  folderIndex,
  prefix,
} = require('./attached-folders.cjs');
const { createCaptureService } = require('./capture-service.cjs');
const { captureWindows } = require('./capture-windows.cjs');
const { createWorkspaceSession } = require('./workspace-session.cjs');
const { readOpenWindows, writeOpenWindows } = require('./open-windows.cjs');
const { normalizeWindowLayout } = require('./window-layout.cjs');
const { defaultWindowAppearance, normalizeWindowAppearance } = require('./window-appearance.cjs');
const {
  cloudRequest,
  folderDisplayName,
  isClearGlassAvailable,
  setClearGlass,
} = require('./liquid-glass.cjs');

const {
  createTextReader,
  saveText,
  normalizeTabs,
  validTextPath,
  resolveText,
  formatText,
} = require('./text-files.cjs');
const { openLocalLink } = require('./local-links.cjs');
const { isSidebarText } = require('./text-paths.cjs');
const appRoot = dirname(__dirname);
const backgroundTest = process.env.NOTES_TEST_BACKGROUND === '1';
const commandDirectory = process.argv
  .find((arg) => arg.startsWith('--idee-command='))
  ?.slice('--idee-command='.length);
let serviceOnly = !!commandDirectory;
if ((backgroundTest || serviceOnly) && process.platform === 'darwin')
  app.setActivationPolicy('prohibited');
const closingWindowIds = new Set();
const windowSessions = new Map();
const captureService = createCaptureService({
  storage: () => app.getPath('userData'),
  ...captureWindows(windowSessions, ipcMain, contents),
});
const recordingShortcut = new WeakSet();
const capturePanel = require('./capture-panel.cjs').createPanel({
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  service: captureService,
  recordingShortcut,
  readWorkspacePaths,
  sessions: windowSessions,
  folderDisplayName: (root) => folderDisplayName(root),
  openFile: (path) => openPath(path, null),
  background: backgroundTest,
});
function openCapture(root) {
  capturePanel.open(root);
}
ipcMain.on('idee:recording-shortcut', (event, recording) => {
  if (!windowSessions.has(event.sender.id)) return;
  if (recording) recordingShortcut.add(event.sender);
  else recordingShortcut.delete(event.sender);
  event.sender.setIgnoreMenuShortcuts(!!recording);
});
ipcMain.handle('notes:image', (event, request) =>
  require('./images.cjs').imageRequest(windowSessions.get(event.sender.id), request),
);
const granted = new WeakMap();
// Window toggles are independent and start off after reopening the app.
const windowAppearances = new Map();
const workspaceSessions = new Map();
let workspaceRoot = '';
let explicitWorkspaceRoot = null;
let quitSessions = null;
let pendingWindowState = null;
let colorPreferencesSubscription = null;

const getSystemAccent = () => {
  try {
    const color = systemPreferences.getAccentColor().replace(/^#/, '');
    return /^(?:[\da-f]{6}|[\da-f]{8})$/i.test(color) ? `#${color}` : null;
  } catch {
    return null;
  }
};

// macOS windows are transparent so their vibrancy shows through.
const windowBackground = () =>
  process.platform === 'darwin'
    ? '#00000000'
    : nativeTheme.shouldUseDarkColors
      ? '#141414'
      : '#f8f8f6';

const updateSystemAccent = () => {
  const color = getSystemAccent();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send('meetings:system-accent-changed', color);
    }
  }
};

const persistOpenWindows = () => {
  if (serviceOnly) return;
  if (pendingWindowState) {
    clearTimeout(pendingWindowState);
    pendingWindowState = null;
  }
  try {
    writeOpenWindows([...(quitSessions ?? windowSessions).values()], app.getPath('userData'));
  } catch (error) {
    console.error('Failed to remember Idee windows:', error);
  }
};

const scheduleWindowState = () => {
  if (!pendingWindowState) {
    pendingWindowState = setTimeout(persistOpenWindows, 100);
  }
};

const cancelQuit = () => {
  quitSessions = null;
  persistOpenWindows();
};

const captureWindowBounds = (window) => ({
  ...window.getNormalBounds(),
  isFullScreen: window.isFullScreen(),
  isMaximized: window.isMaximized(),
});

const sessionKey = (root, fileName) => (fileName ? join(root, fileName) : root);
const getWorkspaceSession = (root, fileName = undefined) => {
  const key = sessionKey(root, fileName);
  if (!workspaceSessions.has(key)) {
    workspaceSessions.set(
      key,
      createWorkspaceSession(
        root,
        () =>
          BrowserWindow.getAllWindows().filter((window) => {
            const session = windowSessions.get(window.webContents.id);
            return (
              !window.isDestroyed() &&
              session?.workspaceRoot === root &&
              session.fileName === fileName
            );
          }),
        fileName,
        (path) => {
          for (const [id, current] of windowSessions) {
            if (
              current?.workspaceRoot === root &&
              current.fileName === fileName &&
              current.textPath &&
              (!path || path === current.textPath)
            ) {
              const target = contents.fromId(id);
              if (target) sendToWebContents(target, 'notes:text-changed', current.textPath);
            }
          }
        },
      ),
    );
  }
  return workspaceSessions.get(key);
};
const releaseSession = (session) => {
  if (!session.fileName && !session.project) return;
  for (const other of windowSessions.values()) {
    if (
      other !== session &&
      other.workspaceRoot === session.workspaceRoot &&
      other.fileName === session.fileName
    )
      return;
  }
  const key = sessionKey(session.workspaceRoot, session.fileName);
  workspaceSessions.get(key)?.stopWorkspaceWatchers();
  workspaceSessions.delete(key);
};
const pickedFolders = new Map();

const sessionForSender = (sender) => {
  const session = windowSessions.get(sender.id);
  if (!session) {
    throw new Error('This Idee window is no longer available.');
  }
  return getWorkspaceSession(session.workspaceRoot, session.fileName);
};
const resolveWorkspaceRoot = () => {
  const workspaceArgumentIndex = process.argv.indexOf('--workspace');
  const workspaceArgument =
    workspaceArgumentIndex >= 0 ? process.argv[workspaceArgumentIndex + 1] : undefined;
  const inlineWorkspaceArgument = process.argv
    .find((argument) => argument.startsWith('--workspace='))
    ?.slice('--workspace='.length);
  const explicitCandidates = [
    process.env.NOTES_WORKSPACE,
    process.env.MEETINGS_WORKSPACE,
    workspaceArgument,
    inlineWorkspaceArgument,
  ];

  for (const candidate of explicitCandidates) {
    if (candidate) {
      const absolutePath = resolve(candidate);
      if (isWorkspaceRoot(absolutePath)) {
        explicitWorkspaceRoot = realpathSync(absolutePath);
        return explicitWorkspaceRoot;
      }
    }
  }

  const savedWorkspacePath = readWorkspacePath();
  if (savedWorkspacePath) {
    return isWorkspaceRoot(savedWorkspacePath) ? savedWorkspacePath : null;
  }

  return null;
};

const cloud = join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
const checkFolder = (root) => {
  if ([cloud, homedir(), '/'].includes(root))
    throw new Error('Choose a dedicated folder for Idee.');
};
const chooseWorkspace = async (browserWindow, request = {}) => {
  if (!browserWindow || browserWindow.isDestroyed()) return { canceled: true };
  const senderId = browserWindow.webContents.id;
  const picked = request.confirm ? pickedFolders.get(senderId) : null;
  const selected = picked?.root;
  if (request.confirm && !selected) throw new Error('Choose the folder again.');
  const previous = request.path;
  if (previous && (!readWorkspacePaths().includes(previous) || !existsSync(previous)))
    throw new Error('This folder is unavailable. Choose the folder again.');
  if (request.cloud && !existsSync(cloud))
    throw new Error('Enable iCloud Drive in System Settings or choose a local folder.');
  const options = {
    defaultPath: request.cloud ? cloud : undefined,
    buttonLabel: 'Choose folder',
    message: 'Choose a folder for your Markdown files',
    properties: ['openDirectory', 'createDirectory'],
    title: 'Choose a folder',
  };
  const selection =
    selected || previous
      ? { canceled: false, filePaths: [selected || previous] }
      : browserWindow
        ? await dialog.showOpenDialog(browserWindow, options)
        : await dialog.showOpenDialog(options);
  if (selection.canceled || !selection.filePaths[0]) {
    return { canceled: true };
  }
  if (!browserWindow || browserWindow.isDestroyed()) {
    return { canceled: true };
  }

  const root = realpathSync(selection.filePaths[0]);
  checkFolder(root);
  if (request.pick) {
    const preview = await inspectFolder(root);
    pickedFolders.set(senderId, { root, paths: preview.paths });
    return {
      canceled: false,
      workspacePath: root,
      displayName: folderDisplayName(root),
      ...preview,
    };
  }
  if (selected && selected !== root) throw new Error('Choose the folder again.');
  if (request.plan) {
    if (!picked) throw new Error('Choose a folder before organizing it.');
    if (
      request.plan.moves.length &&
      [...windowSessions.values()].some(
        (session) =>
          session.workspaceRoot === root ||
          session.attachments?.some((folder) => folder.root === root),
      )
    )
      throw new Error('Close this folder in Idee before moving its files.');
    await organizeFolder(root, picked.paths, request.plan);
  }
  const selectedWorkspace = root;
  pickedFolders.delete(senderId);
  writeWorkspacePath(selectedWorkspace);
  const session = windowSessions.get(browserWindow.webContents.id);
  if (session.workspaceRoot !== selectedWorkspace && session.recoveryId === 'primary')
    session.recoveryId = randomUUID();
  releaseSession(session);
  session.attachments?.forEach(disposeFolder);
  delete session.attachments;
  delete session.project;
  delete session.fileName;
  delete session.textPath;
  delete session.tabs;
  textReaders.delete(session);
  granted.delete(session);
  session.workspaceRoot = selectedWorkspace;
  delete session.activePath;
  workspaceRoot = selectedWorkspace;
  getWorkspaceSession(selectedWorkspace);
  persistOpenWindows();
  return { canceled: false, workspacePath: selectedWorkspace };
};

const sendToWebContents = (webContents, channel, value) => {
  if (!webContents.isDestroyed()) {
    webContents.send(channel, value);
  }
};

const reportClosingSaveFailure = (webContents, result) => {
  if (!closingWindowIds.has(webContents.id) || result.status === 'saved') {
    return;
  }
  cancelQuit();
  sendToWebContents(
    webContents,
    'meetings:close-blocked',
    result.status === 'conflict'
      ? 'Idee could not close because the file changed on disk. Resolve the conflict to finish closing.'
      : `Idee could not close because saving failed: ${result.error}`,
  );
};

const editorTextSizeItem = (label, key, step) => ({
  label,
  accelerator: 'CommandOrControl+' + key,
  click: (_item, win) => {
    if (win instanceof BrowserWindow) win.webContents.send('notes:editor-text-size', step);
  },
});

const buildApplicationMenu = () =>
  Menu.buildFromTemplate([
    ...(process.platform === 'darwin'
      ? [
          {
            label: 'Idee',
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          accelerator: 'CommandOrControl+N',
          label: 'New Note',
          click: (_, win) => {
            const session = win && windowSessions.get(win.webContents.id);
            if (session?.workspaceRoot && !session.fileName) {
              win.webContents.send('notes:new-note');
            } else if (!win || session?.fileName) {
              createWindow({ sourceWindow: win, startBlank: true });
            }
          },
        },
        {
          accelerator: 'CommandOrControl+Shift+N',
          click: (_menuItem, browserWindow) =>
            createWindow({ sourceWindow: browserWindow, startBlank: true }),
          label: 'New Window',
        },
        {
          label: 'Quick capture…',
          click: (_, win) => {
            const session = win && windowSessions.get(win.webContents.id);
            const root = session && !session.fileName ? session.workspaceRoot : null;
            if (root || captureService.getDefault())
              openCapture(captureService.getDefault() || root);
            else
              void dialog.showMessageBox({
                message: 'Open a workspace or choose one in Settings to capture a note.',
              });
          },
        },
        {
          accelerator: 'CommandOrControl+O',
          click: (_menuItem, browserWindow) => void pickMarkdown(browserWindow),
          label: 'Open File…',
        },
        {
          accelerator: 'CommandOrControl+Shift+O',
          click: (_menuItem, browserWindow) => {
            if (browserWindow instanceof BrowserWindow) {
              browserWindow.webContents.send('meetings:choose-workspace-requested');
            }
          },
          label: 'Open Workspace…',
        },
        {
          label: 'Add Folder to Window…',
          click: async (_menuItem, win) => {
            if (!win || win.isDestroyed()) return;
            const { canceled, filePaths } = await dialog.showOpenDialog(win, {
              title: 'Add folder to window',
              properties: ['openDirectory', 'multiSelections'],
            });
            if (!canceled && !win.isDestroyed()) addToWindow(win.webContents, filePaths);
          },
        },
        { type: 'separator' },
        { accelerator: 'CommandOrControl+W', role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        {
          accelerator: 'CommandOrControl+Alt+J',
          click: (_menuItem, browserWindow) => {
            if (browserWindow instanceof BrowserWindow) {
              browserWindow.webContents.toggleDevTools();
            }
          },
          label: 'Toggle Developer Tools',
        },
        { type: 'separator' },
        editorTextSizeItem('Reset text size', '0', 0),
        editorTextSizeItem('Increase text size', 'Plus', 1),
        editorTextSizeItem('Decrease text size', '-', -1),
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]);

const inactiveLaunch = new WeakSet();
const createWindow = ({ sourceWindow, restoredSession, startBlank = false } = {}) => {
  const sourceSession = sourceWindow && windowSessions.get(sourceWindow.webContents.id);
  const savedState = readWindowState(app.getPath('userData'));
  const inheritedLayout = sourceSession?.layout ?? savedState?.layout;
  const session = restoredSession
    ? { ...restoredSession }
    : {
        recoveryId: randomUUID(),
        workspaceRoot: sourceSession?.fileName
          ? workspaceRoot
          : (sourceSession?.workspaceRoot ?? workspaceRoot),
        ...(sourceSession?.project ? { project: true } : {}),
        ...(startBlank ? { activePath: null } : {}),
      };
  session.layout = normalizeWindowLayout(session.layout ?? inheritedLayout);
  if (quitSessions) {
    cancelQuit();
  }
  const sourceBounds = sourceWindow?.getNormalBounds();
  const preferredState = sourceBounds
    ? { ...sourceBounds, x: sourceBounds.x + 24, y: sourceBounds.y + 24 }
    : (session.bounds ?? savedState);
  const validatedState = preferredState
    ? validateWindowStateOnScreen(preferredState, screen.getAllDisplays())
    : null;
  const { height, width } = screen.getPrimaryDisplay().workAreaSize;
  const useMacVibrancy = process.platform === 'darwin';
  const window = new BrowserWindow({
    autoHideMenuBar: process.platform !== 'linux',
    backgroundColor: windowBackground(),
    height: validatedState?.height ?? Math.max(720, Math.floor(height * 0.86)),
    minHeight: 520,
    minWidth: 320,
    show: false,
    ...(backgroundTest ? { focusable: false, skipTaskbar: true } : {}),
    title: 'Idee',
    titleBarStyle: useMacVibrancy ? 'hiddenInset' : 'default',
    ...(useMacVibrancy
      ? {
          // Center the 12px native controls in the 48px first toolbar row.
          trafficLightPosition: { x: 12, y: 18 },
          transparent: true,
          vibrancy: 'under-window',
          visualEffectState: 'followWindow',
        }
      : {}),
    webPreferences: {
      backgroundThrottling: !backgroundTest,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, 'preload.cjs'),
    },
    width: validatedState?.width ?? Math.max(1120, Math.floor(width * 0.86)),
    ...(validatedState ? { x: validatedState.x, y: validatedState.y } : { center: true }),
  });

  // Preserve the user's foreground app during a save-aware development restart.
  if (!ready && process.argv.includes('--background')) inactiveLaunch.add(window);
  if (!backgroundTest && validatedState?.isMaximized) {
    window.maximize();
  }
  if (!backgroundTest && validatedState?.isFullScreen) {
    window.setFullScreen(true);
  }

  const windowWebContentsId = window.webContents.id;
  windowAppearances.set(windowWebContentsId, { ...defaultWindowAppearance });
  session.bounds = captureWindowBounds(window);
  windowSessions.set(windowWebContentsId, session);
  getWorkspaceSession(session.workspaceRoot, session.fileName);
  persistOpenWindows();
  // Show the committed editor (or workspace/error screen) as the first frame.
  // ready-to-show can fire on the empty HTML before renderer initialization.
  if (!backgroundTest) {
    window.webContents.once('did-fail-load', () => window.show());
    window.webContents.once('render-process-gone', () => window.show());
  }
  const rememberBounds = () => {
    if (!quitSessions) {
      session.bounds = captureWindowBounds(window);
      scheduleWindowState();
    }
  };
  for (const event of [
    'move',
    'resize',
    'maximize',
    'unmaximize',
    'enter-full-screen',
    'leave-full-screen',
  ]) {
    window.on(event, rememberBounds);
  }
  window.on('close', () => {
    closingWindowIds.add(windowWebContentsId);
    if (!quitSessions) {
      session.bounds = captureWindowBounds(window);
    }
    persistOpenWindows();
  });
  window.on('closed', () => {
    closingWindowIds.delete(windowWebContentsId);
    // Only a completed close changes the default. A canceled close must not win.
    try {
      writeWindowState({ ...session.bounds, layout: session.layout }, app.getPath('userData'));
    } catch (error) {
      console.error('Failed to remember the last Idee window:', error);
    }
    session.attachments?.forEach(disposeFolder);
    releaseSession(session);
    pickedFolders.delete(windowWebContentsId);
    windowSessions.delete(windowWebContentsId);
    if (!windowSessions.size) capturePanel.syncStandby();
    windowAppearances.delete(windowWebContentsId);
    persistOpenWindows();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('did-start-loading', () => {
    if (recordingShortcut.delete(window.webContents))
      window.webContents.setIgnoreMenuShortcuts(false);
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (recordingShortcut.has(window.webContents)) return;
    if (
      input.type === 'keyDown' &&
      (process.platform === 'darwin' ? input.meta : input.control) &&
      !input.alt &&
      !input.shift &&
      input.key.toLowerCase() === 'w' &&
      (!session.fileName || session.attachments?.length) &&
      (session.tabs?.length > 0 ||
        attachedTarget(session.attachments, session.textPath) ||
        (!session.fileName && session.textPath))
    ) {
      event.preventDefault();
      window.webContents.send('notes:close-tab');
    }
  });
  window.webContents.on('will-navigate', (event, url) => {
    const target = new URL(url);
    if (target.protocol !== 'file:' && target.origin !== process.env.ELECTRON_RENDERER_URL) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });
  const rendererURL = process.env.ELECTRON_RENDERER_URL;
  const target = new URL(rendererURL ?? pathToFileURL(join(appRoot, 'dist/index.html')).toString());
  if (session.activePath === null) {
    target.hash = 'new';
  } else if (session.activePath) {
    target.hash = `#/${encodeURI(session.activePath)}`;
  }
  void window.loadURL(target.toString());
};

ipcMain.on('meetings:bootstrap', (event) => {
  const session = windowSessions.get(event.sender.id);
  const workspaces = readWorkspacePaths();
  const roots = new Set(workspaces);
  if (session?.workspaceRoot && !session.fileName) roots.add(session.workspaceRoot);
  event.returnValue = {
    workspaceRoot: session?.workspaceRoot,
    attachments: describeFolders(session),
    project: Boolean(session?.project),
    textPath: session?.textPath,
    tabs: session?.tabs,
    explicitWorkspace: Boolean(
      session?.project ||
      (explicitWorkspaceRoot && session?.workspaceRoot === explicitWorkspaceRoot),
    ),
    fileName: session?.fileName,
    workspaces,
    appleCloud: process.platform === 'darwin',
    workspaceNames: Object.fromEntries([...roots].map((root) => [root, folderDisplayName(root)])),
    layout: session?.layout ?? null,
    windowAppearance: windowAppearances.get(event.sender.id),
    clearGlassAvailable: process.platform === 'darwin' && isClearGlassAvailable(),
    recoveryDraftKey:
      session?.recoveryId === 'primary'
        ? 'notes.current-draft.v1'
        : `notes.current-draft.v1.${session.recoveryId}.${encodeURIComponent(session.workspaceRoot)}`,
    systemAccent: getSystemAccent(),
  };
});
// The renderer stores the choice. Every window shares one native theme.
ipcMain.on('notes:theme', (_event, theme) => {
  if (['dark', 'light', 'system'].includes(theme)) {
    nativeTheme.themeSource = theme;
  }
});
ipcMain.handle('meetings:window-appearance', (event, value) => {
  const appearance = normalizeWindowAppearance(value);
  const window = BrowserWindow.getAllWindows().find(
    (window) => !window.isDestroyed() && window.webContents === event.sender,
  );
  if (!window || !appearance) {
    throw new Error('Window controls are not available.');
  }
  const previous = windowAppearances.get(event.sender.id) ?? defaultWindowAppearance;
  if (
    appearance.enabled &&
    !previous.enabled &&
    (process.platform !== 'darwin' || !isClearGlassAvailable())
  ) {
    throw new Error('Transparency mode requires Clear Liquid Glass support.');
  }
  const apply = (value, from) => {
    if (value.enabled !== from.enabled) {
      // Keep the text opaque, and avoid text-shaped shadows at 99% transparency.
      window.setHasShadow(!value.enabled);
      if (value.enabled) {
        window.setVibrancy(null);
        setClearGlass(window, true);
      } else {
        setClearGlass(window, false);
        window.setVibrancy('under-window');
      }
    }
    if (value.alwaysOnTop !== from.alwaysOnTop) {
      window.setAlwaysOnTop(value.alwaysOnTop);
    }
  };
  try {
    apply(appearance, previous);
  } catch (error) {
    try {
      apply(previous, appearance);
    } catch (restoreError) {
      console.error('Could not restore the previous window material:', restoreError);
    }
    throw error;
  }
  windowAppearances.set(event.sender.id, appearance);
  return appearance;
});
ipcMain.on('meetings:renderer-ready', (event) => {
  if (windowSessions.has(event.sender.id)) capturePanel.syncStandby();
  if (backgroundTest) return;
  const window = BrowserWindow.getAllWindows().find(
    (window) => window.webContents === event.sender,
  );
  if (window && !window.isDestroyed() && !closingWindowIds.has(event.sender.id)) {
    if (inactiveLaunch.delete(window)) window.showInactive();
    else window.show();
  }
});
ipcMain.on('meetings:window-state', (event, state) => {
  const session = windowSessions.get(event.sender.id);
  const layout = normalizeWindowLayout(state?.layout);
  if (!session || !layout) {
    return;
  }
  session.layout = layout;
  if (state.activePath === null) {
    session.activePath = null;
  } else if (typeof state.activePath === 'string') {
    const path = normalizeDocumentPath(state.activePath);
    if (path) {
      session.activePath = path;
    }
  }
  if ((!session.fileName || session.attachments?.length) && state.tabs) {
    const attached = (path) => !!attachedTarget(session.attachments, path);
    session.tabs = normalizeTabs(state.tabs, (p) => attached(p) || p === session.fileName);
    if (
      state.textPath &&
      session.tabs.includes(state.textPath) &&
      (attached(state.textPath) ||
        (session.fileName ? state.textPath === session.fileName : validTextPath(state.textPath)))
    )
      session.textPath = state.textPath;
    else delete session.textPath;
  }
  scheduleWindowState();
});
ipcMain.on('meetings:cancel-close', (event) => {
  closingWindowIds.delete(event.sender.id);
  cancelQuit();
});
ipcMain.handle('meetings:close-window-if-others-open', (event) => {
  const windows = BrowserWindow.getAllWindows().filter(
    (window) => !window.isDestroyed() && windowSessions.has(window.webContents.id),
  );
  const window = windows.find((window) => window.webContents === event.sender);
  const anotherWindowOpen = windows.some(
    (other) => other !== window && !closingWindowIds.has(other.webContents.id),
  );
  if (!window || !anotherWindowOpen) {
    return false;
  }
  window.close();
  return true;
});
ipcMain.handle('meetings:copy-markdown', (event, content) => {
  sessionForSender(event.sender);
  if (typeof content !== 'string') {
    throw new TypeError('Markdown content must be a string.');
  }
  clipboard.writeText(content);
});
ipcMain.handle('meetings:load-workspace', (event) =>
  sessionForSender(event.sender).loadWorkspaceSnapshot(),
);
ipcMain.handle('meetings:preferences', (event, request) => {
  const root = sessionForSender(event.sender).requireWorkspaceRoot();
  const { cloudSettings } = require('./cloud-settings.cjs');
  return cloudSettings({
    root,
    request,
    storage: app.getPath('userData'),
    choose: () =>
      dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        defaultPath: cloud,
        title: 'Choose a private settings folder',
        message: 'Use a separate iCloud Drive folder for Idee settings.json.',
        properties: ['openDirectory', 'createDirectory'],
      }),
  });
});
ipcMain.handle('meetings:cloud', async (event, path, action) => {
  const session = sessionForSender(event.sender);
  const root = session.documentRoot(path);
  if (!['status', 'download', 'keep', 'refresh'].includes(action))
    throw Error('Unknown iCloud action.');
  const { absolutePath } = resolveDocumentPath(root, path);
  const result = await cloudRequest(absolutePath, action === 'refresh' ? 'status' : action);
  if (
    (action === 'refresh' || (action === 'status' && result.cloud)) &&
    !result.missing &&
    !result.error
  )
    session.scheduleDocumentChange(path);
  return result;
});
ipcMain.handle('meetings:share', async (event, path, reveal = false) => {
  const session = sessionForSender(event.sender);
  const root = session.documentRoot(path);
  if (reveal && path.endsWith('/')) {
    const folder = path.slice(0, -1);
    if (!folder) throw Error('Choose a folder inside this workspace.');
    folderPrefix(root, folder);
    shell.showItemInFolder(join(root, folder));
    return;
  }
  if (reveal && isSidebarText(path)) {
    const files = await session.textIndex();
    if (session !== sessionForSender(event.sender) || !files.has(path)) {
      throw Error('File is unavailable or ignored.');
    }
    shell.showItemInFolder(resolveText(root, path));
    return;
  }
  const file = path === '' ? root : resolveDocumentPath(root, path).absolutePath;
  if (realpathSync(file) !== (path === '' ? realpathSync(root) : join(realpathSync(root), path)))
    throw new Error('Cannot share a linked file.');
  if (process.platform === 'darwin' && !reveal) {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) throw Error('Reopen the note before sharing.');
    new ShareMenu({ filePaths: [file] }).popup({ window });
  } else shell.showItemInFolder(file);
});
ipcMain.handle('meetings:choose-workspace', (event, request) => {
  const browserWindow = BrowserWindow.getAllWindows().find(
    (window) => window.webContents === event.sender,
  );
  return chooseWorkspace(browserWindow, request);
});
ipcMain.handle('meetings:create-document', async (event, request) => {
  const session = sessionForSender(event.sender);
  const document = await createWorkspaceDocument({
    ...request,
    root: session.requireWorkspaceRoot(),
  });
  session.rememberWrite(document);
  session.publishSavedDocument(document, event.sender);
  return document;
});
ipcMain.handle('meetings:manage-file', async (event, request) => {
  const session = sessionForSender(event.sender);
  if (windowSessions.get(event.sender.id)?.fileName) throw Error('Open a folder to manage files.');
  const result = await manageFile(session.requireWorkspaceRoot(), request, (path) =>
    shell.trashItem(path),
  );
  if (request.type === 'checkDeleteFolder') return result;
  if ('document' in result) {
    session.rememberWrite(result.document);
    session.publishSavedDocument(result.document, event.sender);
  } else {
    if (request.type === 'renameFolder' && request.folder !== result.folder) {
      session.folderRenamed(request.folder, result.folder, event.sender);
    }
    session.scheduleWorkspaceMetadataChange();
  }
  return result;
});
ipcMain.handle('meetings:delete-document', (event, { path, baseHash, allowOffline }) =>
  deleteDocument({
    path,
    baseHash,
    allowOffline: allowOffline === true,
    remove: (file) => shell.trashItem(file),
    root: sessionForSender(event.sender).requireWorkspaceRoot(),
  }),
);
ipcMain.handle('meetings:complete-interview', (event, request) =>
  deleteInterview({ ...request, root: sessionForSender(event.sender).requireWorkspaceRoot() }),
);
ipcMain.handle('meetings:save-document', async (event, request) => {
  const result = await sessionForSender(event.sender).saveDocument(request, event.sender);
  reportClosingSaveFailure(event.sender, result);
  return result;
});
ipcMain.on('meetings:close-ready', (event) => {
  if (closingWindowIds.has(event.sender.id)) {
    sendToWebContents(event.sender, 'meetings:retry-close');
  }
});
ipcMain.on('meetings:save-document-sync', (event, request) => {
  const { keepalive, ...saveRequest } = request;
  const result = sessionForSender(event.sender).saveDocumentSync(saveRequest, event.sender);
  if (keepalive && closingWindowIds.has(event.sender.id)) {
    if (result.status !== 'saved') {
      cancelQuit();
      sendToWebContents(
        event.sender,
        'meetings:close-blocked',
        result.status === 'conflict'
          ? 'Idee could not close because the file changed on disk. Resolve the conflict to finish closing.'
          : `Idee could not close because saving failed: ${result.error}`,
      );
    }
  }
  event.returnValue = result;
});
ipcMain.handle('meetings:format-document', (event, request) => {
  const session = windowSessions.get(event.sender.id);
  if (granted.get(session)?.has(request.path)) {
    const target = attachedTarget(session.attachments, request.path);
    if (target)
      return formatText(target.folder.root, { ...request, path: target.path }, 'attachment');
    return formatText(session.workspaceRoot, request, !!session.fileName);
  }
  return formatDocumentContent({
    ...request,
    root: sessionForSender(event.sender).documentRoot(request.path),
  });
});
ipcMain.handle('meetings:restore-document', async (event, request) => {
  const session = sessionForSender(event.sender);
  const document = await restoreDocument({
    ...request,
    root: session.documentRoot(request.path),
  });
  session.rememberWrite(document);
  session.publishSavedDocument(document, event.sender);
  return document;
});

// Only a native picker or Finder drop grants access outside a workspace. The main
// process owns the index, so a renderer cannot invent a path to read or save.
const textReaders = new WeakMap();
ipcMain.handle('notes:index', async (event) => {
  const session = windowSessions.get(event.sender.id);
  if (session?.fileName) return validTextPath(session.fileName, true) ? [session.fileName] : [];
  const workspace = sessionForSender(event.sender);
  const files = await workspace.textIndex();
  if (workspace !== sessionForSender(event.sender)) throw Error('The project changed.');
  return [...files];
});
async function openText(event, path, preload) {
  const session = windowSessions.get(event.sender.id);
  if (!session?.workspaceRoot) throw Error('Choose a file first.');
  const root = session.workspaceRoot;
  const target = attachedTarget(session.attachments, path);
  const directory = target?.folder.root ?? root;
  // Even listing cloud folders can require fetching remote metadata.
  if (preload && /\/Library\/(Mobile Documents|CloudStorage)(\/|$)/.test(directory)) return;
  if (target) {
    const files = await indexFolder(event.sender, session, target.folder);
    if (!files.has(target.path)) throw Error('File is unavailable or ignored.');
  } else if (session.fileName) {
    if (session.fileName !== path) throw Error('Choose that file in the picker.');
  } else {
    const files = await sessionForSender(event.sender).textIndex();
    if (!files.has(path)) throw Error('File is unavailable or ignored.');
  }
  const file = target?.path ?? path;
  const scope = target ? 'attachment' : !!session.fileName;
  if (session.workspaceRoot !== root || (target && !session.attachments?.includes(target.folder))) {
    throw Error('The folder changed.');
  }
  if (!textReaders.has(session)) textReaders.set(session, createTextReader());
  const reader = textReaders.get(session);
  if (preload) {
    reader.preload(directory, file, scope);
    return;
  }
  const document = await reader.open(directory, file, scope);
  if (target && !session.attachments?.includes(target.folder)) throw Error('Folder closed.');
  if (session.workspaceRoot !== root) throw Error('The project changed.');
  const opened = granted.get(session) ?? new Set();
  opened.add(path);
  granted.set(session, opened);
  return { ...document, path };
}
ipcMain.handle('notes:read-text', (event, path) => openText(event, path, false));
ipcMain.on('notes:preload-text', (event, path) => {
  // Stale search hits, removed folders and unreadable files are normal here.
  void openText(event, path, true).catch(() => {});
});
ipcMain.handle('notes:save-text', async (event, request) => {
  const session = windowSessions.get(event.sender.id);
  if (!session || !granted.get(session)?.has(request.path))
    throw Error('Open the file before saving.');
  const target = attachedTarget(session.attachments, request.path);
  const result = target
    ? await saveText(target.folder.root, { ...request, path: target.path }, 'attachment')
    : await saveText(session.workspaceRoot, request, !!session.fileName);
  result.document.path = request.path;
  reportClosingSaveFailure(event.sender, result);
  return result;
});

function addToWindow(sender, paths) {
  const session = windowSessions.get(sender.id);
  try {
    const folders = attachFolders(session, paths, checkFolder);
    persistOpenWindows();
    sendToWebContents(sender, 'notes:folders', { folders, reveal: true });
  } catch (error) {
    sendToWebContents(sender, 'notes:folders', { error: error.message });
  }
}
ipcMain.on('notes:drop-folders', (event, paths) => addToWindow(event.sender, paths));

const indexFolder = (sender, session, folder) =>
  folderIndex(folder, (path, refresh) => {
    if (sender.isDestroyed() || !session.attachments?.includes(folder)) return;
    if (refresh) sendToWebContents(sender, 'notes:folder-index', folder.id);
    else if (
      session.textPath?.startsWith(prefix(folder)) &&
      (!path || prefix(folder) + path === session.textPath)
    )
      sendToWebContents(sender, 'notes:text-changed', session.textPath);
  });

ipcMain.handle('notes:list-folder', async (event, id) => {
  const session = windowSessions.get(event.sender.id);
  const folder = session?.attachments?.find((item) => item.id === id);
  if (!folder) throw Error('Folder closed.');
  const files = await indexFolder(event.sender, session, folder);
  return session.attachments?.includes(folder) ? [...files] : [];
});
ipcMain.handle('notes:folder-action', (event, id, action) => {
  const session = windowSessions.get(event.sender.id);
  const folder = session?.attachments?.find((item) => item.id === id);
  if (!folder) return;
  if (action === 'window')
    return openPath(folder.root, BrowserWindow.fromWebContents(event.sender));
  if (action === 'close') {
    const belongs = (key) => key?.startsWith(prefix(folder));
    // The editor flushed before requesting close. Persist the fallback here too,
    // since the next renderer layout update can arrive after this request.
    if (belongs(session.textPath)) {
      if (validTextPath(session.fileName, true)) session.textPath = session.fileName;
      else delete session.textPath;
    }
    session.attachments = session.attachments.filter((item) => item !== folder);
    session.tabs = session.tabs?.filter((path) => !belongs(path));
    for (const path of granted.get(session) ?? [])
      if (belongs(path)) granted.get(session).delete(path);
    disposeFolder(folder);
  } else if (action === 'tree' || action === 'open') folder.view = action;
  else if (action === 'Markdown' || action === 'Document') folder.mode = action;
  else return;
  persistOpenWindows();
  sendToWebContents(event.sender, 'notes:folders', { folders: describeFolders(session) });
});
const openPath = (path, sourceWindow = BrowserWindow.getFocusedWindow()) => {
  try {
    const folder = isWorkspaceRoot(path);
    const root = realpathSync(folder ? path : dirname(path));
    const fileName = folder ? undefined : basename(path);
    if (folder) {
      checkFolder(root);
    } else if (validTextPath(fileName, true)) {
      resolveText(root, fileName, true);
    } else {
      const { absolutePath } = resolveDocumentPath(root, fileName);
      if (!existsSync(absolutePath)) throw new Error('The file is no longer available.');
    }
    const existing = BrowserWindow.getAllWindows().find((window) => {
      const session = windowSessions.get(window.webContents.id);
      return session?.workspaceRoot === root && session.fileName === fileName;
    });
    if (existing) {
      if (backgroundTest) return;
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }
    createWindow({
      sourceWindow,
      restoredSession: {
        workspaceRoot: root,
        recoveryId: randomUUID(),
        ...(fileName
          ? {
              fileName,
              ...(validTextPath(fileName, true)
                ? { textPath: fileName }
                : { activePath: fileName }),
            }
          : {
              project: !readWorkspacePaths().includes(root),
            }),
      },
    });
  } catch (error) {
    if (backgroundTest) throw error;
    dialog.showErrorBox('Could not open file or folder', error.message);
  }
};

ipcMain.handle('notes:open-local-link', async (event, from, href) => {
  const session = windowSessions.get(event.sender.id);
  const parent = BrowserWindow.fromWebContents(event.sender);
  if (!parent || !session || (from?.startsWith(':') && !granted.get(session)?.has(from))) {
    throw Error('Open a note first.');
  }
  return openLocalLink(session, from, href, {
    confirmOutside: async (target) => {
      const { response } = await dialog.showMessageBox(parent, {
        buttons: ['Open', 'Cancel'],
        cancelId: 1,
        defaultId: 1,
        message: 'Open a file outside this folder?',
        detail: target,
      });
      return response === 0;
    },
    openFile: (target) => openPath(target, parent),
    openDefault: (target) => shell.openPath(target),
  });
});

const pickMarkdown = async (parent) => {
  const options = {
    title: 'Open file',
    properties: ['openFile', 'multiSelections'],
  };
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  if (!result.canceled) for (const path of result.filePaths) openPath(path, parent);
};
ipcMain.handle('meetings:open-markdown', (event) =>
  pickMarkdown(BrowserWindow.fromWebContents(event.sender)),
);

const fileArguments = (argv, cwd) => {
  // Only the CLI explicitly names folders and text files. Other launches may
  // include an app directory or Chromium switches that aren't user targets.
  const start = argv.indexOf('--idee-open');
  if (start !== -1) return argv.slice(start + 1).filter(isAbsolute);
  return argv
    .slice(1)
    .flatMap((arg, index) =>
      argv[index] !== '--workspace' && !arg.startsWith('-') && /\.(md|markdown)$/i.test(arg)
        ? [resolve(cwd, arg)]
        : [],
    );
};
const launchFiles = fileArguments(process.argv, process.cwd());
const pendingFiles = [];
let ready = false;
const requestFile = (path) => (ready ? openPath(path) : pendingFiles.push(path));

let commands = 0;
async function runTerminalCommand(directory) {
  commands++;
  try {
    await require('./cli-service.cjs').serveCommand(
      directory,
      captureService,
      (root) => {
        if (serviceOnly) startDesktop();
        openCapture(root);
      },
      checkFolder,
    );
  } catch (error) {
    console.error('Could not connect to the terminal:', error);
  } finally {
    commands--;
    if (serviceOnly)
      setTimeout(() => {
        if (serviceOnly && !commands) app.exit();
      }, 250);
  }
}

function startDesktop() {
  if (serviceOnly && !backgroundTest && process.platform === 'darwin')
    app.setActivationPolicy('regular');
  serviceOnly = false;
  nativeTheme.on('updated', () => {
    updateSystemAccent();
    if (process.platform === 'darwin') return;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.setBackgroundColor(windowBackground());
    }
  });
  if (process.platform === 'darwin') {
    colorPreferencesSubscription = systemPreferences.subscribeNotification(
      'AppleColorPreferencesChangedNotification',
      updateSystemAccent,
    );
  } else {
    systemPreferences.on('accent-color-changed', updateSystemAccent);
  }
  const resolvedWorkspaceRoot = resolveWorkspaceRoot();
  workspaceRoot = resolvedWorkspaceRoot ?? '';
  capturePanel.restore();
  Menu.setApplicationMenu(buildApplicationMenu());
  const openWindows = readOpenWindows(app.getPath('userData'));
  const files = [...pendingFiles, ...launchFiles];
  if (openWindows.length) {
    for (const session of openWindows) {
      // Quitting during setup saves an empty window. An explicit open
      // should bypass it while still restoring real files and workspaces.
      if (files.length && !session.workspaceRoot) continue;
      createWindow({ restoredSession: session });
    }
    if (
      explicitWorkspaceRoot &&
      !openWindows.some((session) => session.workspaceRoot === explicitWorkspaceRoot)
    ) {
      createWindow();
    }
  } else if (!files.length) {
    createWindow({ restoredSession: { recoveryId: 'primary', workspaceRoot } });
  }
  ready = true;
  files.forEach((path) => openPath(path));
}
const lock =
  !squirrelStartup &&
  app.requestSingleInstanceLock(commandDirectory ? { commandDirectory } : { files: launchFiles });
if (squirrelStartup || !lock) {
  app.quit();
} else {
  app.setName('Idee');
  app.on('open-file', (event, path) => {
    event.preventDefault();
    requestFile(path);
    if (serviceOnly && app.isReady()) startDesktop();
  });
  app.on('second-instance', (_event, argv, cwd, data) => {
    if (data?.commandDirectory) {
      void runTerminalCommand(data.commandDirectory);
      return;
    }
    const files = data?.files ?? fileArguments(argv, cwd);
    files.forEach(requestFile);
    if (serviceOnly) startDesktop();
    if (files.length) return;
    const window = BrowserWindow.getAllWindows().find((win) =>
      windowSessions.has(win.webContents.id),
    );
    if (window && !backgroundTest) {
      if (window.isMinimized()) {
        window.restore();
      }
      window.show();
      window.focus();
    }
  });
  app.on('ready', () => {
    if (commandDirectory) void runTerminalCommand(commandDirectory);
    if (!serviceOnly || pendingFiles.length) startDesktop();
  });
  app.on('activate', () => {
    if (serviceOnly) return;
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
  app.on('before-quit', () => {
    if (!quitSessions) {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          const session = windowSessions.get(window.webContents.id);
          if (session) {
            session.bounds = captureWindowBounds(window);
          }
        }
      }
      // Keep references so late layout updates and lifecycle flushes remain current.
      quitSessions = new Map(windowSessions);
    }
    persistOpenWindows();
  });
  app.on('will-quit', () => {
    if (colorPreferencesSubscription !== null) {
      systemPreferences.unsubscribeNotification(colorPreferencesSubscription);
    }
    persistOpenWindows();
    for (const session of workspaceSessions.values()) {
      session.stopWorkspaceWatchers();
    }
  });
  app.on('window-all-closed', () => {
    if (quitSessions || process.platform !== 'darwin') {
      app.quit();
    }
  });
}
