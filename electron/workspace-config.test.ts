import {
  realpathSync,
  symlinkSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';

const require = createRequire(import.meta.url);
const { getWorkspaceConfigPath, readWorkspacePaths, readWorkspacePath, writeWorkspacePath } =
  require('./workspace-config.cjs') as {
    getWorkspaceConfigPath: (home: string) => string;
    readWorkspacePaths: (home: string) => Array<string>;
    readWorkspacePath: (home: string) => string | null;
    writeWorkspacePath: (path: string, home: string) => void;
  };
const { createWorkspaceDocument } = require('./document-service.cjs') as {
  createWorkspaceDocument: (request: {
    kind: 'interview' | 'person' | 'report' | 'meeting';
    person?: string;
    when?: string;
    root: string;
    title: string;
  }) => Promise<{ content: string; path: string }>;
};

const temporaryDirectories: string[] = [];
const temporaryDirectory = () => {
  const path = mkdtempSync(join(tmpdir(), 'notes-workspace-test-'));
  temporaryDirectories.push(path);
  return path;
};

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { force: true, recursive: true })),
  );
});

describe('workspace config', () => {
  test('treats missing, malformed, and invalid config as unconfigured', () => {
    const home = temporaryDirectory();
    expect(readWorkspacePath(home)).toBeNull();

    mkdirSync(join(home, '.config', 'nkzw-notes'), { recursive: true });
    writeFileSync(getWorkspaceConfigPath(home), '{nope');
    expect(readWorkspacePath(home)).toBeNull();

    writeFileSync(getWorkspaceConfigPath(home), JSON.stringify({ workspacePath: 'relative/path' }));
    expect(readWorkspacePath(home)).toBeNull();
  });

  test('remembers multiple folders with the current folder first and no duplicates', () => {
    const home = temporaryDirectory(),
      a = temporaryDirectory(),
      b = temporaryDirectory();
    writeWorkspacePath(a, home);
    writeWorkspacePath(b, home);
    writeWorkspacePath(a, home);
    expect(readWorkspacePaths(home)).toEqual([realpathSync(a), realpathSync(b)]);
  });
  test('creates a scheduled note with portable Markdown fields', async () => {
    const root = temporaryDirectory();
    const result = await createWorkspaceDocument({
      kind: 'meeting',
      person: 'Fictional studio',
      when: '2027-03-10T14:30',
      root,
      title: 'Design review',
    });
    expect(result.path).toBe('meetings/design-review.md');
    expect(result.content).toContain('**When:** 2027-03-10 14:30');
    expect(result.content).toContain('**With:** Fictional studio');
  });
  test('folder aliases reuse a single workspace', () => {
    const home = temporaryDirectory();
    const folder = temporaryDirectory();
    const alias = join(home, 'alias');
    symlinkSync(folder, alias, 'junction');
    writeWorkspacePath(folder, home);
    writeWorkspacePath(alias, home);
    expect(readWorkspacePaths(home)).toHaveLength(1);
  });
  test('persists an absolute workspace path', () => {
    const home = temporaryDirectory();
    const workspace = join(temporaryDirectory(), 'my-notes');
    writeWorkspacePath(workspace, home);

    expect(readWorkspacePath(home)).toBe(workspace);
    expect(JSON.parse(readFileSync(getWorkspaceConfigPath(home), 'utf8'))).toEqual({
      workspacePath: workspace,
    });
  });

  test('supports every template-backed creation flow in a fresh workspace', async () => {
    const workspace = temporaryDirectory();

    await expect(
      createWorkspaceDocument({ kind: 'person', root: workspace, title: 'Avery Example' }),
    ).resolves.toMatchObject({ path: 'people/avery-example.md' });
    await expect(
      createWorkspaceDocument({ kind: 'report', root: workspace, title: 'Blake Example' }),
    ).resolves.toMatchObject({
      content: expect.stringContaining('## Development plan'),
      path: 'reports/blake-example.md',
    });
    await expect(
      createWorkspaceDocument({ kind: 'interview', root: workspace, title: 'Casey Example' }),
    ).resolves.toMatchObject({
      content: expect.stringContaining('## Behavioral questions'),
      path: 'interviews/casey-example.md',
    });
  });
});
