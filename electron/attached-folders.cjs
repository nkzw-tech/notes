const { randomUUID } = require('node:crypto');
const { watch, realpathSync, statSync } = require('node:fs');
const { basename, dirname, isAbsolute } = require('node:path');
const { normalizeDocumentPath } = require('./document-service.cjs');
const { folderDisplayName } = require('./liquid-glass.cjs');
const { listTextFiles, validTextPath } = require('./text-files.cjs');

// A leading colon cannot occur in a workspace path. Only the main process
// resolves these window-local keys to folders selected by the user.
const prefix = (folder) => ':' + folder.id + '/';
const attachedTarget = (folders, key) => {
  if (typeof key !== 'string' || !key.startsWith(':')) return;
  const folder = folders?.find((item) => key.startsWith(prefix(item)));
  if (!folder) return;
  const path = key.slice(prefix(folder).length);
  if (validTextPath(path) || (path && normalizeDocumentPath(path) === path))
    return { folder, path };
};

function restoreFolders(saved, root) {
  const result = [];
  if (!Array.isArray(saved)) return result;
  for (const item of saved) {
    if (
      !item ||
      typeof item.root !== 'string' ||
      !isAbsolute(item.root) ||
      item.root === root ||
      !/^[0-9a-f-]{36}$/.test(item.id) ||
      result.some((f) => f.id === item.id || f.root === item.root)
    )
      continue;
    result.push({
      id: item.id,
      root: item.root,
      view: item.view === 'open' ? 'open' : 'tree',
      mode: item.mode === 'Document' ? 'Document' : 'Markdown',
    });
  }
  return result;
}

function describeFolders(session) {
  const folders = session?.attachments ?? [];
  const names = folders.map(({ root }) => folderDisplayName(root));
  return folders.map(({ id, root, view, mode }, index) => {
    const name = names[index];
    const duplicate = names.indexOf(name) !== names.lastIndexOf(name);
    return { id, view, mode, name: duplicate ? basename(dirname(root)) + '/' + name : name };
  });
}

// Cache names, never contents, and never serialize handles or file inventories.
const indexes = new WeakMap();
const watchers = new WeakMap();
function attachFolders(session, paths, checkFolder) {
  if (!session?.workspaceRoot) throw Error('Open a folder or file first.');
  const roots = [
    ...new Set(
      paths.map((path) => {
        const root = realpathSync(path);
        checkFolder(root);
        if (!statSync(root).isDirectory()) throw Error('Choose a folder.');
        return root;
      }),
    ),
  ];
  const folders = (session.attachments ??= []);
  for (const root of roots) {
    if (
      (!session.fileName && root === session.workspaceRoot) ||
      folders.some((f) => f.root === root)
    )
      continue;
    folders.push({ root, id: randomUUID(), view: 'tree', mode: 'Markdown' });
  }
  return describeFolders(session);
}
function watchFolder(folder, notify) {
  if (watchers.has(folder)) return;
  let timer;
  try {
    const watcher = watch(
      folder.root,
      { recursive: true, persistent: false },
      (event, filename) => {
        const path = filename?.toString().replaceAll('\\', '/');
        if (path && !path.endsWith('.gitignore') && /(^|\/)(\.|node_modules\/)/.test(path)) return;
        notify(path, false);
        if (!path || event === 'rename' || path.endsWith('.gitignore')) {
          indexes.delete(folder);
          clearTimeout(timer);
          timer = setTimeout(() => notify(undefined, true), 180);
        }
      },
    );
    watcher.on('error', () => {
      disposeFolder(folder);
    });
    watchers.set(folder, () => {
      clearTimeout(timer);
      watcher.close();
    });
  } catch {
    /* Read and save still work on volumes without native watching. */
  }
}
function disposeFolder(folder) {
  watchers.get(folder)?.();
  watchers.delete(folder);
  indexes.delete(folder);
}
async function folderIndex(folder, notify) {
  if (!folder || realpathSync(folder.root) !== folder.root) throw Error('Folder unavailable.');
  watchFolder(folder, notify);
  if (!indexes.has(folder)) {
    const request = listTextFiles(folder.root, true).then((paths) => new Set(paths));
    indexes.set(folder, request);
    request.catch(() => {
      if (indexes.get(folder) === request) indexes.delete(folder);
    });
  }
  return indexes.get(folder);
}
module.exports = {
  attachedTarget,
  attachFolders,
  describeFolders,
  disposeFolder,
  folderIndex,
  restoreFolders,
  prefix,
};
