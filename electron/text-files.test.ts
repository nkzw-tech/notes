import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vite-plus/test';

const require = createRequire(import.meta.url);
const {
  createTextReader,
  formatText,
  listTextFiles,
  readText,
  saveText,
  validTextPath,
} = require('./text-files.cjs');
const { readOpenWindows, writeOpenWindows } = require('./open-windows.cjs');
let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'notes-text-')));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test('indexes names with nested ignore rules, without adding notes, dependencies or hidden files', async () => {
  for (const folder of ['src', 'node_modules', '.cache', 'out']) await mkdir(join(root, folder));
  for (const path of [
    'src/index.ts',
    'src/debug.ts',
    'src/keep.log',
    'README.md',
    'test.log',
    'file.png',
    'node_modules/file',
    'out/result',
    'Makefile',
    '.cache/data',
  ])
    await writeFile(join(root, path), '');
  await writeFile(join(root, '.gitignore'), 'out/\n*.log\n');
  await writeFile(join(root, 'src/.gitignore'), 'debug.ts\n!keep.log\n');
  expect(await listTextFiles(root)).toEqual(['Makefile', 'src/index.ts', 'src/keep.log']);
  expect(validTextPath('.gitignore')).toBe(false);
  expect(validTextPath('.gitignore', true)).toBe(true);
  expect(validTextPath('src/index.ts', true)).toBe(false);
});

test('the workspace tree lists note-like text paths without treating them as Markdown', async () => {
  const { createWorkspaceSession } = require('./workspace-session.cjs');
  await mkdir(join(root, 'drafts'));
  await mkdir(join(root, 'ignored'));
  await writeFile(join(root, '.gitignore'), 'ignored/\n*.txt\n!story.txt\n');
  await writeFile(join(root, 'drafts/.gitignore'), '!keep.txt\n');
  for (const name of [
    'README',
    'drafts/readme',
    'drafts/keep.txt',
    'story.txt',
    'drafts/hide.txt',
    'ignored/README',
    'ignored/Note.md',
    'page.md',
    '_draft.txt',
    'private.TXT',
    'LICENSE',
    'Makefile',
    'README.js',
    '.secret.txt',
    'drafts/code.ts',
  ])
    await writeFile(join(root, name), 'Example');
  await symlink(join(root, 'README'), join(root, 'drafts/README-link.txt'));
  await writeFile(join(root, 'drafts/keep.txt'), Buffer.from([0xff, 0xfe, 65, 0]));
  const session = createWorkspaceSession(root, () => []);
  try {
    const { documents, textPaths } = await session.loadWorkspaceSnapshot();
    expect(documents.map(({ path }: { path: string }) => path)).toEqual([
      'ignored/Note.md',
      'page.md',
    ]);
    expect(textPaths).toEqual(['README', 'drafts/keep.txt', 'drafts/readme', 'story.txt']);
    const index = await session.textIndex();
    for (const path of textPaths) expect(index.has(path)).toBe(true);
    expect((await readText(root, 'drafts/keep.txt')).content).toBe('A');
  } finally {
    session.stopWorkspaceWatchers();
  }
});

test('keeps executable bits, BOM, line endings and the absence of a final newline', async () => {
  const path = 'script';
  const target = join(root, path);
  await writeFile(target, '\uFEFF#!/bin/sh\r\necho old');
  await chmod(target, 0o755);
  const { content, hash } = await readText(root, path);
  expect(content).toBe('#!/bin/sh\necho old');
  await saveText(root, { path, baseHash: hash, content: content.replace('old', 'new') });
  expect(await readFile(target, 'utf8')).toBe('\uFEFF#!/bin/sh\r\necho new');
  if (process.platform !== 'win32') expect((await stat(target)).mode & 0o777).toBe(0o755);
});

test('keeps big-endian UTF-16 when saving a plain text file', async () => {
  const path = 'menu.txt';
  const encode = (s: string) => Buffer.from('\uFEFF' + s, 'utf16le').swap16();
  await writeFile(join(root, path), encode('緑\r青'));
  const { content, hash } = await readText(root, path);
  expect(content).toBe('緑\n青');
  await saveText(root, { path, baseHash: hash, content: content + '\n紫' });
  expect(await readFile(join(root, path))).toEqual(encode('緑\r青\r紫'));
});

test('serializes competing edits and reports the latest external contents on conflict', async () => {
  const path = 'index.js';
  await writeFile(join(root, path), 'original');
  const { hash: baseHash } = await readText(root, path);
  const [a, b] = await Promise.all(
    ['first', 'second'].map((content) => saveText(root, { path, baseHash, content })),
  );
  expect(a.status).toBe('saved');
  expect(b).toMatchObject({ status: 'conflict', document: { content: 'first' } });
  await writeFile(join(root, path), 'outside');
  expect(await saveText(root, { path, baseHash: a.document.hash, content: 'stale' })).toMatchObject(
    { status: 'conflict', document: { content: 'outside' } },
  );
  expect(await readFile(join(root, path), 'utf8')).toBe('outside');
});

test('rejects invalid bytes, oversized files and paths outside the text editor scope', async () => {
  for (const path of [
    '../outside',
    'a/../b',
    '/root',
    'file.MD',
    'a.markdown',
    '.git/config',
    'node_modules/mod/index.js',
  ])
    await expect(readText(root, path)).rejects.toThrow();
  const target = join(root, 'data');
  for (const bytes of [
    [0, 1, 2],
    [0xfe, 0x7f],
  ]) {
    await writeFile(target, Buffer.from(bytes));
    await expect(readText(root, 'data')).rejects.toThrow(/binary/i);
  }
  await truncate(target, 8 * 1024 * 1024 + 1);
  await expect(readText(root, 'data')).rejects.toThrow(/limit/);
});

