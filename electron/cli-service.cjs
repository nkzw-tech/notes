const { once } = require('node:events');
const { lstatSync, realpathSync } = require('node:fs');
const { Socket } = require('node:net');
const { basename, dirname, join, parse, relative } = require('node:path');
const { normalizeDocumentPath } = require('./document-service.cjs');

async function executeCommand(command, service, openPanel, checkFolder) {
  const { id, path, text, verb, workspace } = command;
  if (verb === 'append') {
    const root = realpathSync(workspace ?? dirname(path));
    const target = workspace ? relative(workspace, path) : basename(path);
    if (!workspace && !normalizeDocumentPath(path.slice(parse(path).root.length)))
      throw Error('Choose a visible Markdown file.');
    const saved = await service.save({ id, path: target, root, text });
    return { id, path: join(root, saved.path) };
  }
  const configured = workspace ?? service.getDefault();
  if (!configured) throw Error('Choose a capture workspace in Idee or pass --workspace <folder>.');
  const root = realpathSync(configured);
  checkFolder(root);
  if (verb === 'panel') {
    openPanel(root);
    return { opened: true };
  }
  if (verb === 'search') {
    const query = command.query.trim().toLowerCase();
    const matches = [];
    for (const { path, content } of await service.list(root)) {
      for (const [index, line] of content.split(/\r\n|[\r\n]/).entries()) {
        const start = line.toLowerCase().indexOf(query);
        if (start < 0) continue;
        const excerpt = line.slice(Math.max(0, start - 60), start + query.length + 100).trim();
        matches.push({ path, line: index + 1, excerpt });
      }
    }
    return { matches };
  }
  if (verb !== 'capture') throw Error('Unknown command.');
  const defaults = workspace ? {} : service.preferences();
  const saved = await service.save({
    id,
    root,
    text,
    path: defaults.path ?? undefined,
    placement: defaults.placement,
    useDefault: !workspace,
  });
  return { id, path: join(root, saved.path) };
}

async function serveCommand(directory, service, openPanel, checkFolder) {
  if (!/^\/tmp\/idee-[\w-]{6}$/.test(directory)) throw Error('Invalid terminal request.');
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('Invalid terminal request.');
  const socket = new Socket({ allowHalfOpen: true });
  socket.setTimeout(30000, () => socket.destroy(Error('Terminal request timed out.')));
  socket.connect(directory + '/request');
  socket.setEncoding('utf8');
  let data = '';
  socket.on('data', (chunk) => {
    data += chunk;
    if (data.length > 13 * 1024 * 1024) socket.destroy(Error('Invalid terminal request.'));
  });
  socket.on('error', () => socket.destroy());
  await once(socket, 'end');
  let response;
  try {
    response = await executeCommand(JSON.parse(data), service, openPanel, checkFolder);
  } catch (error) {
    response = { error: error.message };
  }
  await new Promise((resolve) => socket.end(JSON.stringify(response), resolve));
}

module.exports = { executeCommand, serveCommand };
