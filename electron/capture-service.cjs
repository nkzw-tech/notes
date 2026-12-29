const { randomUUID } = require('node:crypto');
const {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} = require('node:fs');
const { readFile, readdir, stat } = require('node:fs/promises');
const { dirname, isAbsolute, join, parse, resolve } = require('node:path');
const {
  atomicReplace,
  coordinatedNote,
  hashContent,
  listDocuments,
  normalizeDocumentPath,
  resolveDocumentPath,
  restoreDocument,
  serializeWrite,
} = require('./document-service.cjs');
const cloud = require('./liquid-glass.cjs');

const maxBytes = 2 * 1024 * 1024;
const changed = () => Error('The note changed. Check it in Idee before saving again.');
const blocked = () => Error('Resolve unsaved edits in Idee before adding to this note.');

function checkRoot(root) {
  if (!isAbsolute(root) || resolve(root) === parse(root).root || !statSync(root).isDirectory())
    throw Error('Choose a workspace folder.');
  return root;
}

// Store receipts outside the workspace. Persist the intent before replacing any bytes,
// so a lost reply can be reconciled without storing a second copy of the note.
function writeState(file, state) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
  renameSync(temp, file);
}

function readState(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function checkText(text) {
  if (typeof text !== 'string' || !text.trim()) throw Error('Enter some text.');
  if (text.includes('\0') || !text.isWellFormed()) throw Error('Expected plain UTF-8 text.');
  if (Buffer.byteLength(text) > maxBytes) throw Error('Document exceeds the 2 MB limit.');
}

function noteName(title, text) {
  const line = title || text.trim().split(/[\r\n]/, 1)[0];
  const name = Array.from(
    line
      .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
      .replace(/^[\s#._-]+/, '')
      .replace(/\.(md|markdown)$/i, '')
      .trim(),
  )
    .slice(0, 45)
    .join('')
    .trim();
  return !name || /^agents$/i.test(name) ? 'Untitled' : name;
}

function appendText(before, text) {
  const eol = before.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const body = text.replace(/\r\n|\r|\n/g, eol);
  const left = before.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const right = body.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const missing =
    (left.endsWith('\n\n') ? 0 : left.endsWith('\n') ? 1 : 2) -
    (right.startsWith('\n\n') ? 2 : right.startsWith('\n') ? 1 : 0);
  const separator = before && before !== '\ufeff' ? eol.repeat(Math.max(0, missing)) : '';
  return before + separator + body + (body.endsWith(eol) ? '' : eol);
}

// Keep the file's preamble and leading ATX title above new entries.
function prependParts(content) {
  const bom = content.startsWith('\ufeff') ? 1 : 0;
  const front = content
    .slice(bom)
    .match(/^---[ \t]*\r?\n[\s\S]*?^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m);
  const offset = bom + (front?.index === 0 ? front[0].length : 0);
  const heading =
    content
      .slice(offset)
      .match(/^(?:[ \t]*(?:\r\n|\r|\n))* {0,3}#(?:[ \t]+[^\r\n]*)?(?:\r\n|\r|\n|$)/)?.[0] ?? '';
  return {
    prefix: content.slice(0, offset) + heading,
    heading: heading.trim().slice(1).trim(),
    rest: content.slice(offset + heading.length),
  };
}

function prependText(before, text) {
  const { prefix, rest } = prependParts(before);
  const eol = before.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const body = text.replace(/\r\n|\n|\r/g, eol);
  const top = prefix === '' || prefix === '\ufeff' ? prefix + body : appendText(prefix, body);
  if (!rest) return /[\r\n]$/.test(top) ? top : top + eol;
  const missing =
    2 -
    (top.replace(/\r\n|\r/g, '\n').match(/\n{1,2}$/)?.[0].length ?? 0) -
    (rest.replace(/\r\n|\r/g, '\n').match(/^\n{1,2}/)?.[0].length ?? 0);
  return top + eol.repeat(Math.max(0, missing)) + rest;
}

async function readLocal(root, path) {
  const { absolutePath } = resolveDocumentPath(root, path);
  if (cloud.inCloudDrive(absolutePath)) {
    const note = await coordinatedNote(absolutePath, path);
    if (note.hash === 'cloud-only') throw Error('Download the note in Idee first.');
    if (note.content.includes('\0') || Buffer.byteLength(note.content) > maxBytes)
      throw Error('Expected a Markdown note up to 2 MB.');
    return note;
  }
  if ((await cloud.cloudRequest(absolutePath)).missing)
    throw Error('Download the note in Idee first.');
  const { mtimeMs, size } = await stat(absolutePath);
  if (size > maxBytes) throw Error('Document exceeds the 2 MB limit.');
  // Never replace invalid bytes with U+FFFD or strip an existing UTF-8 BOM.
  const content = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(
    await readFile(absolutePath),
  );
  if (content.includes('\0')) throw Error('Expected a UTF-8 Markdown file.');
  return { content, hash: hashContent(content), mtimeMs, path };
}

// A failed read can also mean a placeholder, a disconnected drive or a
// permission error. Require a readable parent that no longer lists the item.
async function confirmedDeletion(root, path) {
  try {
    const { absolutePath } = resolveDocumentPath(root, path);
    if (statSync(absolutePath, { throwIfNoEntry: false })) return false;
    let directory = root;
    for (const part of path.split('/')) {
      const item = join(directory, part);
      if (!statSync(item, { throwIfNoEntry: false })) {
        const state = await cloud.cloudRequest(item);
        if (state.error || state.cloud || state.missing || state.downloading || state.stale)
          return false;
        const parent = await cloud.cloudRequest(directory);
        if (parent.error || parent.missing || parent.downloading || parent.stale) return false;
        const names = await readdir(directory);
        return (
          !names.includes(part) &&
          !names.includes('.' + part + '.icloud') &&
          !statSync(item, { throwIfNoEntry: false })
        );
      }
      directory = item;
    }
  } catch {
    // Without a reliable directory listing the configured destination stays put.
  }
  return false;
}

async function inspect(clients) {
  const states = await Promise.all(clients.map((client) => client.prepare()));
  const dirty = clients.filter((_, index) => states[index] === 'dirty');
  if (dirty.length > 1 || states.some((s) => s !== 'clean' && s !== 'dirty'))
    return { status: 'blocked' };
  return { status: dirty.length ? 'dirty' : 'clean', editor: dirty[0] };
}

function createCaptureService({ storage, clients = () => [], publish = () => {} }) {
  const prefs = () => join(storage(), 'capture-workspace.json');
  const status = async (root, path) => (await inspect(clients(root, path))).status;

  async function clearDeletedDefault(root, path) {
    if (!path || !(await confirmedDeletion(root, path))) return false;
    // Settings may have changed in another window while checking the directory.
    const current = preferences();
    if (current.root && current.path === path) {
      // The CLI resolves aliases such as /var and /private/var.
      if (current.root === root || realpathSync(current.root) === root)
        writeState(prefs(), { ...current, path: null });
    }
    return true;
  }

  async function saveOnce({
    id,
    root,
    path,
    folder = '',
    text,
    title,
    baseHash,
    placement = 'append',
    useDefault = false,
    image,
    attachment,
  }) {
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) throw Error('Invalid capture ID.');
    checkRoot(root);
    const asset = image && require('./images.cjs').prepareImage(image, attachment ?? id);
    if (asset) {
      const alt = image.name
        .replace(/\.[^.]+$/, '')
        .replace(/[\[\]\\\r\n]/g, ' ')
        .trim();
      text = [text, '![' + alt + '](' + asset.href + ')'].filter(Boolean).join('\n\n');
    }
    checkText(text);
    if (path != null && (!path || normalizeDocumentPath(path) !== path))
      throw Error('Choose an existing note.');
    if (useDefault && (await clearDeletedDefault(root, path))) path = undefined;
    const identity = [root, path, folder, text, title];
    if (placement === 'prepend' && path) identity.push(placement);
    const digest = hashContent(JSON.stringify(identity));
    const receipt = join(storage(), 'capture-receipts', hashContent(id) + '.json');
    const previous = readState(receipt);
    if (previous) {
      if (previous.digest !== digest) throw Error('This capture ID was already used.');
      const current = await readLocal(root, previous.path).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (current?.hash === previous.after) return current;
      if (previous.saved || (current?.hash ?? null) !== previous.before) throw changed();
    }
    const record = (path, before, content) =>
      writeState(receipt, {
        path,
        digest,
        before,
        after: hashContent(content),
      });

    if (path == null) {
      const name = noteName(title, text);
      const content = /[\r\n]$/.test(text) ? text : text + '\n';
      checkText(content);
      const prefix = folder ? folder + '/' : '';
      for (let i = 0; ; i++) {
        const candidate = prefix + name + (i ? ' (' + i + ')' : '') + '.md';
        if (normalizeDocumentPath(candidate) !== candidate)
          throw Error('Choose a folder inside this workspace.');
        const { absolutePath } = resolveDocumentPath(root, candidate);
        if (statSync(absolutePath, { throwIfNoEntry: false })) continue;
        record(candidate, null, content);
        if (asset) await asset.commit(root, candidate);
        try {
          return await restoreDocument({ root, path: candidate, content });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          unlinkSync(receipt);
        }
      }
    }

    const { absolutePath } = resolveDocumentPath(root, path);
    const initial = await readLocal(root, path);
    if (baseHash != null && initial.hash !== baseHash) throw changed();
    const { status: state, editor } = await inspect(clients(root, path));
    if (state === 'blocked') throw blocked();
    // Flush outside the file lock. The editor saves through that same lock.
    const expected = editor ? await editor.flush() : initial.hash;
    if (!expected) throw blocked();

    return serializeWrite(absolutePath, async () => {
      const current = await readLocal(root, path);
      if (current.hash !== expected) throw changed();
      const content =
        placement === 'prepend'
          ? prependText(current.content, text)
          : appendText(current.content, text);
      checkText(content);
      record(path, current.hash, content);
      const verify = async () => {
        if ((await status(root, path)) !== 'clean') throw blocked();
        if ((await readLocal(root, path)).hash !== current.hash) throw changed();
        cloud.checkCloudWrite(absolutePath);
      };
      if (cloud.inCloudDrive(absolutePath) || cloud.checkCloudWrite(absolutePath)) {
        await verify();
        if (asset) await asset.commit(root, path, verify);
        return coordinatedNote(absolutePath, path, { baseHash: expected, content });
      }
      await atomicReplace(absolutePath, content, async () => {
        await verify();
        if (asset) await asset.commit(root, path, verify);
      });
      const saved = await readLocal(root, path);
      if (saved.hash !== hashContent(content)) throw changed();
      return saved;
    });
  }

  const preferences = () => {
    try {
      const state = readState(prefs());
      if (
        state &&
        (state.root === null || (typeof state.root === 'string' && isAbsolute(state.root)))
      )
        return state;
    } catch {
      // A damaged preference must not prevent opening the editor.
    }
    return { root: null };
  };
  return {
    clearDeletedDefault,
    preferences,
    getDefault: () => preferences().root,
    configure: (state) => writeState(prefs(), state),
    list: (root) => listDocuments(checkRoot(root)),
    read: readLocal,
    status,
    save: (request) =>
      serializeWrite('idee:capture', async () => {
        const document = await saveOnce(request);
        const receipt = join(storage(), 'capture-receipts', hashContent(request.id) + '.json');
        const state = readState(receipt);
        if (!state.saved) writeState(receipt, { ...state, saved: true });
        publish(request.root, document);
        return document;
      }),
  };
}

module.exports = {
  prependParts,
  prependText,
  appendText,
  checkText,
  createCaptureService,
  maxBytes,
};
