// @ts-check

const cloud = require('./liquid-glass.cjs');
const { checkCloudWrite } = cloud;
const { createHash, randomUUID } = require('node:crypto');
const {
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} = require('node:fs');
const {
  open,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  stat,
  unlink,
} = require('node:fs/promises');
const { basename, dirname, relative, resolve, sep } = require('node:path');
const { prepareWorkspaceDocument } = require('./document-creation.cjs');
const { isIgnored, isSidebarText, rulesForDirectory } = require('./text-paths.cjs');
const { formatFile } = require('./format-options.cjs');

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const DOCUMENT_DIRECTORIES = new Set(['docs', 'interviews', 'meetings', 'people', 'reports']);
const pendingDocumentWrites = new Map();

/**
 * @template Value
 * @param {string} root
 * @param {string} path
 * @param {() => Promise<Value>} operation
 * @returns {Promise<Value>}
 */
const serializeDocumentWrite = async (root, path, operation) => {
  return serializeWrite(resolveDocumentPath(root, path).absolutePath, operation);
};

/** @template T
 * @param {string} key
 * @param {() => Promise<T>} operation */
const serializeWrite = async (key, operation) => {
  const previousWrite = pendingDocumentWrites.get(key) ?? Promise.resolve();
  /** @type {() => void} */
  let releaseWrite;
  const pendingWrite = new Promise((resolveWrite) => {
    releaseWrite = resolveWrite;
  });
  pendingDocumentWrites.set(key, pendingWrite);

  await previousWrite;
  try {
    return await operation();
  } finally {
    releaseWrite();
    if (pendingDocumentWrites.get(key) === pendingWrite) {
      pendingDocumentWrites.delete(key);
    }
  }
};

