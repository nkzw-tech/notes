import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

const require = createRequire(import.meta.url);
const { createCaptureService, appendText, prependText } = require('./capture-service.cjs');
const { captureTargets } = require('./capture-windows.cjs');
const { parseCommand, sendCommand } = require('./cli.cjs');
const { executeCommand, serveCommand } = require('./cli-service.cjs');
const { hashContent, writeDocument } = require('./document-service.cjs');
const tty = { isTTY: true };
let dir: string;
let root: string;
const storage = () => join(dir, 'data');
const note = 'Journal.md';
const append = () => ({ id: 'append', root, path: note, text: 'New text' });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'idee-capture-'));
  root = join(dir, 'workspace');
  await mkdir(root);
  await writeFile(join(root, note), 'First line');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('creates visible Markdown exclusively and deduplicates concurrent requests across restarts', async () => {
  const { save } = createCaptureService({ storage });
  await mkdir(join(root, 'Trips'));
  const request = { id: 'one', root, folder: 'Trips', text: 'Take the train' };
  const [first, second] = await Promise.all([save(request), save({ ...request, id: 'two' })]);
  expect(first.path).toBe('Trips/Take the train.md');
  expect(second.path).toBe('Trips/Take the train (1).md');
  expect(await createCaptureService({ storage }).save(request)).toEqual(first);
  await expect(save({ ...request, text: 'Different text' })).rejects.toThrow(/already used/);
  await expect(save({ ...request, id: 'bad', folder: '../escape' })).rejects.toThrow();
  const safe = await save({ root, id: 'safe', text: '../../Hike' });
  expect(safe.path).toBe('Hike.md');
  expect(safe.content).toBe('../../Hike\n');
});

test('preserves bytes, trailing spaces and line endings while inserting only missing separators', () => {
  expect(appendText('\uFEFFNote  \r\n', 'a\nb')).toBe('\uFEFFNote  \r\n\r\na\r\nb\r\n');
  expect(appendText('Note\n\n\n', 'a  \n')).toBe('Note\n\n\na  \n');
  expect(appendText('Note\n', '\na')).toBe('Note\n\na\n');
  expect(appendText('', 'a')).toBe('a\n');
});

test('serializes concurrent appends, rejects stale previews and never replays a confirmed write', async () => {
  const { save } = createCaptureService({ storage });
  const request = append();
  const [saved, retry] = await Promise.all([save(request), save(request)]);
  expect(saved.content).toBe('First line\n\nNew text\n');
  expect(retry).toEqual(saved);
  await expect(save({ ...request, id: 'next', baseHash: 'old' })).rejects.toThrow(/changed/);
  await writeFile(join(root, note), 'First line');
  await expect(save(request)).rejects.toThrow(/changed/);
  expect(await readFile(join(root, note), 'utf8')).toBe('First line');
});

test('flushes one live draft outside the file lock and notifies both windows after saving', async () => {
  const publish = vi.fn();
  let dirty = true;
  const editor = {
    prepare: () => (dirty ? 'dirty' : 'clean'),
    flush: async () => {
      const doc = await writeDocument({
        root,
        path: note,
        content: 'Live draft',
        baseHash: hashContent('First line'),
      });
      dirty = false;
      return doc.hash;
    },
  };
  const service = createCaptureService({
    storage,
    publish,
    clients: () => [editor, { prepare: () => 'clean' }],
  });
  expect(await service.status(root, note)).toBe('dirty');
  const document = await service.save(append());
  expect(document.content).toBe('Live draft\n\nNew text\n');
  expect(publish).toHaveBeenCalledWith(root, document);
  const sessions = new Map([
    [1, { workspaceRoot: root }],
    [2, { workspaceRoot: root, fileName: note }],
    [3, { workspaceRoot: '', attachments: [{ root, id: 'folder' }] }],
    [4, { workspaceRoot: root, fileName: 'Other.md' }],
  ]);
  expect(captureTargets(sessions, root, note)).toEqual([
    { id: 1, path: note },
    { id: 2, path: note },
    { id: 3, path: ':folder/' + note },
  ]);
});