test.skipIf(process.platform === 'win32')('never follows a linked file or folder', async () => {
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src/source'), 'text');
  await symlink('src/source', join(root, 'alias'));
  await symlink('src', join(root, 'linked'));
  expect(await listTextFiles(root)).toEqual(['src/source']);
  for (const path of ['alias', 'linked/source'])
    await expect(readText(root, path)).rejects.toThrow(/Linked/);
});

test('restores the active source file and unique valid tabs in order', () => {
  const session = {
    workspaceRoot: root,
    recoveryId: 'primary',
    textPath: 'src/entry.ts',
    activePath: 'README.md',
  };
  writeOpenWindows(
    [{ ...session, tabs: ['README.md', '../escape', 'src/entry.ts', 'README.md', false] }],
    root,
  );
  expect(readOpenWindows(root)).toEqual([{ ...session, tabs: ['README.md', 'src/entry.ts'] }]);
});

test('formats code with the project settings, the shared fallback or no formatter for unsupported files', async () => {
  const path = 'src/playback.ts';
  await mkdir(join(root, 'src'));
  const content = 'export const title="Play"';
  await writeFile(join(root, path), content);
  const format = () => formatText(root, { path, content });
  expect(await format()).toBe("export const title = 'Play';\n");
  await writeFile(
    join(root, 'vite.config.ts'),
    'throw Error("Do not execute"); export default defineConfig({fmt:{singleQuote:false,semi:false}})',
  );
  expect(await format()).toBe('export const title = "Play"\n');
  await writeFile(join(root, 'src/.oxfmtrc.json'), '{"ignorePatterns":["*.ts"]}');
  expect(await format()).toBe(content);
  await writeFile(join(root, 'plain.txt'), content);
  expect(await formatText(root, { path: 'plain.txt', content })).toBe(content);
  expect(await readFile(join(root, path), 'utf8')).toBe(content);
});

const { attachFolders, attachedTarget, prefix } = require('./attached-folders.cjs');

test('keeps dropped folders and their active tabs scoped to the original window across restarts', async () => {
  const a = join(root, 'One', 'Project');
  const b = join(root, 'Two', 'Project');
  for (const dir of [a, b]) await mkdir(dir, { recursive: true });
  const session = { workspaceRoot: root, recoveryId: 'primary' };
  const folders = attachFolders(session, [root, a, b, a], () => {});
  expect(folders.map((item: { name: string }) => item.name)).toEqual([
    'One/Project',
    'Two/Project',
  ]);
  const first = prefix(folders[0]) + 'README.md';
  const second = prefix(folders[1]) + 'README.md';
  expect(first).not.toBe(second);
  const invalid = ['../README.md', '.git/config', '/other.ts', 'src/../../test.ts'].map(
    (path) => prefix(folders[0]) + path,
  );
  writeOpenWindows([{ ...session, tabs: [first, second, ...invalid], textPath: second }], root);
  const [restored] = readOpenWindows(root);
  expect(restored.tabs).toEqual([first, second]);
  expect(restored.textPath).toBe(second);
  expect(attachedTarget(restored.attachments, first).folder.root).toBe(a);
  expect(attachedTarget(restored.attachments, second).folder.root).toBe(b);
  expect(attachedTarget([restored.attachments[0]], second)).toBeUndefined();
  expect(attachedTarget(undefined, second)).toBeUndefined();
});

test('indexes visible attached Markdown with code, keeping workspace and ignored files separate', async () => {
  const project = join(root, 'Project');
  for (const dir of ['src', '.git', 'dist', 'node_modules'])
    await mkdir(join(project, dir), { recursive: true });
  for (const path of [
    'README.md',
    'src/game.ts',
    'src/draft.md',
    'dist/game.js',
    'node_modules/README.md',
    'cover.png',
    '.git/config',
  ])
    await writeFile(join(project, path), 'original');
  await writeFile(join(project, '.gitignore'), 'src/draft.md');
  await writeFile(join(root, 'README.md'), 'note');
  expect(await listTextFiles(project, true)).toEqual(['README.md', 'src/game.ts']);
  const path = 'README.md';
  await expect(readText(project, path)).rejects.toThrow();
  const { hash: baseHash } = await readText(project, path, 'attachment');
  await saveText(project, { path, baseHash, content: 'updated\n' }, 'attachment');
  expect(await readFile(join(project, path), 'utf8')).toBe('updated\n');
  expect(await readFile(join(root, path), 'utf8')).toBe('note');
  await expect(readText(project, '../README.md', 'attachment')).rejects.toThrow();
});

test('speculative reads tolerate missing files and revalidate changes and links before opening', async () => {
  const reader = createTextReader();
  const path = 'sample.ts';
  const target = join(root, path);
  await expect(reader.preload(root, path)).resolves.toBeNull();
  await writeFile(target, 'first');
  expect((await reader.open(root, path)).content).toBe('first');
  await reader.preload(root, path);
  await writeFile(target, 'changed');
  expect((await reader.open(root, path)).content).toBe('changed');
  await reader.preload(root, path);
  await rm(target);
  await writeFile(join(root, 'other.ts'), 'other');
  await symlink('other.ts', target);
  await expect(reader.open(root, path)).rejects.toThrow('Linked files');
});
