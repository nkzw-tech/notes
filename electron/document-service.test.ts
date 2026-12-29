import { existsSync } from 'node:fs';
import {
  realpath,
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  symlink,
  readFile,
  readdir,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';

const require = createRequire(import.meta.url);
const {
  DocumentConflictError,
  createWorkspaceDocument,
  deleteDocument,
  deleteInterview,
  formatDocumentContent,
  listDocuments,
  readDocument,
  readDocumentSync,
  restoreDocument,
  writeDocument,
  writeDocumentSync,
} = require('./document-service.cjs') as {
  DocumentConflictError: new (document: StoredDocument) => Error & { document: StoredDocument };
  createWorkspaceDocument: (request: {
    kind: 'doc' | 'interview' | 'person' | 'report';
    organized?: boolean;
    root: string;
    title: string;
  }) => Promise<StoredDocument>;
  deleteDocument: (request: { path: string; root: string }) => Promise<{ path: string }>;
  deleteInterview: (request: { path: string; root: string }) => Promise<{ path: string }>;
  formatDocumentContent: (request: {
    content: string;
    path: string;
    root: string;
  }) => Promise<string>;
  listDocuments: (root: string) => Promise<StoredDocument[]>;
  readDocument: (root: string, path: string) => Promise<StoredDocument>;
  readDocumentSync: (root: string, path: string) => StoredDocument;
  restoreDocument: (request: {
    content: string;
    path: string;
    root: string;
  }) => Promise<StoredDocument>;
  writeDocument: (request: {
    baseHash: string;
    content: string;
    path: string;
    root: string;
  }) => Promise<StoredDocument>;
  writeDocumentSync: (request: {
    baseHash: string;
    content: string;
    path: string;
    root: string;
  }) => StoredDocument;
};

type StoredDocument = {
  content: string;
  hash: string;
  mtimeMs: number;
  path: string;
};

const {
  manageFile,
  readWorkspaceFiles,
  deleteDocument: removeFile,
} = require('./document-service.cjs') as typeof import('./document-service.cjs');
const roots: string[] = [];

const createWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'meetings-electron-'));
  roots.push(root);
  await Promise.all(
    ['docs', 'interviews', 'meetings', 'people', 'reports'].map((directory) =>
      mkdir(join(root, directory)),
    ),
  );
  await Promise.all([
    writeFile(
      join(root, 'AGENTS.md'),
      '- **Next person number:** 34\n- **Next interview number:** 15\n',
    ),
    writeFile(join(root, 'docs', 'todo.md'), '# ToDo\n'),
    writeFile(join(root, 'interviews', '01-candidate.md'), '# 1. Candidate\n'),
    writeFile(join(root, 'people', '01-person.md'), '# Person\n'),
    writeFile(join(root, 'people', '_template.md'), '# Hidden\n'),
  ]);
  return root;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe('Electron document service', () => {
  test.runIf(
    process.platform === 'darwin' &&
      existsSync(join(import.meta.dirname, 'native/liquid-glass.node')),
  )('coordinated writers sharing a base cannot overwrite each other', async () => {
    const { coordinatedNote } =
      require('./document-service.cjs') as typeof import('./document-service.cjs');
    const root = await realpath(await createWorkspace());
    const path = 'example.md';
    const file = join(root, path);
    const original = '\uFEFF# Example 🪴\n\n- One\n- Two\n';
    await writeFile(file, original);
    const initial = await coordinatedNote(file, path);
    expect(initial.content).toBe(original);
    const attempts = await Promise.allSettled(
      ['# Short\n', original + '- Three\n'].map((content) =>
        coordinatedNote(file, path, { baseHash: initial.hash, content }),
      ),
    );
    const saved = await readFile(file, 'utf8');
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const conflict = attempts.find((result) => result.status === 'rejected');
    expect(conflict?.reason).toBeInstanceOf(DocumentConflictError);
    expect(conflict?.reason.document.content).toBe(saved);
  });
  test('only skips unavailable link sources for a confirmed, downloaded note', async () => {
    const root = join(await createWorkspace(), 'Library/Mobile Documents/Notes');
    await mkdir(root, { recursive: true });
    const path = 'untitled.md';
    await writeFile(join(root, path), '');
    await writeFile(join(root, 'other.md'), 'Offline');
    const bridge = require('./liquid-glass.cjs') as typeof import('./liquid-glass.cjs');
    const location = vi.spyOn(bridge, 'inCloudDrive').mockReturnValue(true);
    const status = vi.spyOn(bridge, 'cloudRequest').mockImplementation(async (file) => ({
      missing: file === join(root, 'other.md'),
    }));
    const state = vi
      .spyOn(bridge, 'cloudDocument')
      .mockImplementation(async (file) =>
        file === join(root, 'other.md')
          ? { missing: true }
          : { content: await readFile(file, 'utf8'), mtimeMs: 1 },
      );
    try {
      const { hash: baseHash } = await readDocument(root, path);
      await expect(removeFile({ baseHash, path, root })).rejects.toThrow('Download all');
      const request = { allowOffline: true, baseHash, path, root };
      await expect(removeFile({ ...request, path: 'other.md' })).rejects.toThrow(
        'Download the note',
      );
      await writeFile(join(root, 'links.md'), '[Link](untitled.md)');
      await expect(removeFile(request)).rejects.toThrow('links.md');
      await writeFile(join(root, 'links.md'), 'No links');
      await writeFile(join(root, path), 'Newer');
      await expect(removeFile(request)).rejects.toThrow('changed on disk');
      await writeFile(join(root, path), '');
      await expect(removeFile(request)).resolves.toEqual({ path });
      expect((await readdir(root)).sort()).toEqual(['links.md', 'other.md']);
    } finally {
      state.mockRestore();
      location.mockRestore();
      status.mockRestore();
    }
  });
  test('moves a nested file to the workspace root and never replaces an existing file', async () => {
    const root = await createWorkspace();
    const path = 'docs/todo.md';
    const request = {
      baseHash: (await readDocument(root, path)).hash,
      folder: '',
      path,
      type: 'move',
    } as const;
    await writeFile(join(root, 'todo.md'), 'Unrelated');
    await expect(manageFile(root, request)).rejects.toThrow('already in use');
    expect(await readFile(join(root, 'todo.md'), 'utf8')).toBe('Unrelated');
    await rm(join(root, 'todo.md'));
    await expect(manageFile(root, request)).resolves.toMatchObject({
      document: { path: 'todo.md' },
    });
    expect(await readFile(join(root, 'todo.md'), 'utf8')).toBe('# ToDo\n');
    await expect(readFile(join(root, path))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('reviews every attachment before sending the whole folder to Trash once', async () => {
    const root = await createWorkspace();
    const folder = 'assets';
    const directory = join(root, folder);
    await mkdir(directory);
    await writeFile(join(directory, '.DS_Store'), 'Finder metadata');
    const trash = vi.fn(async () => {});
    const plan = { documents: [], folder, folders: [folder] };
    const check = async () => {
      const preview = await manageFile(root, { ...plan, type: 'checkDeleteFolder' }, trash);
      if (!('folder' in preview)) throw Error('Expected a folder');
      return preview.extras;
    };
    expect(await check()).toBeUndefined();
    const photo = join(directory, 'photo.PNG');
    await writeFile(photo, 'Fictional attachment');
    const snapshot = await readWorkspaceFiles(root);
    expect(snapshot.folders).toContain(folder);
    expect(snapshot.documents.some(({ path }) => path.startsWith('assets/'))).toBe(false);
    const extras = await check();
    expect(extras).toMatchObject({ images: 1, files: 0, pdfs: 0 });
    const remove = { ...plan, extras, type: 'deleteFolder' as const };
    await expect(manageFile(root, { ...remove, extras: undefined }, trash)).rejects.toThrow(
      'folder changed',
    );
    await writeFile(photo, 'A replacement with the same name');
    await expect(manageFile(root, remove, trash)).rejects.toThrow('folder changed');
    await mkdir(join(directory, 'Exports'));
    plan.folders.push('assets/Exports');
    await writeFile(join(directory, 'Exports', 'cover.jpg'), 'A cover');
    await writeFile(join(directory, 'Exports', 'map.PDF'), 'A map');
    await writeFile(join(directory, 'index.txt'), 'An index');
    const reviewed = await check();
    expect(reviewed).toMatchObject({ images: 2, files: 1, pdfs: 1 });
    expect(trash).not.toHaveBeenCalled();
    await manageFile(root, { ...remove, extras: reviewed }, trash);
    expect(trash).toHaveBeenCalledExactlyOnceWith(directory);
  });

  test('a desktop review never authorizes permanent deletion or following a link', async () => {
    const root = await createWorkspace();
    const folder = 'assets';
    await mkdir(join(root, folder));
    const photo = join(root, folder, 'photo.png');
    await writeFile(photo, 'Fictional attachment');
    const plan = { documents: [], folder, folders: [folder], type: 'checkDeleteFolder' as const };
    const trash = vi.fn(async () => {});
    const preview = await manageFile(root, plan, trash);
    if (!('extras' in preview)) throw Error('Expected an attachment');
    await expect(manageFile(root, plan)).rejects.toThrow('photo.png');
    await expect(
      manageFile(root, { ...plan, type: 'deleteFolder', extras: preview.extras }),
    ).rejects.toThrow('photo.png');
    await symlink(await createWorkspace(), join(root, folder, 'Alias'), 'junction');
    await expect(manageFile(root, plan, trash)).rejects.toThrow('Alias');
    expect(trash).not.toHaveBeenCalled();
    expect(await readFile(photo, 'utf8')).toBe('Fictional attachment');
  });

  test('trashes a confirmed folder once and guards the root, linked paths and unreviewed contents', async () => {
    const root = await createWorkspace();
    const path = 'docs/todo.md';
    const { hash } = await readDocument(root, path);
    const trashCalls: Array<string> = [];
    const trash = async (file: string) => {
      trashCalls.push(file);
    };
    const plan = {
      documents: [{ hash, path }],
      folder: 'docs',
      folders: ['docs'],
      type: 'deleteFolder' as const,
    };
    for (const folder of ['', '..', 'docs/..', '.private', '/']) {
      await expect(
        manageFile(root, { ...plan, documents: [], folder, folders: [folder] }, trash),
      ).rejects.toThrow();
    }
    await symlink(await createWorkspace(), join(root, 'Alias'), 'junction');
    await expect(
      manageFile(root, { ...plan, documents: [], folder: 'Alias', folders: ['Alias'] }, trash),
    ).rejects.toThrow();
    for (const name of ['Other.md', 'photo.jpg', '.private', '_template.md']) {
      await writeFile(join(root, 'docs', name), 'Keep me');
      await expect(manageFile(root, plan, trash)).rejects.toThrow();
      await rm(join(root, 'docs', name));
    }
    await writeFile(join(root, path), 'Changed since confirmation');
    await expect(manageFile(root, plan, trash)).rejects.toThrow('folder changed');
    await writeFile(join(root, path), '# ToDo\n');
    await mkdir(join(root, 'docs/Empty'));
    await expect(manageFile(root, plan, trash)).rejects.toThrow('folder changed');
    plan.folders.push('docs/Empty');
    await writeFile(join(root, 'other.md'), '[Link](docs/todo.md)');
    await expect(manageFile(root, plan, trash)).rejects.toThrow('references');
    await rm(join(root, 'other.md'));
    expect(trashCalls).toEqual([]);
    await manageFile(root, plan, trash);
    expect(trashCalls).toEqual([join(root, 'docs')]);
    await manageFile(root, plan);
    expect(await readdir(root)).not.toContain('docs');
  });

  test('creates independent first edits in the root without overwriting an existing note', async () => {
    const root = await createWorkspace();
    await writeFile(join(root, 'untitled.md'), 'Existing');
    const paths = await Promise.all(
      ['First\n', 'Second\n'].map(async (content) => {
        const result = await manageFile(root, { content, folder: '', type: 'create' });
        if (!('document' in result)) throw Error('Expected a note');
        expect(result.document.content).toBe(content);
        expect(await readDocument(root, result.document.path)).toEqual(result.document);
        return result.document.path;
      }),
    );
    expect(paths.sort()).toEqual(['untitled (1).md', 'untitled (2).md']);
    expect(await readFile(join(root, 'untitled.md'), 'utf8')).toBe('Existing');
  });

  test('creates empty notes exclusively and keeps empty subfolders in the snapshot', async () => {
    const root = await createWorkspace();
    await manageFile(root, { folder: 'docs', name: 'Winter', type: 'folder' });
    await manageFile(root, { folder: 'docs/Winter', name: 'Plans', type: 'folder' });
    const folder = 'docs/Winter/Plans';
    await writeFile(join(root, folder, 'untitled.md'), 'Keep me');
    const created = await Promise.all([
      manageFile(root, { folder, type: 'create' }),
      manageFile(root, { folder, type: 'create' }),
    ]);
    expect(created.map((result) => 'document' in result && result.document.path).sort()).toEqual([
      folder + '/untitled (1).md',
      folder + '/untitled (2).md',
    ]);
    expect(await readFile(join(root, folder, 'untitled.md'), 'utf8')).toBe('Keep me');
    await manageFile(root, { folder: 'docs', name: 'Empty', type: 'folder' });
    const snapshot = await readWorkspaceFiles(root);
    expect(snapshot.folders).toContain('docs/Empty');
    expect(
      snapshot.documents.find((doc) => doc.path === folder + '/untitled (1).md')?.content,
    ).toBe('');
  });

  test('renames nested folders in place without replacing siblings or following links', async () => {
    const root = await createWorkspace();
    const folder = 'docs/Field notes';
    const source = join(root, folder);
    await mkdir(join(source, 'Maps'), { recursive: true });
    await mkdir(join(root, 'docs/Existing'));
    await writeFile(join(source, 'Maps/Route.md'), 'North');
    await writeFile(join(source, 'Data.txt'), 'Keep this');
    const rename = (folder: string, name: string) =>
      manageFile(root, { type: 'renameFolder', folder, name });
    for (const name of [
      'Existing',
      '',
      'node_modules',
      '.hidden',
      '../Elsewhere',
      'New/Name',
      'New\\Name',
      'New:Name',
    ]) {
      await expect(rename(folder, name)).rejects.toThrow();
    }
    for (const path of ['', '..', 'docs/..', 'docs/todo.md', '/docs', '.private']) {
      await expect(rename(path, 'Moved')).rejects.toThrow();
    }
    if (process.platform !== 'win32') {
      await symlink(source, join(root, 'Alias'));
      await expect(rename('Alias', 'Moved')).rejects.toThrow();
      await expect(rename('Alias/Maps', 'Moved')).rejects.toThrow();
    }
    expect(await rename(folder, 'Plans')).toEqual({ folder: 'docs/Plans' });
    const snapshot = await readWorkspaceFiles(root);
    expect(snapshot.folders).toContain('docs/Plans/Maps');
    expect(snapshot.folders).not.toContain(folder);
    expect(snapshot.documents).toContainEqual(
      expect.objectContaining({ path: 'docs/Plans/Maps/Route.md', content: 'North' }),
    );
    expect(await readFile(join(root, 'docs/Plans/Data.txt'), 'utf8')).toBe('Keep this');
  });

  test('renames the full filename and moves the same stored note without clobbering a target', async () => {
    const root = await createWorkspace();
    const path = 'docs/todo.md';
    const { hash: baseHash } = await readDocument(root, path);
    const name = 'Day 1.markdown';
    await manageFile(root, { baseHash, name, path, type: 'rename' });
    await expect(readFile(join(root, path))).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(join(root, name), 'Unrelated');
    const move = { baseHash, folder: '', path: 'docs/' + name, type: 'move' } as const;
    await expect(manageFile(root, move)).rejects.toThrow('already in use');
    expect(await readFile(join(root, name), 'utf8')).toBe('Unrelated');
    await expect(manageFile(root, { ...move, folder: 'meetings' })).resolves.toMatchObject({
      document: { content: '# ToDo\n', hash: baseHash, path: 'meetings/' + name },
    });
    await expect(readFile(join(root, move.path))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('rejects unsafe leaf names, linked folders, non-Markdown files and stale file operations', async () => {
    const root = await createWorkspace();
    const path = 'docs/todo.md';
    const { hash: baseHash } = await readDocument(root, path);
    for (const name of [
      '../other.md',
      'sub/other.md',
      'sub\\other.md',
      '/tmp/test.md',
      'a:b.md',
      '.hidden.md',
      '_template.md',
      'note.txt',
      'bad\0name.md',
      '  ',
    ]) {
      await expect(manageFile(root, { baseHash, name, path, type: 'rename' })).rejects.toThrow();
    }
    const outside = await createWorkspace();
    await symlink(outside, join(root, 'Alias'), 'junction');
    for (const folder of ['..', 'docs/..', 'Alias', '.hidden', '/tmp', 'docs\\..']) {
      await expect(manageFile(root, { folder, type: 'create' })).rejects.toThrow();
      await expect(manageFile(root, { folder, name: 'Maps', type: 'folder' })).rejects.toThrow();
      await expect(manageFile(root, { baseHash, folder, path, type: 'move' })).rejects.toThrow();
    }
    for (const name of ['../Maps', 'Trips/Maps', '..', '.private', 'node_modules']) {
      await expect(manageFile(root, { folder: 'docs', name, type: 'folder' })).rejects.toThrow();
    }
    await writeFile(join(root, path), 'Changed externally');
    await expect(
      manageFile(root, { baseHash, name: 'later.md', path, type: 'rename' }),
    ).rejects.toThrow('changed on disk');
    await expect(removeFile({ baseHash, path, root })).rejects.toThrow('changed on disk');
    expect(await readFile(join(root, path), 'utf8')).toBe('Changed externally');
  });

  test('discovers existing Markdown recursively and leaves the folder intact', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fictional-folder-'));
    roots.push(root);
    await mkdir(join(root, 'Trips', 'Maps'), { recursive: true });
    await mkdir(join(root, '.hidden'));
    await writeFile(join(root, 'Plan.md'), '# Example');
    await writeFile(join(root, 'Trips', 'Maps', 'Index.MARKDOWN'), '# Map');
    await writeFile(join(root, '.hidden', 'Skip.md'), '# Skip');
    await symlink(await createWorkspace(), join(root, 'Linked'), 'junction');
    const before = await readdir(root);
    expect((await listDocuments(root)).map(({ path }) => path)).toEqual([
      'Plan.md',
      'Trips/Maps/Index.MARKDOWN',
    ]);
    await expect(readDocument(root, 'Linked/docs/todo.md')).rejects.toThrow('Linked');
    expect(await readdir(root)).toEqual(before);
    await expect(
      createWorkspaceDocument({ kind: 'doc', root, title: 'New note', organized: false }),
    ).resolves.toMatchObject({ path: 'new-note.md' });
    expect(await readdir(root)).toEqual([...before, 'new-note.md'].sort());
    await expect(
      createWorkspaceDocument({ kind: 'interview', root, title: 'Example', organized: false }),
    ).resolves.toMatchObject({ path: 'interviews/example.md' });
    expect(await readdir(join(root, 'interviews'))).toEqual(['example.md']);
    expect(await readdir(root)).not.toContain('config');
  });

  test('a standalone file session cannot read or overwrite its neighbors', async () => {
    const { createWorkspaceSession } =
      require('./workspace-session.cjs') as typeof import('./workspace-session.cjs');
    const root = await createWorkspace();
    await writeFile(join(root, 'Plan.md'), '# Example');
    const session = createWorkspaceSession(root, () => [], 'Plan.md');
    try {
      const snapshot = await session.loadWorkspaceSnapshot();
      expect(snapshot.documents.map((doc) => doc.path)).toEqual(['Plan.md']);
      const sibling = await readDocument(root, 'docs/todo.md');
      const request = { baseHash: sibling.hash, content: 'changed', path: sibling.path };
      await expect(session.saveDocument(request, null)).resolves.toMatchObject({ status: 'error' });
      expect(session.saveDocumentSync(request, null)).toMatchObject({ status: 'error' });
      expect(() => session.requireWorkspaceRoot()).toThrow();
      expect(await readDocument(root, sibling.path)).toEqual(sibling);
      await expect(
        session.saveDocument(
          { ...request, path: 'Plan.md', baseHash: snapshot.documents[0]!.hash },
          null,
        ),
      ).resolves.toMatchObject({ status: 'saved' });
      expect(await readFile(join(root, 'Plan.md'), 'utf8')).toBe('changed');
    } finally {
      session.stopWorkspaceWatchers();
    }
  });

  test('organizing moves only reviewed paths and refuses name collisions or linked targets', async () => {
    const { inspectFolder, organizeFolder } =
      require('./folder-plan.cjs') as typeof import('./folder-plan.cjs');
    const root = await mkdtemp(join(tmpdir(), 'fictional-folder-'));
    roots.push(root);
    await writeFile(join(root, 'Plan.md'), '# Example');
    await mkdir(join(root, 'Trips'));
    await writeFile(join(root, 'Trips', 'Plan.md'), '# Vacation');
    const { paths } = await inspectFolder(root);
    const directories = ['docs', 'meetings', 'people'];
    const moves = paths.map((path) => ({ directory: 'meetings', path }));
    await expect(organizeFolder(root, paths, { directories, moves })).rejects.toThrow(
      'already exists',
    );
    expect(await readdir(root)).toEqual(['Plan.md', 'Trips']);
    await symlink(await createWorkspace(), join(root, 'reports'), 'junction');
    await expect(
      organizeFolder(root, paths, { directories: ['docs', 'reports'], moves: [] }),
    ).rejects.toThrow();
    expect(await readdir(root)).not.toContain('docs');
    await organizeFolder(root, paths, { directories, moves: moves.slice(0, 1) });
    expect(await readdir(root)).toEqual(['Trips', 'docs', 'meetings', 'people', 'reports']);
    expect(await readFile(join(root, 'meetings', 'Plan.md'), 'utf8')).toBe('# Example');
    expect(await readFile(join(root, 'Trips', 'Plan.md'), 'utf8')).toBe('# Vacation');
    await expect(
      organizeFolder(root, paths, { directories, moves: moves.slice(1) }),
    ).rejects.toThrow('already exists');
    expect(await readFile(join(root, 'Trips', 'Plan.md'), 'utf8')).toBe('# Vacation');
  });

  test('a synchronous close flush cannot overtake another window autosave', async () => {
    const root = await createWorkspace();
    const original = readDocumentSync(root, 'docs/todo.md');
    const pending = writeDocument({
      baseHash: original.hash,
      content: '# First window\n',
      path: original.path,
      root,
    });
    expect(() =>
      writeDocumentSync({
        baseHash: original.hash,
        content: '# Closing window\n',
        path: original.path,
        root,
      }),
    ).toThrow('Another save is in progress');
    await pending;
    expect(readDocumentSync(root, original.path).content).toBe('# First window\n');
    expect(() =>
      writeDocumentSync({
        baseHash: original.hash,
        content: '# Closing window\n',
        path: original.path,
        root,
      }),
    ).toThrow(DocumentConflictError);
  });

  test('lists visible Markdown and saves synchronously', async () => {
    const root = await createWorkspace();
    await expect(listDocuments(root)).resolves.toMatchObject([
      { path: 'docs/todo.md' },
      { path: 'interviews/01-candidate.md' },
      { path: 'people/01-person.md' },
    ]);

    const current = readDocumentSync(root, 'docs/todo.md');
    const saved = writeDocumentSync({
      baseHash: current.hash,
      content: '# ToDo\n\n- [ ] Test the desktop app.\n',
      path: current.path,
      root,
    });
    expect(saved.content).toContain('desktop app');

    expect(() =>
      writeDocumentSync({
        baseHash: current.hash,
        content: '# Stale\n',
        path: current.path,
        root,
      }),
    ).toThrow(DocumentConflictError);
  });

  test('formats Markdown through the packaged oxfmt API', async () => {
    const root = await createWorkspace();
    await expect(
      formatDocumentContent({
        content: '# ToDo\n\n-   First item\n\nText   with spaces',
        path: 'docs/todo.md',
        root,
      }),
    ).resolves.toBe('# ToDo\n\n- First item\n\nText with spaces\n');
  });

  test('keeps compact Markdown bullets on save without changing literal examples', async () => {
    const root = await createWorkspace();
    const list = '* One\n* Two\n  * Nested\n* Three\n';
    const code = '\n```text\n*   Literal\n- Literal\n```\n';
    const content = list + code + '\n+ Another   list\n+ Last\n';
    await expect(formatDocumentContent({ content, path: 'docs/todo.md', root })).resolves.toBe(
      list + code + '\n+ Another list\n+ Last\n',
    );
  });

  test('serializes concurrent packaged-app writes so only one stale base can commit', async () => {
    const root = await createWorkspace();
    const original = await readDocument(root, 'docs/todo.md');

    const results = await Promise.allSettled([
      writeDocument({
        baseHash: original.hash,
        content: '# First packaged-app edit\n',
        path: original.path,
        root,
      }),
      writeDocument({
        baseHash: original.hash,
        content: '# Second packaged-app edit\n',
        path: original.path,
        root,
      }),
    ]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1);
  });

  test('restores a deleted packaged-app document without overwriting', async () => {
    const root = await createWorkspace();
    const path = 'docs/todo.md';
    await rm(join(root, path));

    await expect(restoreDocument({ content: '# Recovered\n', path, root })).resolves.toMatchObject({
      content: '# Recovered\n',
      path,
    });
    await expect(restoreDocument({ content: '# Overwrite\n', path, root })).rejects.toMatchObject({
      code: 'EEXIST',
    });
  });

  test('ignores counters in workspace instructions when creating a note', async () => {
    const root = await createWorkspace();
    await expect(
      createWorkspaceDocument({ kind: 'person', root, title: 'Jane Doe' }),
    ).resolves.toMatchObject({
      content: '# Jane Doe\n',
      path: 'people/jane-doe.md',
    });
  });

  test('completes an interview through the packaged service', async () => {
    const root = await createWorkspace();
    await expect(deleteInterview({ path: 'interviews/01-candidate.md', root })).resolves.toEqual({
      path: 'interviews/01-candidate.md',
    });
  });

  test('deletes any unreferenced visible document through the packaged service', async () => {
    const root = await createWorkspace();
    await expect(deleteDocument({ path: 'docs/todo.md', root })).resolves.toEqual({
      path: 'docs/todo.md',
    });
    await expect(readDocument(root, 'docs/todo.md')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(deleteDocument({ path: 'reports/_template.md', root })).rejects.toThrow(
      'Invalid document path',
    );
  });
});

test('resolves formatting from the nearest project without executing its config', async () => {
  const root = await createWorkspace();
  const path = 'docs/todo.md';
  const content = 'Alpha line\nBeta line\n\n```js\nconst text="example"\n```';
  const run = () => formatDocumentContent({ root, path, content });
  expect(await run()).toContain("const text = 'example';");
  await writeFile(
    join(root, 'vite.config.ts'),
    `throw Error("This must never execute");
 export default defineConfig({fmt:{singleQuote:false,proseWrap:'never'},plugins:[somePlugin()]});`,
  );
  expect(await run()).toContain('Alpha line Beta line');
  expect(await run()).toContain('const text = "example";');
  await writeFile(
    join(root, 'docs', '.oxfmtrc.jsonc'),
    `{// local formatting
 "singleQuote":true, "overrides":[{"files":["*.md"],"options":{"semi":false}}],}`,
  );
  expect(await run()).toContain("const text = 'example'\n");
  expect(await run()).toContain('Alpha line\nBeta line');
  await writeFile(
    join(root, 'docs', '.oxfmtrc.json'),
    JSON.stringify({ ignorePatterns: ['*.md'] }),
  );
  expect(await run()).toBe(content);
});