test('blocks divergent and recovered drafts and rechecks both disk and editor before replacement', async () => {
  const flush = vi.fn();
  const editor = { prepare: () => 'dirty', flush };
  const clients = vi.fn().mockReturnValue([editor, editor]);
  const { save } = createCaptureService({ storage, clients });
  await expect(save(append())).rejects.toThrow(/unsaved edits/);
  expect(flush).not.toHaveBeenCalled();
  clients.mockReturnValueOnce([{ prepare: () => 'blocked' }]);
  await expect(save(append())).rejects.toThrow(/unsaved edits/);
  clients.mockReturnValueOnce([]).mockReturnValueOnce([editor]);
  await expect(save(append())).rejects.toThrow(/unsaved edits/);
  expect(await readFile(join(root, note), 'utf8')).toBe('First line');
  clients.mockReturnValueOnce([]).mockReturnValueOnce([
    {
      prepare: async () => {
        await writeFile(join(root, note), 'Outside edit');
        return 'clean';
      },
    },
  ]);
  await expect(save(append())).rejects.toThrow(/changed/);
  expect(await readFile(join(root, note), 'utf8')).toBe('Outside edit');
});

test('refuses missing, linked, hidden and binary destinations', async () => {
  const { save } = createCaptureService({ storage });
  await symlink(join(root, note), join(root, 'linked.md'));
  await writeFile(join(root, 'binary.md'), Buffer.from([255]));
  for (const path of [
    'absent.md',
    'linked.md',
    'binary.md',
    '.hidden.md',
    '../outside.md',
    'file.txt',
  ]) {
    await expect(save({ ...append(), path })).rejects.toThrow();
  }
  expect(await readFile(join(root, 'binary.md'))).toEqual(Buffer.from([255]));
});

test('only opens the panel on interactive capture and rejects invalid or ambiguous stdin', async () => {
  expect(await parseCommand(['capture'], root, tty)).toMatchObject({ verb: 'panel' });
  const pipe = (bytes: number[]) => Readable.from([Buffer.from(bytes)]);
  for (const input of [[], [255], [0], [32]])
    await expect(parseCommand(['capture'], root, pipe(input))).rejects.toThrow();
  await expect(parseCommand(['capture', 'a'], root, pipe([65]))).rejects.toThrow(/pipe/);
  expect(await parseCommand(['append', note, '--json'], root, pipe([65]))).toMatchObject({
    path: join(root, note),
    text: 'A',
  });
});

test('uses only the chosen default or explicit workspace and searches saved lines over the terminal transport', async () => {
  const service = createCaptureService({ storage });
  const panel = vi.fn();
  const run = async (...args: string[]) =>
    executeCommand(await parseCommand(args, root, tty), service, panel, vi.fn());
  await expect(run('capture', 'New note')).rejects.toThrow(/--workspace/);
  await run('append', note, 'Take the train');
  await mkdir(join(root, '.hidden'));
  await writeFile(join(root, '.hidden', note), 'Private');
  await expect(run('append', '.hidden/' + note, 'Skip')).rejects.toThrow(/visible/);
  await expect(run('append', '../outside.md', 'Skip', '--workspace', '.')).rejects.toThrow();
  service.configure({ root });
  await run('capture');
  expect(panel).toHaveBeenCalledOnce();
  const query = await parseCommand(['search', 'TRAIN'], root, tty);
  const results = await sendCommand(query, (directory: string, fail: (e: unknown) => void) => {
    void serveCommand(directory, service, panel, vi.fn()).catch(fail);
  });
  expect(results).toEqual({ matches: [{ path: note, line: 3, excerpt: 'Take the train' }] });
  service.configure({ root: null });
  expect(await run('search', 'missing', '--workspace', '.')).toEqual({ matches: [] });
});

test('reconciles a lost acknowledgement with an identical retry', async () => {
  const { save } = createCaptureService({
    storage,
    publish: () => {
      throw Error('Lost reply');
    },
  });
  await expect(save(append())).rejects.toThrow('Lost reply');
  const result = await createCaptureService({ storage }).save(append());
  expect(result.content).toBe('First line\n\nNew text\n');
});

const image = {
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5sAAAAASUVORK5CYII=',
  name: 'Train.png',
};

