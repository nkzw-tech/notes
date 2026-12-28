const { createHash } = require('node:crypto');
const { lstatSync, realpathSync } = require('node:fs');
const { open, readdir, readFile, stat } = require('node:fs/promises');
const { resolve, join } = require('node:path');
const { isIgnored, rulesForDirectory } = require('./text-paths.cjs');
const { formatFile } = require('./format-options.cjs');
const { atomicReplace, serializeWrite, normalizeDocumentPath } = require('./document-service.cjs');

const maxBytes = 8 * 1024 * 1024;
const binary =
  /\.(?:png|gif|jpe?g|heic|ico|webp|avif|zip|gz|pdf|mp[34]|mov|webm|wav|ogg|ttf|woff2?|otf|sqlite3?|node|wasm|dylib|exe|dmg|class|jar|o|a|so|bin)$/i;
function validTextPath(path, solo = false) {
  return (
    typeof path === 'string' &&
    !/\.(md|markdown)$/i.test(path) &&
    !/[\0:\\]/.test(path) &&
    path
      .split('/')
      .every(
        (part) =>
          part &&
          part !== '.' &&
          part !== '..' &&
          part.toLowerCase() !== '.git' &&
          (solo ? !path.includes('/') : !part.startsWith('.') && part !== 'node_modules'),
      )
  );
}
function resolveText(root, path, scope = false) {
  const valid =
    scope === 'attachment'
      ? validTextPath(path) || (path && normalizeDocumentPath(path) === path)
      : validTextPath(path, scope);
  if (!root || !valid) throw Error('Choose a text file inside this folder.');
  let target = root;
  for (const part of path.split('/')) {
    target = join(target, part);
    if (lstatSync(target).isSymbolicLink()) throw Error('Linked files cannot be opened.');
  }
  if (realpathSync(root) !== resolve(root) || !lstatSync(target).isFile())
    throw Error('Choose a regular text file.');
  return target;
}

// Index names only. Never run Git, project tooling or repository configuration.
async function listTextFiles(root, includeMarkdown = false) {
  const paths = [];
  const queue = [];
  async function visit(prefix, parents) {
    const folder = join(root, prefix);
    const entries = await readdir(folder, { withFileTypes: true });
    const rules = await rulesForDirectory(root, prefix, entries, parents);
    for (const e of entries) {
      if (
        e.name.startsWith('.') ||
        e.name === 'node_modules' ||
        (includeMarkdown &&
          e.isDirectory() &&
          ['dist', 'build', 'coverage', 'target', 'out'].includes(e.name)) ||
        /[\\:]/.test(e.name) ||
        e.isSymbolicLink()
      )
        continue;
      const path = prefix + e.name;
      const candidate = e.isDirectory() ? path + '/' : path;
      if (isIgnored(rules, candidate)) continue;
      if (e.isDirectory()) {
        queue.push([candidate, rules]);
      } else if (
        e.isFile() &&
        !binary.test(path) &&
        (validTextPath(path) || (includeMarkdown && normalizeDocumentPath(path) === path))
      )
        paths.push(path);
    }
  }
  if (!root) throw Error('Open a project first.');
  await visit('', []);
  for (let offset = 0; offset < queue.length;) {
    const batch = queue.slice(offset, offset + 12);
    offset += batch.length;
    await Promise.all(
      batch.map(async ([path, rules]) => {
        try {
          await visit(path, rules);
        } catch (error) {
          if (!['EACCES', 'EPERM', 'ENOENT'].includes(error.code)) throw error;
        }
      }),
    );
  }
  return paths.sort();
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function decodeText(raw, stream = false) {
  const encoding =
    raw[0] === 255 && raw[1] === 254
      ? 'utf-16le'
      : raw[0] === 254 && raw[1] === 255
        ? 'utf-16be'
        : 'utf-8';
  const bom =
    encoding !== 'utf-8'
      ? raw.subarray(0, 2)
      : raw.subarray(0, 3).equals(Buffer.from([239, 187, 191]))
        ? raw.subarray(0, 3)
        : Buffer.alloc(0);
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(
      raw.subarray(bom.length),
      { stream },
    );
  } catch {
    throw Error('This file is binary or has an unsupported encoding.');
  }
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw Error('Binary files cannot be edited in Idee.');
  return { encoding, bom, text };
}

