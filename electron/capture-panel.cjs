const { statSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { prependParts } = require('./capture-service.cjs');
const { listDocumentPaths, normalizeDocumentPath } = require('./document-service.cjs');

const { captureMode } = require('./capture-windows.cjs');
const { capturePanel } = require('./liquid-glass.cjs');
const { readWindowState } = require('./window-state.cjs');
const { captureShortcut } = require('./capture-shortcut.cjs');

function captureBounds(area, position = 8, wide = false) {
  const width = Math.min(wide ? 680 : 490, area.width);
  const height = Math.min(wide ? 410 : 216, area.height);
  const coordinate = (slot, space) =>
    Math.round([Math.min(20, space / 2), space / 2, Math.max(space - 20, space / 2)][slot]);
  return {
    x: area.x + coordinate(position % 3, area.width - width),
    y: area.y + coordinate(Math.floor(position / 3), area.height - height),
    width,
    height,
  };
}

function createPanel({
  screen,
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  service,
  readWorkspacePaths,
  recordingShortcut,
  sessions,
  folderDisplayName,
  openFile,
  background,
}) {
  const panels = new Map();
  let standby;
  let enabled = false;
  function syncStandby() {
    if (!enabled || !sessions.size) {
      standby?.window.destroy();
    } else if (!panels.size) {
      standby = create();
    }
  }
  function start(panel) {
    const { root, path, placement, window } = panel;
    if (root && panel.listening) {
      window.webContents.send('idee:capture-session', {
        root,
        name: folderDisplayName(root),
        placement,
        path: path ?? undefined,
      });
    }
  }
  ipcMain.on('idee:capture-listening', (event) => {
    const panel = panels.get(event.sender.id);
    if (!panel || panel.listening) return;
    panel.listening = true;
    start(panel);
  });
  function show(window) {
    if (background || window.isDestroyed()) return;
    if (process.platform === 'darwin') capturePanel(window, 'show');
    window.show();
  }

  const open = (root = service.getDefault()) => {
    const { position = 8, placement = 'append', path, root: configured } = service.preferences();
    const target = root === configured ? (path ?? null) : null;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    if (!root) throw Error('Choose a capture workspace in Settings.');
    for (const entry of panels.values()) {
      if (entry.root === root) {
        if (entry.path !== target || entry.placement !== placement) {
          entry.path = target;
          entry.placement = placement;
          entry.wide = false;
          entry.ready = false;
          entry.listening = false;
          // The renderer recovers nonempty drafts and guards pending writes on unload.
          entry.window.webContents.reload();
        }
        entry.position = position;
        entry.window.setBounds(captureBounds(area, position, entry.wide));
        if (entry.ready) show(entry.window);
        return;
      }
    }
    const bounds = captureBounds(area, position);
    const panel = standby ?? create(bounds);
    if (standby) {
      standby = undefined;
      panel.window.setBounds(bounds);
    }
    Object.assign(panel, {
      root,
      position,
      placement,
      path: target,
      wide: false,
      ready: false,
      expanding: false,
    });
    start(panel);
  };
  function create(bounds = captureBounds(screen.getPrimaryDisplay().workArea)) {
    const window = new BrowserWindow({
      ...bounds,
      show: false,
      alwaysOnTop: true,
      frame: false,
      fullscreenable: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      autoHideMenuBar: true,
      title: 'Quick capture',
      // Let the composer take keyboard focus without activating Idee's workspace.
      ...(process.platform === 'darwin'
        ? { type: 'panel', vibrancy: 'popover', transparent: true }
        : {}),
      webPreferences: {
        preload: join(__dirname, 'capture-preload.cjs'),
        // A hidden panel must finish its first frame before it can be revealed.
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    if (process.platform === 'darwin') {
      // Keep capture on the current Space, including over a full-screen app.
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }
    const id = window.webContents.id;
    const panel = { window, listening: false };
    panels.set(id, panel);
    window.on('closed', () => {
      if (standby?.window === window) standby = undefined;
      panels.delete(id);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (e) => e.preventDefault());
    window.webContents.once('did-fail-load', () => {
      if (standby?.window === window) window.destroy();
      else show(window);
    });
    window.webContents.once('render-process-gone', () => window.destroy());
    void window.loadURL(
      process.env.ELECTRON_RENDERER_URL ??
        pathToFileURL(join(__dirname, '../dist/index.html')).href,
    );
    return panel;
  }
  const entry = (event) => {
    const panel = panels.get(event.sender.id);
    if (!panel?.root) throw Error('Open quick capture first.');
    return panel;
  };
  const shortcut = captureShortcut({
    app,
    service,
    globalShortcut,
    open() {
      const focused = BrowserWindow.getFocusedWindow();
      if (focused && recordingShortcut.has(focused.webContents)) {
        focused.webContents.send('idee:record-current-shortcut');
        return;
      }
      const root = service.getDefault();
      if (!root) return;
      if (focused && panels.get(focused.webContents.id)?.root === root) {
        focused.webContents.send('idee:capture-dismiss');
        return;
      }
      open(root);
    },
  });
  ipcMain.handle('idee:capture-settings', async (event, change) => {
    const session = sessions.get(event.sender.id);
    if (!session?.workspaceRoot || session.fileName) throw Error('Open a workspace first.');
    const roots = new Set([session.workspaceRoot, ...readWorkspacePaths()]);
    if (!change) {
      const { root, path } = service.preferences();
      if (root && path) await service.clearDeletedDefault(root, path);
    }
    const current = service.getDefault();
    // A file or global shortcut needs a stable destination even after the window closes.
    const destination = current ?? session.workspaceRoot;
    if (current) roots.add(current);
    let update;
    if (change?.type === 'workspace') {
      const root = change.root;
      if (
        root !== null &&
        (!roots.has(root) || !statSync(root, { throwIfNoEntry: false })?.isDirectory())
      )
        throw Error('Choose an available workspace.');
      update = { root, path: null };
    } else if (change?.type === 'file') {
      if (destination !== change.root) throw Error('Choose the workspace again.');
      if (
        change.path !== null &&
        (!change.path || normalizeDocumentPath(change.path) !== change.path)
      )
        throw Error('Choose a Markdown file.');
      update = { root: destination, path: change.path };
    } else if (change?.type === 'placement' && ['append', 'prepend'].includes(change.value)) {
      update = { placement: change.value };
    } else if (
      change?.type === 'position' &&
      Number.isInteger(change.value) &&
      change.value >= 0 &&
      change.value <= 8
    ) {
      update = { position: change.value };
    } else if (change?.type === 'try') {
      open(destination);
    } else if (change?.type === 'shortcut') {
      update = { shortcut: change.value, customShortcut: true };
    } else if (change?.type === 'enabled') {
      update = {
        root: change.value === true ? destination : current,
        enabled: change.value === true,
      };
    }
    const state = shortcut.update(update);
    if (enabled !== state.enabled) {
      enabled = state.enabled;
      syncStandby();
    }
    return {
      ...state,
      currentRoot: session.workspaceRoot,
      workspaces: [...roots].map((root) => ({ root, name: folderDisplayName(root) })),
    };
  });
  ipcMain.handle('idee:capture-files', async (event, root) => {
    const session = sessions.get(event.sender.id);
    if (
      !session?.workspaceRoot ||
      session.fileName ||
      root !== (service.getDefault() ?? session.workspaceRoot)
    )
      throw Error('Choose a workspace first.');
    return listDocumentPaths(root);
  });
  ipcMain.handle('idee:capture-mode', (event, path) => {
    const { root } = entry(event);
    if (path !== undefined && (!path || normalizeDocumentPath(path) !== path))
      throw Error('Choose a Markdown file.');
    const order = BrowserWindow.getAllWindows()
      .filter((win) => sessions.has(win.webContents.id))
      .map((win) => ({
        id: win.webContents.id,
        rank: win.isFocused() ? -1 : (capturePanel(win, 'order') ?? Infinity),
      }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ id }) => id);
    return captureMode(
      sessions,
      root,
      path,
      order,
      () => readWindowState(app.getPath('userData'))?.layout?.editorMode,
    );
  });
  ipcMain.handle('idee:capture-destination', async (event, path) => {
    const { root } = entry(event);
    if (await service.clearDeletedDefault(root, path)) return {};
    const note = await service.read(root, path).catch(() => null);
    return { path, baseHash: note?.hash };
  });
  ipcMain.handle('idee:capture-list', async (event) => {
    const { root, placement } = entry(event);
    const notes = await service.list(root);
    return notes
      .filter((d) => d.hash !== 'cloud-only')
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .map(({ path, hash, content }) => {
        if (placement === 'prepend') {
          const { heading, rest } = prependParts(content);
          return { path, hash, heading, ending: rest.trimStart().slice(0, 400) };
        }
        return { path, hash, ending: content.trimEnd().slice(-400) };
      });
  });
  // Electron's ready-to-show can precede even the first editor commit.
  ipcMain.on('idee:capture-ready', (event) => {
    const panel = panels.get(event.sender.id);
    if (!panel?.root || panel.ready) return;
    panel.ready = true;
    show(panel.window);
  });
  ipcMain.on('idee:capture-resize', (event, wide) => {
    const panel = panels.get(event.sender.id);
    if (!panel?.root) return;
    const { window } = panel;
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    panel.wide = !!wide;
    window.setBounds(captureBounds(area, panel.position, panel.wide));
  });
  ipcMain.handle('idee:capture-open', async (event, path) => {
    const panel = entry(event);
    if (path !== undefined) {
      if (!path || normalizeDocumentPath(path) !== path) throw Error('Choose a Markdown file.');
      await service.read(panel.root, path);
    }
    openFile(path ? join(panel.root, path) : panel.root);
    panel.expanding = true;
  });
  ipcMain.on('idee:capture-close', (event) => {
    const panel = panels.get(event.sender.id);
    if (!panel?.root) return;
    if (!panel.expanding && !background && process.platform === 'darwin') {
      capturePanel(panel.window, 'dismiss');
    }
    panel.window.hide();
    if (enabled && sessions.size && !standby && panel.ready) {
      // Discard the entire editing session, keeping only the window and loaded code.
      standby = { window: panel.window, listening: true };
      panels.set(event.sender.id, standby);
      event.sender.send('idee:capture-session', null);
    } else {
      panel.window.close();
    }
  });
  ipcMain.handle(
    'idee:capture-save',
    async (
      event,
      { text, image, id, path, baseHash, attachment, placement, useDefault },
      expand,
    ) => {
      const { root } = entry(event);
      if (path && (!baseHash || normalizeDocumentPath(path) !== path))
        throw Error('Choose the note again.');
      const saved = await service.save({
        placement,
        useDefault,
        attachment,
        image,
        root,
        id,
        path,
        baseHash,
        text,
        title: !text.trim() ? 'Image' : undefined,
      });
      if (expand) {
        entry(event).expanding = true;
        openFile(join(root, saved.path));
      }
      return saved.path;
    },
  );
  return {
    open,
    syncStandby,
    restore() {
      enabled = shortcut.restore();
    },
  };
}
module.exports = { createPanel, captureBounds };
