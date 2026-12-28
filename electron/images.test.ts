import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { rebaseImageLinks } from './imageLinks.mjs';

const require = createRequire(import.meta.url);
const { imageRequest, saveImage, readImage } = require('./images.cjs');
const { readDocument, manageFile } = require('./document-service.cjs');
const data =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5sAAAAASUVORK5CYII=';
const image = { data, name: 'A trip.png' };
const note = 'docs/Trip.md';

async function setup(cleanup: (fn: () => Promise<void>) => void) {
  const root = await mkdtemp(join(tmpdir(), 'idee-images-'));
  cleanup(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(root, 'docs'));
  return root;
}

test('image storage is local, collision safe, and idempotent when capture retries', async ({
  onTestFinished,
}) => {
  const root = await setup(onTestFinished);
  await expect(saveImage(root, note, { data: 'YWJj', name: 'fake.png' })).rejects.toThrow();
  expect(await readdir(join(root, 'docs'))).toEqual([]);
  const save = () => saveImage(root, note, image, 'request');
  const [first, second] = await Promise.all([save(), save()]);
  expect(first).toMatch(/^assets\/A-trip-[0-9a-f]{16}\.png$/);
  expect(second).toBe(first);
  expect(await saveImage(root, note, image)).not.toBe(first);
  expect(await readImage(root, note, first)).toBe('data:image/png;base64,' + data);
  await writeFile(join(root, 'docs', first), 'changed');
  await expect(save()).rejects.toThrow();
  expect(await readFile(join(root, 'docs', first), 'utf8')).toBe('changed');
});

test('read and save reject escapes, links and grants for other documents', async ({
  onTestFinished,
}) => {
  const root = await setup(onTestFinished);
  await symlink(root, join(root, 'docs/assets'), 'junction');
  await expect(saveImage(root, note, image)).rejects.toThrow();
  await writeFile(join(root, 'test.png'), Buffer.from(data, 'base64'));
  for (const href of [
    'assets/test.png',
    '../%2e%2e/test.png',
    'https://example.invalid/test.png',
    '//host/test.png',
    'file:///test.png',
    '../test.png%00',
  ]) {
    await expect(readImage(root, note, href)).rejects.toThrow();
  }
  const session = { workspaceRoot: root, fileName: note };
  await expect(
    imageRequest(session, { ...image, path: note, workspace: join(root, 'docs') }),
  ).rejects.toThrow('original workspace');
  await expect(
    imageRequest(session, { ...image, path: 'Other.md', workspace: root }),
  ).rejects.toThrow();
  await expect(
    imageRequest(session, { href: '../test.png', path: note, workspace: root }),
  ).rejects.toThrow();
  expect(
    await imageRequest(
      { workspaceRoot: root, attachments: [{ id: 'abc', root }] },
      { href: '../test.png', path: ':abc/' + note, workspace: root },
    ),
  ).toBe('data:image/png;base64,' + data);
});

test('moving a note and reversing the move preserve image links without touching shared assets', async ({
  onTestFinished,
}) => {
  const root = await setup(onTestFinished);
  const href = await saveImage(root, note, image);
  const content = '![Train](' + href + ' "Trip")\r\n\r\n`![Train](' + href + ')`\r\n';
  await writeFile(join(root, note), content);
  const baseHash = (await readDocument(root, note)).hash;
  const { document: moved } = await manageFile(root, {
    type: 'move',
    path: note,
    folder: '',
    baseHash,
  });
  expect(moved.content).toBe(content.replace(href, 'docs/' + href));
  expect(moved.hash).not.toBe(baseHash);
  expect(await readImage(root, moved.path, 'docs/' + href)).toBe('data:image/png;base64,' + data);
  const { document: restored } = await manageFile(root, {
    type: 'move',
    path: moved.path,
    folder: 'docs',
    baseHash: moved.hash,
  });
  expect(restored.content).toBe(content);
  expect(restored.hash).toBe(baseHash);
});

test('only local Markdown image nodes are rebased', () => {
  const content =
    '![Picture](<assets/Map 1.png>) ![B](../B.jpg) ![C](https://example.invalid/C.gif)\n\n```\n![B](../B.jpg)\n```';
  expect(rebaseImageLinks(content, 'Somewhere else/a.md', 'docs/trip/a.md')).toBe(
    content
      .replace('assets/Map 1.png', '../../Somewhere%20else/assets/Map%201.png')
      .replace('../B.jpg', '../../B.jpg'),
  );
});

test('a move that would replace invalid UTF-8 refuses to publish or delete either file', async ({
  onTestFinished,
}) => {
  const root = await setup(onTestFinished);
  const original = Buffer.concat([
    Buffer.from('![Map](assets/map.png)\r\n'),
    Buffer.from([0xc3, 0x28]),
  ]);
  await writeFile(join(root, note), original);
  const { hash } = await readDocument(root, note);
  await expect(
    manageFile(root, { type: 'move', path: note, folder: '', baseHash: hash }),
  ).rejects.toThrow('UTF-8');
  expect(await readFile(join(root, note))).toEqual(original);
  await expect(readFile(join(root, 'Trip.md'))).rejects.toMatchObject({ code: 'ENOENT' });
});
