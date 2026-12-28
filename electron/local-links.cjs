const { lstat, realpath } = require('node:fs/promises');
const { homedir } = require('node:os');
const { dirname, isAbsolute, relative, resolve, sep } = require('node:path');
const { fileURLToPath } = require('node:url');
const { attachedTarget, prefix } = require('./attached-folders.cjs');
const { normalizeDocumentPath } = require('./document-service.cjs');
const { isTextFile, validTextPath } = require('./text-files.cjs');

function linkPath(base, href) {
  if (typeof href !== 'string') throw Error('Invalid link.');
  let path;
  if (/^file:/i.test(href)) {
    const url = new URL(href);
    if (url.hostname) throw Error('Remote file links are unavailable.');
    path = fileURLToPath(url);
  } else {
    path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  }
  if (!path || /[\0-\x1f]|^[/\\]{2}/.test(path) || path.replace(/^[a-z]:[/\\]/i, '').includes(':'))
    throw Error('Invalid local path.');
  return path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : resolve(base, path);
}

// The renderer only receives keys it could already open. An explicitly opened
// file outside the project gets its own single-file window, never a folder grant.
async function openLocalLink(session, from, href, { confirmOutside, openFile, openDefault }) {
  if (!session?.workspaceRoot) throw Error('Choose a file first.');
  const source = attachedTarget(session.attachments, from);
  const path = source?.path ?? from;
  if (
    (path && normalizeDocumentPath(path) !== path) ||
    (!source && session.fileName && session.fileName !== path)
  )
    throw Error('Invalid note.');
  const root = source?.folder.root ?? session.workspaceRoot;
  const requested = linkPath(resolve(root, dirname(path)), href);
  const info = await lstat(requested);
  if (!info.isFile()) throw Error('Choose a regular file.');
  // macOS can spell the same root /var or /private/var. Check the real
  // destination before deciding whether it belongs to this window.
  const target = await realpath(requested);
  const key = relative(root, target).split(sep).join('/');
  const outside = key === '..' || key.startsWith('../') || isAbsolute(key);
  if (outside && !(await confirmOutside(target))) return null;

  if (!outside && !validTextPath(key) && normalizeDocumentPath(key) !== key)
    throw Error('Unavailable file.');

  if (!(await isTextFile(target, info.size))) {
    // Never use a Markdown link as a launcher for programs or shortcuts.
    if (
      (process.platform !== 'win32' && info.mode & 0o111) ||
      /\.(?:app|bat|cmd|command|com|desktop|dll|dmg|exe|hta|jar|lnk|msi|pkg|ps1|scpt|scr|sh|url|vbs|webloc)$/i.test(
        target,
      )
    )
      throw Error('Cannot launch a program.');
    const error = await openDefault(target);
    if (error) throw Error(error);
    return null;
  }

  if (outside || (!source && session.fileName && key !== session.fileName)) {
    openFile(target);
    return null;
  }
  return source ? prefix(source.folder) + key : key;
}

module.exports = { openLocalLink };
