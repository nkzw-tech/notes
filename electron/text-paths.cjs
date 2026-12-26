const { readFile, stat } = require('node:fs/promises');
const { join } = require('node:path');
const ignore = require('ignore');

// Only show note-like text files in the workspace. They still use the text
// reader, which checks encoding, size and write permissions on open.
function isSidebarText(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return !/^[._]|[\\:]/.test(name) && /^(?:readme|.+\.txt)$/i.test(name);
}

async function rulesForDirectory(root, prefix, entries, parents) {
  if (!entries.some((entry) => entry.isFile() && entry.name === '.gitignore')) return parents;
  const file = join(root, prefix, '.gitignore');
  if ((await stat(file)).size > 1024 * 1024) return parents;
  return [...parents, [prefix, ignore().add(await readFile(file, 'utf8'))]];
}

function isIgnored(rules, path) {
  let excluded = false;
  for (const [base, rule] of rules) {
    const result = rule.test(path.slice(base.length));
    if (result.ignored) excluded = true;
    if (result.unignored) excluded = false;
  }
  return excluded;
}

module.exports = { isSidebarText, isIgnored, rulesForDirectory };
