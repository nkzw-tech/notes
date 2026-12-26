import { expect, test, vi } from 'vite-plus/test';
import { decodeSettings, encodeSettings, reconcileSettings } from './cloudPreferences.tsx';
import type { Preferences } from './Workspace.tsx';

const prefs: Preferences = {
  accent: 'blue',
  browseBy: 'tree',
  covers: {},
  fileDetails: 'compact',
  folderColors: {},
  name: 'Private',
  organized: true,
  pins: ['Idea.md'],
  tools: ['Meetings'],
};
const local = encodeSettings(prefs);
const remote = encodeSettings({ ...prefs, accent: 'teal' });
const third = encodeSettings({ ...prefs, browseBy: 'recent' });

test('only shares portable display and tool settings', () => {
  expect(JSON.parse(local)).toEqual({
    accent: 'blue',
    browseBy: 'tree',
    fileDetails: 'compact',
    tools: ['Meetings'],
    version: 1,
  });
  expect(
    decodeSettings(JSON.stringify({ ...JSON.parse(local), name: 'Other', pins: ['Other.md'] })),
  ).toEqual(decodeSettings(local));
  expect(() => decodeSettings('{"version":1}')).toThrow();
});

test('legacy cloud settings cannot switch the editor or trigger an unnecessary rewrite', async () => {
  const old = JSON.stringify({ ...JSON.parse(local), mode: 'Split' });
  const read = vi.fn(async () => ({ value: old }));
  expect(decodeSettings(old)).not.toHaveProperty('mode');
  expect(await reconcileSettings(read, local, old)).toEqual({ changes: { cloudBase: old } });
  expect(read).toHaveBeenCalledTimes(1);
  const changed = JSON.stringify({ ...JSON.parse(remote), mode: 'Split' });
  const write = vi
    .fn()
    .mockResolvedValueOnce({ value: old })
    .mockResolvedValueOnce({ value: changed });
  expect(await reconcileSettings(write, remote, old)).toEqual({ changes: { cloudBase: changed } });
  expect(write).toHaveBeenLastCalledWith({ expected: old, value: changed });
  expect(await reconcileSettings(async () => ({ value: remote }), local, old)).toMatchObject({
    changes: { accent: 'teal', cloudBase: remote },
  });
});

test('canceling or failing to read settings never initializes a replacement file', async () => {
  const cancel = vi.fn(async () => ({ canceled: true }));
  expect(await reconcileSettings(cancel, local)).toEqual({});
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ pick: true });
  for (const state of [{ value: 'invalid' }, { error: 'No connection' }, {}]) {
    const read = vi.fn(async () => state);
    await expect(reconcileSettings(read, local, remote)).rejects.toThrow();
    expect(read).toHaveBeenCalledExactlyOnceWith({ pick: false });
  }
});

test('only pushes after comparing the last read version', async () => {
  const write = vi
    .fn()
    .mockResolvedValueOnce({ value: remote })
    .mockResolvedValueOnce({ value: local });
  expect(await reconcileSettings(write, local, remote)).toEqual({ changes: { cloudBase: local } });
  expect(write).toHaveBeenLastCalledWith({ expected: remote, value: local });
  expect(await reconcileSettings(async () => ({ value: remote }), local, local)).toMatchObject({
    changes: { accent: 'teal', cloudBase: remote },
  });
});

test('both devices changing requires review and a stale choice cannot replace a newer file', async () => {
  const read = vi.fn(async () => ({ value: remote }));
  expect(await reconcileSettings(read, local, third)).toEqual({ review: remote });
  expect(await reconcileSettings(read, local, third, 'local', third)).toEqual({ review: remote });
  expect(await reconcileSettings(read, local, third, 'cloud', remote)).toMatchObject({
    changes: { accent: 'teal', cloudBase: remote },
  });
  expect(read).toHaveBeenCalledTimes(3);
  const race = vi
    .fn()
    .mockResolvedValueOnce({ value: remote })
    .mockResolvedValueOnce({ value: third });
  expect(await reconcileSettings(race, local, remote)).toEqual({ review: third });
});
