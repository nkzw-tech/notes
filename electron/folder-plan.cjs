// @ts-check
const { link, lstat, mkdir, readdir, rmdir, unlink } = require('node:fs/promises');
const { basename, join } = require('node:path');
const {
  DOCUMENT_DIRECTORIES,
  listDocumentPaths,
  resolveDocumentPath,
} = require('./document-service.cjs');

const inspectFolder = async (root) => {
  const paths = await listDocumentPaths(root);
  const populated = (await readdir(root)).some((name) => name !== '.DS_Store');
  return { paths, populated };
};

// Opening a folder never calls this. Only a confirmed, reviewed plan may move files.
const organizeFolder = async (root, paths, { directories, moves }) => {
  if (
    !Array.isArray(directories) ||
    !directories.includes('docs') ||
    directories.some((name) => !DOCUMENT_DIRECTORIES.has(name)) ||
    !Array.isArray(moves)
  )
    throw new Error('Review the workspace folders again.');
  const known = new Set(paths);
  const targets = new Set();
  const pending = [];
  for (const { path, directory } of moves) {
    if (!known.delete(path) || !directories.includes(directory))
      throw new Error('Review the selected Markdown files again.');
    const target = directory + '/' + basename(path);
    const source = resolveDocumentPath(root, path).absolutePath;
    const destination = resolveDocumentPath(root, target).absolutePath;
    if (targets.has(target.toLowerCase()) || (await exists(destination)))
      throw new Error('A file already exists at ' + target + '.');
    targets.add(target.toLowerCase());
    const info = await lstat(source);
    if (!info.isFile()) throw new Error('Select an existing Markdown file.');
    pending.push({ source, destination, info });
  }
  const created = [];
  const linked = [];
  const removed = [];
  try {
    for (const name of new Set(directories)) {
      const directory = join(root, name);
      if (await exists(directory)) {
        if (!(await lstat(directory)).isDirectory())
          throw new Error('Choose another folder for ' + name + '.');
      } else {
        await mkdir(directory);
        created.push(directory);
      }
    }
    // Reserve every name exclusively before removing any original directory entry.
    for (const entry of pending) {
      await link(entry.source, entry.destination);
      linked.push(entry);
    }
    for (const entry of linked) {
      const current = await lstat(entry.source);
      if (
        current.ino !== entry.info.ino ||
        current.dev !== entry.info.dev ||
        current.mtimeMs !== entry.info.mtimeMs ||
        !current.isFile()
      )
        throw new Error('A file changed during setup. Review the folder again.');
      await unlink(entry.source);
      removed.push(entry);
    }
  } catch (error) {
    for (const entry of linked.reverse()) {
      if (removed.includes(entry)) {
        try {
          await link(entry.destination, entry.source);
        } catch {
          continue;
        }
      }
      const info = await lstat(entry.destination).catch(() => null);
      if (info && info.ino === entry.info.ino && info.dev === entry.info.dev)
        await unlink(entry.destination).catch(() => {});
    }
    for (const directory of created) await rmdir(directory).catch(() => {});
    throw error;
  }
};
async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
module.exports = { inspectFolder, organizeFolder };
