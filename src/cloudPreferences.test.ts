import { expect, test, vi } from 'vite-plus/test';
import { decodeSettings, encodeSettings, reconcileSettings } from './cloudPreferences.tsx';
import type { Preferences } from './Workspace.tsx';

const prefs: Preferences = {
  accent: 'blue',
  browseBy: 'tree',
  covers: {},
  fileDetails: 'compact',
  folderColors: {},
  mode: 'Document',
  name: 'Private',
  pins: ['Idea.md'],
  tools: ['Meetings'],
};
const local = encodeSettings(prefs);
const remote = encodeSettings({ ...prefs, accent: 'teal' });
const third = encodeSettings({ ...prefs, mode: 'Split' });

test('only shares portable display and tool settings', () => {
  expect(JSON.parse(local)).toEqual({
    accent: 'blue',
    browseBy: 'tree',
    fileDetails: 'compact',
    mode: 'Document',
    tools: ['Meetings'],
    version: 1,
  });
  expect(
    decodeSettings(JSON.stringify({ ...JSON.parse(local), name: 'Other', pins: ['Other.md'] })),
  ).toEqual(decodeSettings(local));
  expect(() => decodeSettings('{"version":1}')).toThrow();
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
