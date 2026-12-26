// @ts-check
const { readFile, lstat } = require('node:fs/promises');
const { dirname, join, matchesGlob, relative, sep } = require('node:path');

const extensions = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'];
const names = [
  '.oxfmtrc.json',
  '.oxfmtrc.jsonc',
  ...extensions.map((ext) => 'oxfmt.config.' + ext),
  ...extensions.map((ext) => 'vite.config.' + ext),
];
const defaults = {
  experimentalSortImports: { newlinesBetween: false },
  experimentalSortPackageJson: { sortScripts: true },
  singleQuote: true,
};

// Project files may come from shared folders. Read literals without importing
// the project's plugins, scripts, or any other executable configuration.
function literal(node) {
  if (!node) return undefined;
  switch (node.type) {
    case 'StringLiteral':
    case 'BooleanLiteral':
    case 'NumericLiteral':
      return node.value;
    case 'ArrayExpression':
      return node.elements.map(literal).filter((value) => value !== undefined);
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      return literal(node.expression);
    case 'ObjectExpression': {
      const entries = [];
      for (const member of node.properties) {
        if (member.type !== 'ObjectProperty' || member.computed) continue;
        const key = member.key.name ?? member.key.value;
        const value = literal(member.value);
        if (value !== undefined) entries.push([key, value]);
      }
      return Object.fromEntries(entries);
    }
  }
}

async function readOptions(path, name) {
  const source = await readFile(path, 'utf8');
  if (name.endsWith('.json')) return JSON.parse(source);
  const { parse, parseExpression } = await import('@babel/parser');
  if (name.endsWith('.jsonc')) return literal(parseExpression(source));
  const { program } = parse(source, { sourceType: 'unambiguous', plugins: ['typescript'] });
  const exported = program.body.find((statement) => statement.type === 'ExportDefaultDeclaration');
  const common = program.body.find(
    (statement) =>
      statement.type === 'ExpressionStatement' &&
      statement.expression.type === 'AssignmentExpression' &&
      statement.expression.left.type === 'MemberExpression' &&
      statement.expression.left.object.name === 'module' &&
      statement.expression.left.property.name === 'exports',
  );
  let node = exported?.declaration ?? common?.expression.right;
  if (node?.type === 'CallExpression' && node.callee.name === 'defineConfig')
    node = node.arguments[0];
  const config = literal(node);
  return name.startsWith('vite.') ? config?.fmt : config;
}

function matches(file, patterns) {
  return (Array.isArray(patterns) ? patterns : [patterns]).some(
    (pattern) =>
      typeof pattern === 'string' &&
      matchesGlob(file, pattern.endsWith('/') ? pattern + '**' : pattern),
  );
}

async function formatOptions(file) {
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    for (const name of names) {
      const path = join(folder, name);
      try {
        if (!(await lstat(path)).isFile()) continue;
      } catch (error) {
        if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) continue;
        throw error;
      }
      const config = await readOptions(path, name);
      if (config === undefined && name.startsWith('vite.')) continue;
      if (config === false) return null;
      if (!config || typeof config !== 'object')
        throw new Error('Could not read the formatting settings in ' + name + '.');
      const local = relative(folder, file).split(sep).join('/');
      const { overrides = [], ignorePatterns, ...options } = config;
      if (matches(local, ignorePatterns)) return null;
      for (const { files, excludeFiles, options: patch } of overrides) {
        if (matches(local, files) && !matches(local, excludeFiles)) Object.assign(options, patch);
      }
      return options;
    }
    if (dirname(folder) === folder) return defaults;
  }
}

// Only rewrite parsed list markers. A line starting with "*" inside a code
// fence or an indented example is literal text.
function bulletOffsets(markdown) {
  const { parser } = require('@lezer/markdown');
  const offsets = [];
  parser.parse(markdown).iterate({
    enter({ name, from, to }) {
      if (name === 'ListMark' && to - from === 1) offsets.push(from);
    },
  });
  return offsets;
}

function preserveBullets(source, formatted) {
  const before = bulletOffsets(source);
  const after = bulletOffsets(formatted);
  // If formatting changed the list structure, avoid guessing which items match.
  if (before.length !== after.length) return source;
  const parts = [];
  let start = 0;
  for (const [index, offset] of after.entries()) {
    parts.push(formatted.slice(start, offset), source[before[index]]);
    start = offset + 1;
  }
  parts.push(formatted.slice(start));
  return parts.join('');
}

async function formatFile(file, content, maxBytes) {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > maxBytes)
    throw Error('Document exceeds the ' + maxBytes / 1024 / 1024 + ' MB limit.');
  const options = await formatOptions(file);
  if (!options) return content;
  const { format } = await import('oxfmt');
  // The persistence layer preserves the original line endings.
  const result = await format(file, content, options);
  const error = result.errors.find(({ severity }) => severity === 'Error');
  if (error?.message.startsWith('Unsupported file type:')) return content;
  if (error) throw Error(error.message);
  if (Buffer.byteLength(result.code, 'utf8') > maxBytes)
    throw Error('Formatted document exceeds the ' + maxBytes / 1024 / 1024 + ' MB limit.');
  // Honor explicit project formatting, but retain personal notes' bullet style.
  if (options === defaults && /\.(md|markdown)$/i.test(file) && /[*+]\s/.test(content))
    return preserveBullets(content, result.code);
  return result.code;
}
module.exports = { formatFile };
