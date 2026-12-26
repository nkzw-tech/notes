// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { CloudNotice, type CloudState, OfflineNotes, useCloud } from './Cloud.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function Example({
  path = 'Plan.md',
  placeholder = false,
}: {
  path?: string;
  placeholder?: boolean;
}) {
  const cloud = useCloud(path, placeholder);
  return (
    <>
      <CloudNotice {...cloud} filename={placeholder ? path : undefined} />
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

test('a download stays busy through acknowledgement and refresh until the file arrives', async () => {
  const missing = { cloud: true, missing: true };
  request.mockResolvedValue(missing);
  await act(async () => root.render(<Example placeholder />));
  const button = document.querySelector('button')!;
  const start = Promise.withResolvers<CloudState>();
  request.mockReturnValueOnce(start.promise);
  await act(async () => button.click());
  expect(button.disabled).toBe(true);
  await act(async () => start.resolve(missing));
  await tick();
  expect(document.querySelector('button')).toBe(button);
  expect(button.textContent).toBe('Download');
  expect(button.getAttribute('aria-busy')).toBe('true');
  const calls = request.mock.calls.length;
  await act(async () => button.click());
  expect(request).toHaveBeenCalledTimes(calls);
  request.mockResolvedValue({ cloud: true });
  await tick();
  expect(button.disabled).toBe(true);
  await act(async () => root.render(<Example />));
  expect(document.querySelector('button')).toBeNull();
  expect(document.querySelector('input')?.readOnly).toBe(false);
});

test('a failed or stalled download can be retried without affecting another note', async () => {
  request.mockResolvedValue({ cloud: true, missing: true });
  await act(async () => root.render(<Example placeholder />));
  const button = document.querySelector('button')!;
  request.mockResolvedValueOnce({ error: 'Network unavailable' });
  await act(async () => button.click());
  await tick();
  expect(alert()?.textContent).toContain('Network unavailable');
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(button.disabled).toBe(true);
  expect(alert()).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(32_000));
  expect(button.disabled).toBe(false);
  expect(alert()?.textContent).toContain('longer than usual');
  await act(async () => button.click());
  await act(async () => root.render(<Example path="Other.md" placeholder />));
  expect(document.querySelector('button')?.disabled).toBe(false);
  expect(alert()).toBeNull();
});

test('offline counts only files that arrive and retries the remaining notes', async () => {
  const a = { hash: 'cloud-only', path: 'Garden.md' };
  const b = { hash: 'cloud-only', path: 'Meadow.md' };
  const local = { ...a, hash: 'ready' };
  request.mockResolvedValue({ cloud: true, missing: true });
  await act(async () => root.render(<OfflineNotes documents={[a, b]} />));
  const button = document.querySelector('button')!;
  await act(async () => button.click());
  expect(button.disabled).toBe(true);
  expect(document.body.textContent).toContain('0 of 2');
  await act(async () => root.render(<OfflineNotes documents={[local, b]} />));
  expect(document.body.textContent).toContain('1 of 2');
  await act(async () => vi.advanceTimersByTimeAsync(31_000));
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenLastCalledWith(b.path, 'download');
  await act(async () => root.render(<OfflineNotes documents={[local, { ...b, hash: 'ok' }]} />));
  expect(document.body.textContent).toContain('available offline');
});

test('a downloaded note retains view-only access when the next lookup fails', async () => {
  request
    .mockResolvedValueOnce({ cloud: true, missing: true, readOnly: true })
    .mockRejectedValueOnce(new Error('Offline'));
  await act(async () => root.render(<Example placeholder />));
  await act(async () => root.render(<Example />));
  expect(document.querySelector('input')?.readOnly).toBe(true);
  expect(document.querySelector('.cloudDownload')).toBeNull();
});
