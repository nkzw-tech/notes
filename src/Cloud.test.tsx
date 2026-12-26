// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { CloudNotice, type CloudState, useCloud } from './Cloud.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function Example({ path = 'Plan.md' }: { path?: string }) {
  const cloud = useCloud(path, false);
  return (
    <>
      <CloudNotice {...cloud} />
      <input readOnly={cloud.readOnly} />
    </>
  );
}

let root: Root;
const request = vi.fn<() => Promise<CloudState>>();
const tick = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
const warning = () => document.querySelector('.cloudWarning');
const alert = () => document.querySelector('[role="alert"]');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('meetings', { cloud: request });
  const node = document.createElement('div');
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  request.mockReset();
});

test('ordinary uploads and temporary iCloud account errors stay silent', async () => {
  request
    .mockResolvedValueOnce({ cloud: true, pending: true, uploading: true })
    .mockResolvedValueOnce({ cloud: true, error: 'Couldn’t access your iCloud account.' })
    .mockResolvedValueOnce({ cloud: true, stale: true })
    .mockResolvedValue({ cloud: true });
  await act(async () => root.render(<Example />));
  for (let i = 0; i < 3; i++) {
    await act(async () => root.render(<Example />));
    expect(request).toHaveBeenCalledTimes(i + 1);
    expect(warning()).toBeNull();
    expect(alert()).toBeNull();
    await tick();
  }
  expect(warning()).toBeNull();
});

test('persistent failures expose details without an alert and clear on recovery', async () => {
  request.mockResolvedValue({ cloud: true, error: 'Couldn’t access your iCloud account.' });
  await act(async () => root.render(<Example />));
  expect(warning()).toBeNull();
  await tick();
  expect(warning()?.querySelector('button')?.title).toContain('iCloud account');
  expect(document.querySelector('input')?.readOnly).toBe(false);
  expect(alert()).toBeNull();
  request.mockResolvedValue({ cloud: true });
  await tick();
  expect(warning()).toBeNull();
});

test('a conflict blocks immediately and a failed status check cannot unblock it', async () => {
  request
    .mockResolvedValueOnce({ cloud: true, conflict: true })
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue({ cloud: true });
  await act(async () => root.render(<Example />));
  expect(alert()?.textContent).toContain('Keep all versions');
  await tick();
  expect(document.querySelector('input')?.readOnly).toBe(true);
  await tick();
  expect(document.querySelector('input')?.readOnly).toBe(false);
});

test('a late response cannot affect a different note', async () => {
  const first = Promise.withResolvers<CloudState>();
  request.mockReturnValueOnce(first.promise).mockResolvedValue({ cloud: true });
  await act(async () => root.render(<Example />));
  await act(async () => root.render(<Example path="Travel.md" />));
  await act(async () => first.resolve({ readOnly: true }));
  expect(document.querySelector('input')?.readOnly).toBe(false);
  expect(alert()).toBeNull();
});