/** @param {string} path */
const syncDirectory = async (path) => {
  try {
    const directory = await open(dirname(path), 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } catch (error) {
    if (!['EINVAL', 'EPERM'].includes(error.code ?? '')) {
      throw error;
    }
  }
};

/** @param {string} path */
const syncDirectorySync = (path) => {
  let descriptor;
  try {
    descriptor = openSync(dirname(path), 'r');
    fsyncSync(descriptor);
  } catch (error) {
    if (!['EINVAL', 'EPERM'].includes(error.code ?? '')) {
      throw error;
    }
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  }
};

class DocumentConflictError extends Error {
  /** @param {StoredDocument} document */
  constructor(document) {
    super(`Document changed on disk: ${document.path}`);
    this.name = 'DocumentConflictError';
    this.document = document;
  }
}

/** @typedef {{content: string; hash: string; mtimeMs: number; path: string}} StoredDocument */

/** @param {string} content */
const hashContent = (content) => createHash('sha256').update(content).digest('hex');

const visibleDirectory = (name) =>
  name &&
  !name.startsWith('.') &&
  name !== 'node_modules' &&
  !name.includes(':') &&
  !name.includes('\\');

/** @param {string} value */
const normalizeDocumentPath = (value) => {
  if (typeof value !== 'string' || value.includes('\0')) return null;
  const normalized = value.replaceAll('\\', '/');
  const parts = normalized.split('/');
  const name = parts.pop();
  if (
    !name ||
    !parts.every(visibleDirectory) ||
    name.startsWith('.') ||
    name.startsWith('_') ||
    name.includes(':') ||
    !/\.(md|markdown)$/i.test(name) ||
    normalized.toLowerCase() === 'agents.md'
  ) {
    return null;
  }
  return normalized;
};

/** @param {string} root @param {string} documentPath */
const resolveDocumentPath = (root, documentPath) => {
  const normalized = normalizeDocumentPath(documentPath);
  if (!normalized) {
    throw new Error(`Invalid document path: ${documentPath}`);
  }

  const absolutePath = resolve(root, normalized);
  const relativePath = relative(resolve(root), absolutePath);
  if (
    relativePath.startsWith(`..${sep}`) ||
    relativePath === '..' ||
    relativePath.startsWith(sep)
  ) {
    throw new Error(`Document path escapes workspace: ${documentPath}`);
  }

  let current = root;
  for (const part of normalized.split('/')) {
    current = resolve(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) throw new Error('Linked Markdown paths cannot be opened.');
    if (current === absolutePath && info && !info.isFile())
      throw new Error('Choose a regular Markdown file.');
  }
  return { absolutePath, path: normalized };
};

/** @param {string} absolutePath @param {string} path @param {{baseHash:string;content:string}} [edit]
 * @returns {Promise<StoredDocument>} */
async function coordinatedNote(absolutePath, path, edit) {
  if (edit && (typeof edit.baseHash !== 'string' || typeof edit.content !== 'string')) {
    throw Error('Expected a document version and Markdown text.');
  }
  const result = await cloud.cloudDocument(absolutePath, edit?.baseHash, edit?.content);
  if (result.missing) {
    if (edit) throw Error('Download the note before editing.');
    return { path, hash: 'cloud-only', content: '', mtimeMs: 0 };
  }
  const { content, mtimeMs } = result;
  const record = { content, mtimeMs, path, hash: hashContent(content) };
  if (result.conflict) throw new DocumentConflictError(record);
  return record;
}

/** @param {string} root @param {string} documentPath @param {boolean | 'snapshot'} [listing] @returns {Promise<StoredDocument>} */
const readDocument = async (root, documentPath, listing = false) => {
  const resolved = resolveDocumentPath(root, documentPath);
  // A workspace inventory is an optimistic preview. Avoid hundreds of
  // coordination transactions at startup. The active note is revalidated on
  // open and a write always verifies its base inside the coordinator.
  if (listing === 'snapshot' && cloud.inCloudDrive(resolved.absolutePath)) {
    const state = await cloud.cloudRequest(resolved.absolutePath);
    if (state.missing) return { path: resolved.path, hash: 'cloud-only', content: '', mtimeMs: 0 };
  } else if (cloud.inCloudDrive(resolved.absolutePath)) {
    const record = await coordinatedNote(resolved.absolutePath, resolved.path);
    if (!listing && record.hash === 'cloud-only') throw Error('Download the note before editing.');
    return record;
  }
  const [content, fileStat] = await Promise.all([
    readFile(resolved.absolutePath, 'utf8'),
    stat(resolved.absolutePath),
  ]);
  if (!fileStat.isFile()) {
    throw new Error(`Not a file: ${documentPath}`);
  }
  return {
    content,
    hash: hashContent(content),
    mtimeMs: fileStat.mtimeMs,
    path: resolved.path,
  };
};

/** @param {string} root @param {string} documentPath @returns {StoredDocument} */
const readDocumentSync = (root, documentPath) => {
  const resolved = resolveDocumentPath(root, documentPath);
  const content = readFileSync(resolved.absolutePath, 'utf8');
  const fileStat = statSync(resolved.absolutePath);
  if (!fileStat.isFile()) {
    throw new Error(`Not a file: ${documentPath}`);
  }
  return {
    content,
    hash: hashContent(content),
    mtimeMs: fileStat.mtimeMs,
    path: resolved.path,
  };
};

/** @param {string} root */
const scanWorkspace = async (root, includeText = false) => {
  const textPaths = [];
  // Ignored directories can still contain Markdown. Only apply the text
  // index's ignore rules to the additional names, never to the notes.
  const textRules = new Map();
  if (includeText) textRules.set('', []);
  const paths = [];
  const folders = [''];
  // Walk independent directories together without flooding disk or iCloud.
  for (let offset = 0; offset < folders.length;) {
    const batch = folders.slice(offset, offset + 12);
    offset += batch.length;
    await Promise.all(
      batch.map(async (folder) => {
        const entries = await readdir(resolve(root, folder), { withFileTypes: true });
        const prefix = folder ? folder + '/' : '';
        const parents = textRules.get(folder);
        const rules = parents
          ? await rulesForDirectory(root, prefix, entries, parents).catch(() => null)
          : null;
        for (const entry of entries) {
          const path = prefix + entry.name;
          if (entry.isDirectory() && visibleDirectory(entry.name)) {
            folders.push(path);
            if (rules && !isIgnored(rules, path + '/')) textRules.set(path, rules);
          } else if (entry.isFile()) {
            if (normalizeDocumentPath(path) === path) paths.push(path);
            else if (rules && isSidebarText(path) && !isIgnored(rules, path)) textPaths.push(path);
          }
        }
      }),
    );
  }
  return { folders: folders.slice(1).sort(), paths: paths.sort(), textPaths: textPaths.sort() };
};

/** @param {string} root */
const listDocumentPaths = async (root) => (await scanWorkspace(root)).paths;

/** @param {string} root */
const readWorkspaceFiles = async (root, includeText = false) => {
  const { paths, folders, textPaths } = await scanWorkspace(root, includeText);
  const documents = [];
  // Bound concurrent reads when opening an existing library on iCloud Drive.
  for (let offset = 0; offset < paths.length; offset += 32) {
    documents.push(
      ...(await Promise.all(
        paths.slice(offset, offset + 32).map((path) => readDocument(root, path, 'snapshot')),
      )),
    );
  }
  return { documents, folders, textPaths };
};

/** @param {string} root */
const listDocuments = async (root) => (await readWorkspaceFiles(root)).documents;

/** @param {string} root @param {string} [localTarget] */
async function documentsForReferenceCheck(root, localTarget) {
  const docs = await listDocuments(root);
  return docs.filter((doc) => {
    if (doc.hash !== 'cloud-only') return true;
    if (doc.path === localTarget) throw Error('Download the note before deleting it.');
    if (!localTarget) throw Error('Download all notes before checking references for deletion.');
    return false;
  });
}

/** @param {string} name */
function checkName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    name.trim() !== name ||
    name.endsWith('.') ||
    /[\\/:]|\p{Cc}/u.test(name) ||
    !visibleDirectory(name)
  )
    throw new Error('Choose a visible name without slashes, colons or surrounding spaces.');
}