test('rejected captures never publish their attachment, including a draft change while staging', async () => {
  const request = { ...append(), image, baseHash: hashContent('First line') };
  const clients = vi.fn().mockReturnValue([]);
  const { save } = createCaptureService({ storage, clients });
  await expect(save({ ...request, baseHash: 'stale' })).rejects.toThrow(/changed/);
  expect(await readdir(root)).toEqual([note]);
  const blocked = [{ prepare: () => 'blocked' }];
  clients.mockReturnValueOnce(blocked);
  await expect(save(request)).rejects.toThrow(/unsaved/);
  await expect(save({ ...request, text: 'a'.repeat(2 * 1024 * 1024 - 5) })).rejects.toThrow(/2 MB/);
  expect(await readdir(root)).toEqual([note]);
  clients.mockReturnValueOnce([]).mockReturnValueOnce([]).mockReturnValueOnce(blocked);
  await expect(save(request)).rejects.toThrow(/unsaved/);
  expect(await readdir(root)).toEqual([note]);
  expect(await readFile(join(root, note), 'utf8')).toBe('First line');
  const result = await save(request);
  expect(result.content).toMatch(/!\[Train\]\(assets\/Train-[a-f0-9]{16}\.png\)\n$/);
  expect(await save(request)).toEqual(result);
  expect(await readdir(join(root, 'assets'))).toHaveLength(1);
});

test('a disk edit during image staging leaves the outside edit and shared attachment intact', async () => {
  const clients = vi.fn().mockReturnValue([]);
  const { save } = createCaptureService({ storage, clients });
  const attachment = 'shared';
  const created = await save({ root, text: '', title: 'Image', image, id: 'create', attachment });
  const assets = join(root, 'assets');
  const [name] = await readdir(assets);
  expect(created.content).toBe('![Train](assets/' + name + ')\n');
  clients
    .mockReturnValueOnce([])
    .mockReturnValueOnce([])
    .mockReturnValueOnce([
      {
        prepare: async () => {
          await writeFile(join(root, note), 'External change');
          return 'clean';
        },
      },
    ]);
  await expect(save({ ...append(), attachment, image })).rejects.toThrow(/changed/);
  expect(await readFile(join(root, note), 'utf8')).toBe('External change');
  expect(await readdir(assets)).toEqual([name]);
  expect(await readFile(join(assets, name), 'base64')).toBe(image.data);
});

test('prepends under a leading title, preserving front matter, spacing and the original body', () => {
  expect(prependText('', 'new')).toBe('new\n');
  expect(prependText('## Tasks\n', 'new')).toBe('new\n\n## Tasks\n');
  expect(prependText('# Title', 'new')).toBe('# Title\n\nnew\n');
  expect(prependText('# Title\n\nold\n', 'new')).toBe('# Title\n\nnew\n\nold\n');
  expect(prependText('old\n# Later', 'new')).toBe('new\n\nold\n# Later');
  const head = '\ufeff---\r\ntags: [a]\r\n---\r\n\r\n# Tasks\r\n';
  expect(prependText(head + '\r\nold  \r\n', 'new\nentry')).toBe(
    head + '\r\nnew\r\nentry\r\n\r\nold  \r\n',
  );
});

test('terminal capture follows the chosen file, explicit folders and search stay independent', async () => {
  const service = createCaptureService({ storage });
  service.configure({ root, path: note, placement: 'prepend' });
  const other = join(dir, 'elsewhere');
  await mkdir(other);
  const run = async (...args: string[]) =>
    executeCommand(await parseCommand(args, other, tty), service, vi.fn(), vi.fn());
  await run('capture', 'Today');
  expect(await readFile(join(root, note), 'utf8')).toBe('Today\n\nFirst line');
  expect(await run('search', 'Today')).toEqual({ matches: [] });
  await run('capture', 'Separate', '--workspace', '.');
  expect(await readFile(join(other, 'Separate.md'), 'utf8')).toBe('Separate\n');
  expect(await readFile(join(root, note), 'utf8')).toBe('Today\n\nFirst line');
});

