// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vite-plus/test';
import { ShortcutRecorder } from './ShortcutRecorder.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const key = async (type: string, options: KeyboardEventInit) => {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...options });
  await act(async () => {
    document.activeElement!.dispatchEvent(event);
  });
  return event;
};

test('records Option dead keys, confirms changes, and cancels without closing settings', async ({
  onTestFinished,
}) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });
  const commit = vi.fn();
  await act(async () =>
    root.render(<ShortcutRecorder label="Shortcut" onCommit={commit} value="Alt+J" />),
  );
  const click = async (selector: string) =>
    act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
  await click('.shortcut-binding');
  await key('keydown', { altKey: true, key: 'Alt' });
  expect(container.querySelector('.shortcut-preview')?.textContent).toBe('⌥');
  await key('keydown', { altKey: true, code: 'KeyN', key: 'Dead' });
  await key('keyup', { key: 'Alt' });
  expect(container.querySelector('.shortcut-preview')?.textContent).toBe('⌥N');
  expect(commit).not.toHaveBeenCalled();
  await click('.shortcut-apply');
  expect(commit).toHaveBeenCalledWith('Alt+N');
  expect(document.activeElement).toBe(container.querySelector('.shortcut-binding'));
  await click('.shortcut-type');
  expect((await key('keydown', { key: 'Escape' })).defaultPrevented).toBe(true);
  expect(commit).toHaveBeenCalledOnce();
  await click('.shortcut-binding');
  await click('[aria-label="Clear shortcut"]');
  expect(commit).toHaveBeenCalledOnce();
  await click('.shortcut-apply');
  expect(commit).toHaveBeenLastCalledWith('');
  await click('.shortcut-binding');
  for (let i = 0; i < 2; i++) {
    await key('keydown', { key: 'Shift', shiftKey: true });
    await key('keyup', { key: 'Shift' });
  }
  await click('.shortcut-apply');
  expect(commit).toHaveBeenLastCalledWith('Shift+Shift');
});