/** @param {string} root @param {string} folder */
function folderPrefix(root, folder) {
  if (typeof folder !== 'string' || folder.includes('\\')) throw new Error('Choose a folder.');
  const prefix = folder ? folder + '/' : '';
  // Apply the same workspace boundary and symlink checks as opening a note.
  if (normalizeDocumentPath(prefix + 'note.md') === null)
    throw new Error('Choose a visible folder.');
  let current = root;
  for (const part of folder ? folder.split('/') : []) {
    current = resolve(current, part);
    if (!lstatSync(current, { throwIfNoEntry: false })?.isDirectory())
      throw new Error('Choose an existing folder in this workspace.');
  }
  return prefix;
}

/**
 * @typedef {{folder:string;folders:string[];documents:Array<{path:string;hash:string}>}} FolderContents
 * @typedef {{images:number;pdfs:number;files:number;version:string}} FolderExtras
 * @typedef {(FolderContents & {type:'deleteFolder'; extras?:FolderExtras}) | (FolderContents & {type:'checkDeleteFolder'})} FolderDeletion
 * @param {string} root
 * @param {FolderDeletion} plan
 * @param {((file:string)=>Promise<void>) | undefined} trash
 */
async function handleFolderDeletion(root, plan, trash) {
  const { folder, folders, documents } = plan;
  if (!folder || !Array.isArray(folders) || !Array.isArray(documents))
    throw new Error('Choose a folder.');
  const prefix = folderPrefix(root, folder);
  const hashes = new Map(documents.map(({ path, hash }) => [path, hash]));
  const paths = [...hashes.keys()].sort();
  if (paths.some((path) => !path.startsWith(prefix) || normalizeDocumentPath(path) !== path)) {
    throw new Error('Choose files inside this folder.');
  }
  // Check names before asking for confirmation. Repeat under the write locks
  // with hashes at deletion time, even if a client skips the preview.
  async function verifyContents() {
    const changed = 'The folder changed. Review its contents before deleting it.';
    const pending = new Set(folders);
    const remaining = new Set(paths);
    const directories = [folder];
    const extras = { files: 0, images: 0, pdfs: 0, version: '' };
    // Fingerprint metadata without reading or downloading the attachments.
    const versions = [];
    for (const directory of directories) {
      if (!pending.delete(directory)) throw new Error(changed);
      folderPrefix(root, directory);
      for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
        const path = directory + '/' + entry.name;
        if (entry.isDirectory() && visibleDirectory(entry.name)) {
          directories.push(path);
        } else if (entry.isFile() && normalizeDocumentPath(path) === path) {
          if (!remaining.delete(path)) throw new Error(changed);
          if (plan.type === 'deleteFolder') {
            checkCloudWrite(resolveDocumentPath(root, path).absolutePath);
            if ((await readDocument(root, path)).hash !== hashes.get(path))
              throw new Error(changed);
          }
        } else if (trash && entry.isFile()) {
          if (entry.name === '.DS_Store') continue;
          const file = resolve(root, path);
          const info = await lstat(file, { bigint: true });
          if (!info.isFile()) throw new Error(changed);
          if (plan.type === 'deleteFolder') checkCloudWrite(file);
          versions.push(
            JSON.stringify([
              path,
              String(info.ino),
              String(info.size),
              String(info.ctimeNs),
              String(info.mtimeNs),
            ]),
          );
          if (/\.(?:avif|bmp|gif|heic|heif|ico|jpe?g|png|svg|tiff?|webp)$/i.test(path))
            extras.images++;
          else if (/\.pdf$/i.test(path)) extras.pdfs++;
          else extras.files++;
        } else {
          throw new Error('Move “' + path.slice(prefix.length) + '” out of this folder first.');
        }
      }
    }
    if (pending.size || remaining.size) throw new Error(changed);
    folderPrefix(root, folder);
    if (versions.length) extras.version = hashContent(JSON.stringify(versions.sort()));
    if (plan.type === 'deleteFolder' && extras.version !== (plan.extras?.version ?? ''))
      throw new Error(changed);
    return { directories, extras: versions.length ? extras : undefined };
  }
  if (plan.type === 'checkDeleteFolder') {
    const { extras } = await verifyContents();
    return extras ? { folder, extras } : { folder };
  }
  // Take the same locks, in the same order, as moves and saves in other windows.
  /** @param {number} index @returns {Promise<void>} */
  async function removeLocked(index) {
    if (index < paths.length)
      return serializeDocumentWrite(root, paths[index], () => removeLocked(index + 1));
    if (paths.length) {
      const names = paths.map((path) => path.slice(path.lastIndexOf('/') + 1));
      const linked = (await documentsForReferenceCheck(root)).find(
        (doc) => !doc.path.startsWith(prefix) && names.some((name) => doc.content.includes(name)),
      );
      if (linked)
        throw new Error('Remove references in ' + linked.path + ' before deleting this folder.');
    }
    const { directories } = await verifyContents();
    if (trash) {
      await trash(resolve(root, folder));
    } else {
      // Local preview has no system Trash. Never recursively remove an unchecked tree.
      for (const path of paths) await unlink(resolveDocumentPath(root, path).absolutePath);
      for (const dir of directories.reverse()) await rmdir(resolve(root, dir));
    }
    await syncDirectory(resolve(root, folder));
  }
  await removeLocked(0);
  return { folder };
}

