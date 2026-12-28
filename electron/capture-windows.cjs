const { randomUUID } = require('node:crypto');
const { realpathSync } = require('node:fs');
const { join, relative } = require('node:path');
const { attachedTarget, prefix } = require('./attached-folders.cjs');
const { normalizeDocumentPath } = require('./document-service.cjs');

// Resolve the same file through a workspace, a single-file window and attached
// folders. Only send paths relative to folders the receiver already owns.
function captureTargets(windows, root, path) {
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  // Resolve the workspace alias even while the file is temporarily absent.
  const target = real(join(real(root), path));
  const results = [];
  for (const [id, session] of windows) {
    const match = (directory) => relative(real(directory), target).replaceAll('\\', '/');
    if (session.workspaceRoot) {
      const key = match(session.workspaceRoot);
      if (
        key &&
        normalizeDocumentPath(key) === key &&
        (!session.fileName || real(join(session.workspaceRoot, session.fileName)) === target)
      ) {
        results.push({ id, path: session.fileName ?? key });
      }
    }
    for (const folder of session.attachments ?? []) {
      const key = match(folder.root);
      if (key && normalizeDocumentPath(key) === key)
        results.push({ id, path: prefix(folder) + key });
    }
  }
  return results;
}

// The existing session layout owns the editor preference. An active document
// wins over an open tab, then use the frontmost editor or last saved layout.
function captureMode(windows, root, path, order, fallback) {
  const mode = (session, key) =>
    attachedTarget(session.attachments, key)?.folder.mode ?? session.layout?.editorMode;
  const targets = path ? captureTargets(windows, root, path) : [];
  const open = targets.flatMap(({ id, path }) => {
    const session = windows.get(id);
    const active = (session.textPath ?? session.activePath ?? session.fileName) === path;
    return active || session.tabs?.includes(path) || session.fileName === path
      ? [{ id, active, mode: mode(session, path) }]
      : [];
  });
  const priority = (id) => (order.indexOf(id) < 0 ? Infinity : order.indexOf(id));
  open.sort((a, b) => Number(b.active) - Number(a.active) || priority(a.id) - priority(b.id));
  const current = windows.get(order[0]) ?? windows.values().next().value;
  const selected = open[0]?.mode ?? (current && mode(current, current.textPath)) ?? fallback?.();
  return selected === 'Markdown' ? 'Markdown' : 'Document';
}

function captureWindows(windows, ipcMain, contents) {
  const pending = new Map();
  ipcMain.on('notes:capture-result', (event, token, result) => {
    const request = pending.get(token);
    if (request && request.id === event.sender.id) request.finish(result);
  });
  function ask(id, channel, path) {
    return new Promise((resolve) => {
      const token = randomUUID();
      const finish = (result) => {
        clearTimeout(timer);
        pending.delete(token);
        resolve(result);
      };
      const timer = setTimeout(() => finish(false), 5000);
      pending.set(token, { id, finish });
      const receiver = contents.fromId(id);
      if (!receiver || receiver.isDestroyed()) finish(false);
      else receiver.send(channel, { path, token });
    });
  }
  return {
    clients: (root, path) =>
      captureTargets(windows, root, path).map(({ id, path }) => ({
        prepare: () => ask(id, 'notes:capture-prepare', path),
        flush: () => ask(id, 'notes:capture-flush', path),
      })),
    publish: (root, document) => {
      for (const { id, path } of captureTargets(windows, root, document.path)) {
        const receiver = contents.fromId(id);
        if (!receiver || receiver.isDestroyed()) continue;
        if (path.startsWith(':')) receiver.send('notes:text-changed', path);
        else
          receiver.send('meetings:document-change', {
            deleted: false,
            document: { ...document, path },
            path,
          });
      }
    },
  };
}

module.exports = { captureMode, captureTargets, captureWindows };