test('a deleted capture default creates one new note and preserves the other settings', async () => {
  const service = createCaptureService({ storage });
  const settings = { root, path: note, position: 2, placement: 'prepend', enabled: true };
  service.configure(settings);
  await rm(join(root, note));
  const request = {
    ...append(),
    baseHash: hashContent('First line'),
    useDefault: true,
    placement: 'prepend',
  };
  const saved = await service.save(request);
  expect(saved.path).toBe('New text.md');
  expect(await service.save(request)).toEqual(saved);
  expect(await readdir(root)).toEqual(['New text.md']);
  expect(service.preferences()).toEqual({ ...settings, path: null });
});

test('only implicit capture can fall back when a file disappears', async () => {
  const service = createCaptureService({ storage });
  service.configure({ root, path: note });
  await rm(join(root, note));
  const run = async (...args: string[]) =>
    executeCommand(await parseCommand(args, root, tty), service, vi.fn(), vi.fn());
  await expect(run('append', note, 'Explicit')).rejects.toThrow();
  expect(service.preferences().path).toBe(note);
  expect(await readdir(root)).toEqual([]);
  expect(await run('capture', 'Morning walk')).toMatchObject({
    path: join(await realpath(root), 'Morning walk.md'),
  });
  expect(service.preferences().path).toBeNull();
});

test('an unavailable workspace, cloud placeholder or failed iCloud check retains the destination', async () => {
  const service = createCaptureService({ storage });
  service.configure({ root, path: note });
  await rm(join(root, note));
  const placeholder = join(root, '.' + note + '.icloud');
  await writeFile(placeholder, '');
  expect(await service.clearDeletedDefault(root, note)).toBe(false);
  await rm(placeholder);
  const bridge = require('./liquid-glass.cjs') as typeof import('./liquid-glass.cjs');
  const state = vi.spyOn(bridge, 'cloudRequest');
  try {
    for (const failure of [
      { cloud: true, missing: true },
      { downloading: true },
      { error: 'Offline' },
    ]) {
      state.mockResolvedValue(failure);
      expect(await service.clearDeletedDefault(root, note)).toBe(false);
      await expect(service.save({ ...append(), useDefault: true })).rejects.toThrow();
      expect(service.preferences().path).toBe(note);
    }
  } finally {
    state.mockRestore();
  }
  await rm(root, { recursive: true });
  expect(await service.clearDeletedDefault(root, note)).toBe(false);
  expect(service.preferences().path).toBe(note);
});

test('a deleted folder clears its default and a stale panel cannot clear a replacement', async () => {
  const service = createCaptureService({ storage });
  const path = 'Trips/Todo.md';
  service.configure({ root, path });
  expect(await service.clearDeletedDefault(root, path)).toBe(true);
  expect(service.preferences().path).toBeNull();
  service.configure({ root, path: note });
  await service.clearDeletedDefault(root, path);
  expect(service.preferences().path).toBe(note);
});

test('capture follows the active file, then open tabs, then the current or last window', () => {
  const { captureMode } = require('./capture-windows.cjs');
  const windows = new Map([
    [
      1,
      {
        workspaceRoot: root,
        activePath: 'Other.md',
        tabs: [note],
        layout: { editorMode: 'Document' },
      },
    ],
    [
      2,
      {
        workspaceRoot: root,
        activePath: note,
        tabs: [note, 'Todo.md'],
        layout: { editorMode: 'Markdown' },
      },
    ],
  ]);
  expect(captureMode(windows, root, note, [1, 2])).toBe('Markdown');
  expect(captureMode(windows, root, 'Todo.md', [1, 2])).toBe('Markdown');
  expect(captureMode(windows, root, 'Closed.md', [1, 2])).toBe('Document');
  expect(captureMode(windows, root, undefined, [2, 1])).toBe('Markdown');
  expect(captureMode(new Map(), root, note, [], () => 'Markdown')).toBe('Markdown');
  expect(captureMode(new Map(), root, note, [], () => 'Split')).toBe('Document');
  const attached = new Map([
    [
      3,
      {
        workspaceRoot: dir,
        textPath: ':garden/' + note,
        attachments: [{ root, id: 'garden', mode: 'Markdown' }],
        layout: { editorMode: 'Document' },
      },
    ],
  ]);
  expect(captureMode(attached, root, note, [3])).toBe('Markdown');
});