/**
 * @typedef {FolderDeletion | {type: 'create'; folder: string; content?: string} | {type: 'folder' | 'renameFolder'; folder: string; name: string} |
 *   {type: 'move'; path: string; folder: string; baseHash: string} |
 *   {type: 'rename'; path: string; name: string; baseHash: string}} FileRequest
 * @param {string} root
 * @param {FileRequest} request
 * @param {(path:string)=>Promise<void>} [trash]
 * @returns {Promise<{document: StoredDocument} | {folder: string;extras?:FolderExtras}>}
 */
async function manageFile(root, request, trash) {
  if (request.type === 'deleteFolder' || request.type === 'checkDeleteFolder') {
    return handleFolderDeletion(root, request, trash);
  }
  if (request.type === 'create') {
    const prefix = folderPrefix(root, request.folder);
    for (let index = 0; ; ++index) {
      const path = prefix + (index ? `untitled (${index}).md` : 'untitled.md');
      const target = resolve(root, path);
      try {
        // Publish the whole first edit at once. Another window can claim the name
        // between this check and the exclusive link, so retry EEXIST below.
        if (lstatSync(target, { throwIfNoEntry: false })) continue;
        return { document: await restoreDocument({ content: request.content ?? '', path, root }) };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  }
  try {
    if (request.type === 'renameFolder') {
      const { folder, name } = request;
      if (!folder) throw new Error('Choose a folder inside this workspace.');
      checkName(name);
      folderPrefix(root, folder);
      const next = folder.slice(0, folder.lastIndexOf('/') + 1) + name;
      if (folder === next) return { folder };
      const source = resolve(root, folder);
      const target = resolve(root, next);
      const existing = lstatSync(target, { throwIfNoEntry: false });
      if (existing) {
        const info = lstatSync(source);
        // A case-only rename on a case-insensitive disk has the same identity.
        if (
          existing.dev !== info.dev ||
          existing.ino !== info.ino ||
          folder.toLowerCase() !== next.toLowerCase()
        ) {
          throw new Error('That name is already in use.');
        }
      }
      for (const path of pendingDocumentWrites.keys()) {
        if (path.startsWith(source + sep) || path.startsWith(target + sep)) {
          throw new Error('Wait for the files to finish saving and try again.');
        }
      }
      // Keep the checks and move together. Renaming the directory preserves
      // everything inside it, including files not listed in the notes tree.
      renameSync(source, target);
      return { folder: next };
    }
    if (request.type === 'folder') {
      checkName(request.name);
      const folder = folderPrefix(root, request.folder) + request.name;
      await mkdir(resolve(root, folder));
      return { folder };
    }
    if (request.type !== 'rename' && request.type !== 'move')
      throw new Error('Unknown file action.');
    const { path, baseHash } = request;
    if (!path || normalizeDocumentPath(path) !== path) throw new Error('Choose a Markdown file.');
    const split = path.lastIndexOf('/') + 1;
    if (request.type === 'rename') checkName(request.name);
    const next =
      request.type === 'rename'
        ? path.slice(0, split) + request.name
        : folderPrefix(root, request.folder) + path.slice(split);
    if (normalizeDocumentPath(next) !== next)
      throw new Error('Use a visible Markdown filename ending in .md or .markdown.');
    if (next === path) return { document: await readDocument(root, path) };

    // Always lock both paths in the same order, including during lifecycle saves.
    const [first, second] = [path, next].sort();
    return await serializeDocumentWrite(root, first, () =>
      serializeDocumentWrite(root, second, async () => {
        const source = resolveDocumentPath(root, path).absolutePath;
        const target = resolveDocumentPath(root, next).absolutePath;
        checkCloudWrite(source);
        const current = await readDocument(root, path);
        if (current.hash !== baseHash)
          throw new Error('The file changed on disk. Review it before moving or renaming it.');
        const info = lstatSync(source);
        const existing = lstatSync(target, { throwIfNoEntry: false });
        if (existing) {
          // A case-only rename on a case-insensitive volume aliases the same entry.
          if (
            request.type !== 'rename' ||
            info.dev !== existing.dev ||
            info.ino !== existing.ino ||
            info.nlink !== 1 ||
            path.toLowerCase() !== next.toLowerCase()
          ) {
            throw new Error('That name is already in use.');
          }
          await rename(source, target);
        } else {
          if (request.type === 'move' && current.content.includes('![')) {
            const { rebaseImageLinks } = await import('./imageLinks.mjs');
            const content = rebaseImageLinks(current.content, path, next);
            if (content !== current.content) {
              // readDocument decodes malformed UTF-8 with replacement characters.
              // Rewriting is safe only when the bytes round-trip exactly.
              const original = Buffer.from(current.content, 'utf8');
              const sourceMatches = () =>
                readFileSync(resolveDocumentPath(root, path).absolutePath).equals(original);
              if (!sourceMatches())
                throw Error('Review the file and its UTF-8 encoding before moving it.');
              // Publish exclusively before removing the original. If another
              // editor changed either side, preserve both files for recovery.
              const moved = await restoreDocumentUnlocked({
                content,
                mode: info.mode & 0o777,
                path: next,
                root,
              });
              const latest = lstatSync(source);
              if (
                latest.dev !== info.dev ||
                latest.ino !== info.ino ||
                moved.content !== content ||
                !readFileSync(resolveDocumentPath(root, next).absolutePath).equals(
                  Buffer.from(content, 'utf8'),
                ) ||
                !sourceMatches()
              )
                throw Error('The file changed during the move. Both copies were kept.');
              await unlink(source);
              await syncDirectory(source);
              return { document: moved };
            }
          }
          // rename() can replace another file. Reserve the new name without clobbering it.
          await link(source, target);
          try {
            const linked = lstatSync(target);
            const latest = lstatSync(source);
            if (
              !linked.isFile() ||
              [latest, linked].some(
                (stat) =>
                  stat.ino !== info.ino || stat.dev !== info.dev || stat.mtimeMs !== info.mtimeMs,
              )
            )
              throw new Error('The file changed on disk. Try again.');
            await unlink(source);
          } catch (error) {
            const linked = lstatSync(target, { throwIfNoEntry: false });
            if (
              linked?.ino === info.ino &&
              linked.dev === info.dev &&
              lstatSync(source, { throwIfNoEntry: false })
            )
              await unlink(target).catch(() => {});
            throw error;
          }
        }
        await syncDirectory(target);
        if (dirname(source) !== dirname(target)) await syncDirectory(source);
        return { document: { ...current, path: next } };
      }),
    );
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('That name is already in use.');
    throw error;
  }
}

/** @param {string} root */
const isWorkspaceRoot = (root) => statSync(root, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** @param {string} absolutePath
 * @param {string | Buffer} content
 * @param {()=>Promise<void>} [beforeRename] */
const atomicReplace = async (absolutePath, content, beforeRename) => {
  const temporaryPath = resolve(
    dirname(absolutePath),
    `.${basename(absolutePath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  const file = await open(temporaryPath, 'wx', (await stat(absolutePath)).mode & 0o777);
  try {
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }

    if (beforeRename) await beforeRename();
    await rename(temporaryPath, absolutePath);
    await syncDirectory(absolutePath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
};

/**
 * @param {{baseHash: string; content: string; path: string; root: string}} request
 * @returns {Promise<StoredDocument>}
 */
const writeDocumentUnlocked = async ({ baseHash, content, path, root }) => {
  if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new Error('Document exceeds the 2 MB limit.');
  }

  const resolved = resolveDocumentPath(root, path);
  if (cloud.inCloudDrive(resolved.absolutePath) || checkCloudWrite(resolved.absolutePath)) {
    return coordinatedNote(resolved.absolutePath, resolved.path, { baseHash, content });
  }
  const current = await readDocument(root, path);
  if (current.hash !== baseHash) {
    throw new DocumentConflictError(current);
  }
  if (current.content === content) {
    return current;
  }

  await atomicReplace(resolved.absolutePath, content, async () => {
    const latest = await readDocument(root, path);
    if (latest.hash !== baseHash) throw new DocumentConflictError(latest);
  });
  const saved = await readDocument(root, path);
  if (saved.content !== content) throw new DocumentConflictError(saved);
  return saved;
};

/**
 * @param {{baseHash: string; content: string; path: string; root: string}} request
 * @returns {Promise<StoredDocument>}
 */
const writeDocument = async (request) => {
  return serializeDocumentWrite(request.root, request.path, () => writeDocumentUnlocked(request));
};

/**
 * @param {{path: string; referenceAction: string; root: string; baseHash?: string; allowOffline?: boolean; remove?: (path:string)=>Promise<void>}} request
 */
const deleteResolvedDocument = async ({
  path,
  referenceAction,
  root,
  baseHash,
  allowOffline,
  remove = unlink,
}) => {
  const resolved = resolveDocumentPath(root, path);
  if (baseHash === 'cloud-only') throw Error('Download the note before deleting it.');
  checkCloudWrite(resolved.absolutePath);
  const filename = resolved.path.split('/').at(-1);
  const references = (
    await documentsForReferenceCheck(root, allowOffline && baseHash ? resolved.path : undefined)
  )
    .filter((document) => document.path !== resolved.path && document.content.includes(filename))
    .map((document) => document.path);
  if (references.length > 0) {
    throw new Error(
      `Remove references to this document before ${referenceAction}: ${references.join(', ')}.`,
    );
  }
  // The target may have been evicted or become read-only during the scan.
  checkCloudWrite(resolved.absolutePath);
  if (baseHash !== undefined && (await readDocument(root, path)).hash !== baseHash)
    throw new Error('The file changed on disk. Review it before deleting it.');
  await remove(resolved.absolutePath);
  await syncDirectory(resolved.absolutePath);
  return { path: resolved.path };
};

/** @param {{path: string; root: string; baseHash?: string; allowOffline?: boolean; remove?: (path:string)=>Promise<void>}} request */
const deleteDocument = async (request) =>
  serializeDocumentWrite(request.root, request.path, () =>
    deleteResolvedDocument({ ...request, referenceAction: 'deleting it' }),
  );

/** @param {{path: string; root: string}} request */
const deleteInterview = async ({ path, root }) =>
  serializeDocumentWrite(root, path, async () => {
    const resolved = resolveDocumentPath(root, path);
    if (!resolved.path.startsWith('interviews/')) {
      throw new Error('Only interview documents can be completed and deleted.');
    }
    return deleteResolvedDocument({
      path: resolved.path,
      referenceAction: 'completing the interview',
      root,
    });
  });

/** @param {{content: string; mode?: number; path: string; root: string}} request */
const restoreDocumentUnlocked = async ({ content, mode = 0o644, path, root }) => {
  if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new Error('Document exceeds the 2 MB limit.');
  }
  const resolved = resolveDocumentPath(root, path);
  const temporaryPath = resolve(
    dirname(resolved.absolutePath),
    `.${resolved.path.split('/').at(-1)}.${process.pid}.${randomUUID()}.tmp`,
  );
  const file = await open(temporaryPath, 'wx', mode);
  try {
    await file.writeFile(content, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    await link(temporaryPath, resolved.absolutePath);
    await syncDirectory(resolved.absolutePath);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
  return readDocument(root, path);
};

/** @param {{content: string; path: string; root: string}} request */
const restoreDocument = async (request) =>
  serializeDocumentWrite(request.root, request.path, () => restoreDocumentUnlocked(request));

/**
 * @param {{baseHash: string; content: string; path: string; root: string}} request
 * @returns {StoredDocument}
 */
const writeDocumentSync = ({ baseHash, content, path, root }) => {
  // A lifecycle flush from another window must not overtake an async autosave.
  if (pendingDocumentWrites.has(resolveDocumentPath(root, path).absolutePath)) {
    throw new Error('Another save is in progress. Try again when it finishes.');
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new Error('Document exceeds the 2 MB limit.');
  }

  const target = resolveDocumentPath(root, path).absolutePath;
  if (cloud.inCloudDrive(target) || checkCloudWrite(target))
    throw Error('Use a coordinated save for iCloud notes.');
  const current = readDocumentSync(root, path);
  if (current.hash !== baseHash) {
    throw new DocumentConflictError(current);
  }
  if (current.content === content) {
    return current;
  }

  const resolved = resolveDocumentPath(root, path);
  const temporaryPath = resolve(
    dirname(resolved.absolutePath),
    `.${resolved.path.split('/').at(-1)}.${process.pid}.${randomUUID()}.tmp`,
  );
  const descriptor = openSync(temporaryPath, 'wx', statSync(resolved.absolutePath).mode & 0o777);
  try {
    writeFileSync(descriptor, content, 'utf8');
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }

  try {
    renameSync(temporaryPath, resolved.absolutePath);
    syncDirectorySync(resolved.absolutePath);
  } catch (error) {
    try {
      unlinkSync(temporaryPath);
    } catch {}
    throw error;
  }
  return readDocumentSync(root, path);
};

/**
 * @param {{content: string; path: string; root: string}} request
 */
const formatDocumentContent = async ({ content, path, root }) => {
  const resolved = resolveDocumentPath(root, path);
  return formatFile(resolved.absolutePath, content, MAX_DOCUMENT_BYTES);
};

/** @param {Parameters<typeof prepareWorkspaceDocument>[0]} request */
const createWorkspaceDocument = async (request) => {
  const note = await prepareWorkspaceDocument(request);
  try {
    return await restoreDocument(note);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw Object.assign(new Error('A document already exists at ' + note.path + '.'), {
        code: 'EEXIST',
      });
    }
    throw error;
  }
};

module.exports = {
  atomicReplace,
  coordinatedNote,
  serializeWrite,
  DOCUMENT_DIRECTORIES,
  DocumentConflictError,
  createWorkspaceDocument,
  deleteDocument,
  deleteInterview,
  folderPrefix,
  formatDocumentContent,
  hashContent,
  isWorkspaceRoot,
  listDocuments,
  listDocumentPaths,
  readWorkspaceFiles,
  scanWorkspace,
  manageFile,
  normalizeDocumentPath,
  readDocument,
  readDocumentSync,
  resolveDocumentPath,
  restoreDocument,
  writeDocument,
  writeDocumentSync,
};
