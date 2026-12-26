const { createHash } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const { realpathSync } = require('node:fs');
const { join, sep } = require('node:path');
const { cloudRequest } = require('./liquid-glass.cjs');

// Keep the grant local and tied to a workspace. A renderer can request the
// picker, never supply a path for the native settings writer.
async function cloudSettings({ root, request, choose, storage }) {
  const grant = join(storage, 'preferences-' + createHash('sha256').update(root).digest('hex'));
  let folder;
  if (request.pick) {
    const selection = await choose();
    if (selection.canceled) return { canceled: true };
    folder = realpathSync(selection.filePaths[0]);
    if (folder === root || folder.startsWith(root + sep))
      throw Error('Choose a private folder outside this workspace.');
  } else {
    folder = await readFile(grant, 'utf8').catch(() => null);
    if (!folder || realpathSync(folder) !== folder)
      throw Error('Choose your settings folder again.');
  }
  const result = await cloudRequest(
    folder,
    'settings:' + JSON.stringify({ expected: request.expected, value: request.value }),
  );
  if (request.pick && !result.error) await writeFile(grant, folder, { mode: 0o600 });
  return result;
}
module.exports = { cloudSettings };
