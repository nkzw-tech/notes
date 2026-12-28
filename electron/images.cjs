const { createHash, randomBytes } = require('node:crypto');
const { constants } = require('node:fs');
const { link, lstat, mkdir, open, unlink } = require('node:fs/promises');
const { basename, dirname, join, posix } = require('node:path');
const { resolveDocumentPath } = require('./document-service.cjs');

const limit = 16 * 1024 * 1024;

function format(bytes) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg';
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) return 'gif';
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'webp';
  throw Error('Choose a PNG, JPEG, GIF or WebP image.');
}

// Validate and name the image in memory so a capture can check the complete
// Markdown before creating any files in the destination workspace.
function prepareImage({ name, data }, id) {
  if (typeof data !== 'string' || !data || data.length > Math.ceil(limit / 3) * 4)
    throw Error('Choose an image up to 16 MB.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > limit || bytes.toString('base64') !== data) throw Error('Invalid image data.');
  const type = format(bytes);
  const slug =
    basename(name)
      .replace(/\.[^.]+$/, '')
      .slice(0, 60)
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '') || 'image';
  const suffix = id
    ? createHash('sha256').update(id).update(bytes).digest('hex').slice(0, 16)
    : randomBytes(8).toString('hex');
  const fileName = slug + '-' + suffix + '.' + (type === 'jpeg' ? 'jpg' : type);
  const href = 'assets/' + fileName;
  return {
    href,
    commit: (root, note, beforePublish) =>
      publishImage(root, note, { bytes, data, fileName, href, id, type }, beforePublish),
  };
}

async function saveImage(root, note, image, id) {
  return prepareImage(image, id).commit(root, note);
}

async function publishImage(root, note, { bytes, data, fileName, href, id, type }, beforePublish) {
  const { absolutePath } = resolveDocumentPath(root, note);
  const folder = join(dirname(absolutePath), 'assets');
  const path = join(folder, fileName);
  const temporary = join(dirname(absolutePath), '.' + randomBytes(16).toString('hex') + '.tmp');
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Writing a large attachment can take long enough for a new edit to arrive.
    if (beforePublish) await beforePublish();
    try {
      await mkdir(folder);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (!(await lstat(folder)).isDirectory()) throw Error('The assets folder is unavailable.');
    try {
      await link(temporary, path);
    } catch (error) {
      if (
        error.code !== 'EEXIST' ||
        !id ||
        (await readImage(root, note, href)) !== 'data:image/' + type + ';base64,' + data
      )
        throw error;
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return href;
}

async function readImage(root, note, href) {
  resolveDocumentPath(root, note);
  const decoded = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  if (/^\/|[\0-\x1f:\\]/.test(decoded) || !/\.(?:png|jpe?g|gif|webp)$/i.test(decoded))
    throw Error('Invalid image path.');
  const key = posix.join(posix.dirname(note), decoded);
  let path = root;
  for (const part of key.split('/')) {
    if (part.startsWith('.') || part === 'node_modules') throw Error('Invalid image path.');
    path = join(path, part);
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw Error('Linked image paths cannot be opened.');
    if (!(info.isDirectory() || info.isFile())) throw Error('Choose a regular image.');
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw Error('Choose an image up to 16 MB.');
    const bytes = await handle.readFile();
    return 'data:image/' + format(bytes) + ';base64,' + bytes.toString('base64');
  } finally {
    await handle.close();
  }
}

async function imageRequest(session, request) {
  if (!session?.workspaceRoot) throw Error('Choose a folder first.');
  if (request.workspace !== session.workspaceRoot) throw Error('Open the original workspace.');
  const source = require('./attached-folders.cjs').attachedTarget(
    session.attachments,
    request.path,
  );
  const path = source?.path ?? request.path;
  if (!path || path.includes('\\') || (!source && session.fileName && path !== session.fileName))
    throw Error('Choose a Markdown file.');
  if (!source && session.fileName && 'href' in request && !/^assets\/[^/\\%]+$/.test(request.href))
    throw Error('Open the folder to read that image.');
  const root = source?.folder.root ?? session.workspaceRoot;
  return 'href' in request ? readImage(root, path, request.href) : saveImage(root, path, request);
}

module.exports = { prepareImage, saveImage, readImage, imageRequest };
