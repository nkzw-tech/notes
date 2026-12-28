import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, vi } from 'vite-plus/test';

const { openLocalLink } = createRequire(import.meta.url)('./local-links.cjs');

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'idee-link-')));
  const hooks = {
    confirmOutside: vi.fn(async () => false),
    openDefault: vi.fn(async () => ''),
    openFile: vi.fn(),
  };
  const session = { workspaceRoot: root };
  await mkdir(join(root, 'docs'));
  const follow = (href: string) => openLocalLink(session, 'docs/trip.md', href, hooks);
  return {
    cleanup: () => rm(root, { recursive: true, force: true }),
    follow,
    hooks,
    root,
    session,
  };
}

test('a local link opens text in the source folder and delegates non-text files to the OS', async ({
  onTestFinished,
}) => {
  const { cleanup, follow, hooks, root, session } = await setup();
  onTestFinished(cleanup);
  const plan = join(root, 'Plan A.md');
  await writeFile(plan, '# Plan');
  await writeFile(join(root, 'docs', 'map.pdf'), '%PDF');
  await writeFile(join(root, 'photo.unknown'), Buffer.from([0, 1, 2, 3]));
  await writeFile(join(root, 'route.ts'), 'const route = 1;');
  await writeFile(join(root, 'summary'), Buffer.from('\ufeffSummary', 'utf16le'));
  expect(await follow('../Plan%20A.md#route')).toBe('Plan A.md');
  expect(await follow(pathToFileURL(plan).href)).toBe('Plan A.md');
  expect(await follow('../route.ts?raw=1')).toBe('route.ts');
  expect(await follow('../summary')).toBe('summary');
  const attached = { workspaceRoot: join(root, 'docs'), attachments: [{ id: 'maps', root }] };
  expect(await openLocalLink(attached, ':maps/docs/trip.md', '../route.ts', hooks)).toBe(
    ':maps/route.ts',
  );
  expect(
    await openLocalLink({ ...session, fileName: 'Start.md' }, 'Start.md', './route.ts', hooks),
  ).toBeNull();
  expect(hooks.openFile).toHaveBeenCalledExactlyOnceWith(join(root, 'route.ts'));
  expect(await follow('map.pdf')).toBeNull();
  expect(await follow('../photo.unknown')).toBeNull();
  expect(hooks.openDefault.mock.calls).toEqual([
    [join(root, 'docs', 'map.pdf')],
    [join(root, 'photo.unknown')],
  ]);
  expect(hooks.confirmOutside).not.toHaveBeenCalled();
});

test('outside files require confirmation and only open in a separate window', async ({
  onTestFinished,
}) => {
  const { cleanup, hooks, root } = await setup();
  onTestFinished(cleanup);
  await writeFile(join(root, 'plan.md'), '# Plan');
  const session = { workspaceRoot: join(root, 'docs') };
  await openLocalLink(session, 'trip.md', '../plan.md', hooks);
  expect(hooks.openFile).not.toHaveBeenCalled();
  hooks.confirmOutside.mockResolvedValueOnce(true);
  expect(await openLocalLink(session, 'trip.md', '../plan.md', hooks)).toBeNull();
  expect(hooks.openFile).toHaveBeenCalledExactlyOnceWith(join(root, 'plan.md'));
});

test('links never launch programs, access remote shares or follow symlinks to files', async ({
  onTestFinished,
}) => {
  const { cleanup, follow, hooks, root } = await setup();
  onTestFinished(cleanup);
  await writeFile(join(root, 'program.exe'), Buffer.from([0, 1]));
  const links = [
    '../program.exe',
    'file://other/share',
    '//other/share',
    'javascript:alert(1)',
    '../missing.txt',
    '../%00',
    '../%xy',
  ];
  if (process.platform !== 'win32') {
    await symlink(join(root, 'program.exe'), join(root, 'alias'));
    links.push('../alias');
  }
  for (const link of links) await expect(follow(link), link).rejects.toThrow();
  expect(hooks.openDefault).not.toHaveBeenCalled();
  expect(hooks.openFile).not.toHaveBeenCalled();
});
