// @ts-check

const { lstat, mkdir, readFile } = require('node:fs/promises');
const { resolve } = require('node:path');

const CREATION_KINDS = new Set(['doc', 'meeting', 'interview', 'person', 'report']);
/** @param {string} value */
const normalizeTitle = (value) => {
  const title = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) {
    throw new Error('Enter a document title or person name.');
  }
  if (title.length > 120) {
    throw new Error('Document titles and person names are limited to 120 characters.');
  }
  return title;
};

/** @param {string} value */
const slugifyTitle = (value) => {
  const slug = value
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .toLocaleLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    throw new Error('The title needs at least one letter or number.');
  }
  return slug;
};

/** @param {string} template @param {string} heading */
const replaceHeading = (template, heading) => {
  if (!/^# [^\r\n]+$/m.test(template)) {
    throw new Error('The document template is missing its title heading.');
  }
  return template.replace(/^# [^\r\n]+$/m, () => heading);
};

const optional = async (operation) => {
  try {
    return await operation;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
};
const readTemplate = async (root, path) => {
  const file = resolve(root, path);
  const info = await optional(lstat(file));
  if (info && !info.isFile()) throw new Error('Choose a regular Markdown template.');
  return readFile(info ? file : resolve(__dirname, '..', 'workspace-starter', path), 'utf8');
};

/**
 * @param {{kind: 'doc' | 'meeting' | 'interview' | 'person' | 'report'; root: string; title: string; organized?:boolean; person?:string; when?:string}} request
 */
const prepareWorkspaceDocument = async ({
  kind,
  root,
  title: rawTitle,
  person,
  when,
  organized,
}) => {
  if (!CREATION_KINDS.has(kind)) {
    throw new Error(`Invalid document kind: ${kind}`);
  }
  const title = normalizeTitle(rawTitle);
  const slug = slugifyTitle(title);
  const directory = {
    doc: 'docs',
    person: 'people',
    report: 'reports',
    interview: 'interviews',
    meeting: 'meetings',
  }[kind];
  const folder = resolve(root, directory);
  const useRoot = kind === 'doc' && organized !== true;
  if (!useRoot) {
    if ((await optional(lstat(folder)))?.isSymbolicLink()) {
      throw new Error('Linked workspace paths cannot be used.');
    }
    await mkdir(folder, { recursive: true });
  }

  const path = useRoot
    ? slug === 'agents'
      ? 'agents-note.md'
      : slug + '.md'
    : directory + '/' + slug + '.md';
  let content = '# ' + title + '\n';
  if (kind === 'meeting') {
    content += '\n## Agenda\n\n- \n\n## Follow-ups\n\n- [ ] \n';
  } else if (kind !== 'doc') {
    const template = await readTemplate(root, directory + '/_template.md');
    content = replaceHeading(template, '# ' + title);
    if (kind === 'interview') {
      const questions = await readTemplate(root, 'interviews/_behavioral.md');
      content = content.trimEnd() + '\n\n' + questions;
    }
  }

  const details = [];
  if (person?.trim()) details.push('**With:** ' + normalizeTitle(person));
  if (when && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when))
    details.push('**When:** ' + when.replace('T', ' '));
  if (details.length) content = content.replace('\n', () => '\n\n' + details.join('\n\n') + '\n');
  return { content, path, root };
};

module.exports = { prepareWorkspaceDocument };