// Probe unknown formats without reading a whole movie or granting write access.
async function isTextFile(target, size) {
  if (binary.test(target)) return false;
  const file = await open(target, 'r');
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(8192), 0, 8192, 0);
    try {
      decodeText(buffer.subarray(0, bytesRead), bytesRead < size);
      return true;
    } catch {
      return false;
    }
  } finally {
    await file.close();
  }
}

async function read(root, path, scope = false, { forWrite, signal } = {}) {
  const target = resolveText(root, path, scope);
  const info = await stat(target);
  if (info.size > maxBytes) throw Error('This file exceeds the 8 MB editing limit.');
  const raw = await readFile(target, { signal });
  signal?.throwIfAborted();
  const { encoding, bom, text } = decodeText(raw);
  // Only a write needs a per-line map of the original line endings.
  const endings = forWrite ? (text.match(/\r\n|\r|\n/g) ?? []) : [];
  return {
    info,
    target,
    encoding,
    bom,
    endings,
    document: {
      path,
      content: text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text,
      hash: hash(raw),
      mtimeMs: info.mtimeMs,
    },
  };
}
const readText = async (root, path, scope) => (await read(root, path, scope)).document;
// A speculative read never grants write access. Keep only the most recent
// candidate per window and revalidate its path and identity on actual open.
function createTextReader() {
  let candidate;
  let timer;
  function matches(root, path, scope) {
    return (
      candidate && candidate.root === root && candidate.path === path && candidate.scope === scope
    );
  }
  function discard() {
    clearTimeout(timer);
    candidate?.controller.abort();
    candidate = undefined;
  }
  return {
    preload(root, path, scope) {
      if (matches(root, path, scope)) return candidate.result;
      discard();
      const controller = new AbortController();
      const result = read(root, path, scope, { signal: controller.signal }).catch(() => null);
      candidate = { root, path, scope, controller, result };
      timer = setTimeout(discard, 10_000);
      timer.unref();
      return result;
    },
    async open(root, path, scope) {
      if (matches(root, path, scope)) {
        clearTimeout(timer);
        const { result } = candidate;
        candidate = undefined;
        const cached = await result;
        if (cached) {
          const info = await stat(resolveText(root, path, scope));
          if (
            ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(
              (key) => info[key] === cached.info[key],
            )
          ) {
            return cached.document;
          }
        }
      } else {
        discard();
      }
      return readText(root, path, scope);
    },
  };
}

async function formatText(root, { path, content }, scope = false) {
  const formatted = await formatFile(resolveText(root, path, scope), content, maxBytes);
  return formatted.replace(/\r\n?/g, '\n');
}
function saveText(root, { path, content, baseHash }, scope = false) {
  if (
    typeof content !== 'string' ||
    !content.isWellFormed() ||
    /[\x00-\x08\x0e-\x1f]/.test(content)
  )
    throw Error('Invalid text.');
  const target = resolveText(root, path, scope);
  return serializeWrite(target, async () => {
    const { document, endings, encoding, bom } = await read(root, path, scope, { forWrite: true });
    if (document.hash !== baseHash) return { status: 'conflict', document };
    if (content === document.content) return { status: 'saved', document };
    let line = 0;
    const text = content.replace(/\n/g, () => endings[line++] ?? endings[0] ?? '\n');
    const body = Buffer.from(text, encoding === 'utf-8' ? 'utf8' : 'utf16le');
    if (encoding === 'utf-16be') body.swap16();
    const bytes = Buffer.concat([bom, body]);
    if (bytes.length > maxBytes) throw Error('This file exceeds the 8 MB editing limit.');
    try {
      await atomicReplace(target, bytes, async () => {
        if (hash(await readFile(resolveText(root, path, scope))) !== baseHash)
          throw Error('changed');
      });
    } catch (error) {
      if (error.message === 'changed')
        return { status: 'conflict', document: await readText(root, path, scope) };
      throw error;
    }
    return {
      status: 'saved',
      document: { path, content, hash: hash(bytes), mtimeMs: (await stat(target)).mtimeMs },
    };
  });
}
function normalizeTabs(paths, accept = () => false) {
  return Array.isArray(paths)
    ? [
        ...new Set(
          paths.filter(
            (p) =>
              typeof p === 'string' &&
              (normalizeDocumentPath(p) === p || validTextPath(p) || accept(p)),
          ),
        ),
      ]
    : [];
}
module.exports = {
  createTextReader,
  formatText,
  listTextFiles,
  isTextFile,
  validTextPath,
  normalizeTabs,
  readText,
  saveText,
  resolveText,
};
