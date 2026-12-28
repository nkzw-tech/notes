// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import type { CaptureAPI } from './captureDraft.ts';
import { startCapture } from './mountCapture.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
vi.mock('./imageStore.ts', () => ({ imageStore: vi.fn(async () => undefined) }));
const key = 'idee.capture./garden';
let session: Parameters<CaptureAPI['onSession']>[0];
const prepare = (fonts = Promise.resolve()) => {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: fonts } });
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal('matchMedia', () => ({
    addEventListener() {},
    matches: false,
    removeEventListener() {},
  }));
  Object.assign(Range.prototype, {
    getBoundingClientRect: () => new DOMRect(),
    getClientRects: () => [],
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const api = {
    close: vi.fn(),
    destination: vi.fn<CaptureAPI['destination']>().mockResolvedValue({}),
    list: async () => [{ ending: 'A walk in the rain', hash: 'original', path: 'Paths/Bridge.md' }],
    mode: vi.fn<CaptureAPI['mode']>().mockResolvedValue('Document'),
    onDismiss: vi.fn(() => () => {}),
    onSession: (listen: typeof session) => {
      session = listen;
    },
    open: vi.fn(),
    ready: vi.fn(),
    resize: vi.fn(),
    save: vi.fn<CaptureAPI['save']>().mockResolvedValue('Paths/Bridge.md'),
  };
  startCapture(api);
  return api;
};
const mount = async (fonts = Promise.resolve()) => {
  const api = prepare(fonts);
  await act(() => session({ name: 'Garden', root: '/garden' }));
  return api;
};
afterEach(async () => {
  await act(() => session(null));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});
const click = async (selector: string) =>
  act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
const submit = async () =>
  act(async () => {
    document
      .querySelector('.captureWrite')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true, key: 'Enter' }));
  });

test('a stale destination preserves the text and retries once with the same request ID', async () => {
  localStorage.setItem(key, JSON.stringify({ id: 'request', source: '', text: 'A green bridge' }));
  const api = await mount();
  await click('.captureDestination');
  expect(document.querySelector('.captureEndingText')?.textContent).toBe('A walk in the rain');
  await click('.captureOptions button');
  api.save.mockRejectedValueOnce(Error('Note changed.'));
  await submit();
  expect(api.close).not.toHaveBeenCalled();
  const saved = JSON.parse(localStorage.getItem(key)!);
  expect(saved).toMatchObject({
    baseHash: 'original',
    path: 'Paths/Bridge.md',
    text: 'A green bridge',
  });
  const operation = Promise.withResolvers<string>();
  api.save.mockReturnValueOnce(operation.promise);
  await submit();
  await submit();
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.save.mock.calls[1][0].id).toBe(saved.id);
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  await act(async () => operation.resolve(saved.path));
  expect(api.close).toHaveBeenCalledOnce();
  expect(localStorage.getItem(key)).toBeNull();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
});

test('a missing image can be detached from a recovered draft even when storage is full', async () => {
  localStorage.setItem(
    key,
    JSON.stringify({ attachment: 'missing', id: 'request', source: '', text: 'Keep this passage' }),
  );
  const api = await mount();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('No space');
  });
  await click('[aria-label="Remove image"]');
  await click('[aria-label="Close"]');
  expect(api.close).not.toHaveBeenCalled();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  await submit();
  expect(api.save.mock.calls[0][0]).toMatchObject({ image: undefined, text: 'Keep this passage' });
  expect(api.close).toHaveBeenCalledOnce();
});

test('a recovered default draft keeps its text and drops the deleted path and hash', async () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      baseHash: 'old',
      id: 'draft',
      path: 'todo.md',
      source: '',
      text: 'Get seeds',
      useDefault: true,
    }),
  );
  const api = await mount();
  expect(api.destination).toHaveBeenCalledWith('todo.md');
  expect(document.querySelector('.captureDestination')?.textContent).toContain('New note');
  await submit();
  expect(api.save.mock.calls[0][0]).toMatchObject({
    baseHash: undefined,
    path: undefined,
    text: 'Get seeds',
  });
});

test('Escape closes the composer with its draft intact before the editor consumes the key', async () => {
  const draft = JSON.stringify({ id: 'draft', source: '', text: 'Walk the garden' });
  localStorage.setItem(key, draft);
  const api = await mount();
  const editor = document.querySelector('.captureWrite [contenteditable]')!;
  editor.addEventListener('keydown', (event) => event.preventDefault());
  await act(async () => {
    editor.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }),
    );
  });
  expect(api.close).toHaveBeenCalledOnce();
  expect(localStorage.getItem(key)).toBe(draft);
});

test('the title chooses a destination and a legacy draft link remains editable', async () => {
  localStorage.setItem(
    key,
    JSON.stringify({ id: 'link', source: 'https://example.org/path', text: 'A garden' }),
  );
  const api = await mount();
  expect(document.querySelector('.captureWrite')?.textContent).toContain(
    'https://example.org/path',
  );
  expect(document.querySelector('.captureSource, .captureFooter kbd, .captureHead img')).toBeNull();
  await click('.captureDestination');
  expect(document.querySelector('.captureHead')?.textContent).toBe('Save to');
  await click('.captureOptions button');
  expect(document.querySelector('.captureDestination')?.textContent).toBe('Bridge.md');
  expect(document.querySelector('.captureFooter')?.textContent).toBe('Add');
  expect(api.mode).toHaveBeenLastCalledWith('Paths/Bridge.md');
  await submit();
  expect(api.save.mock.calls[0][0].text).toContain('https://example.org/path');
});

test.each([undefined, 'Paths/Bridge.md'])(
  'empty capture opens %s without writing',
  async (path) => {
    const api = await mount();
    if (path) {
      await click('.captureDestination');
      await click('.captureOptions button');
    }
    await submit();
    expect(api.open).not.toHaveBeenCalled();
    const selector = '[aria-label="Open in Idee"]';
    expect(document.querySelector(selector)?.textContent).toBe('');
    await click(selector);
    expect(api.open).toHaveBeenCalledWith(path);
    expect(api.save).not.toHaveBeenCalled();
    expect(api.close).toHaveBeenCalledOnce();
  },
);

test('capture waits for the editor and its fonts before revealing the window once', async () => {
  const fonts = Promise.withResolvers<void>();
  const api = await mount(fonts.promise);
  expect(document.querySelector('.captureWrite [contenteditable="true"]')).toBeTruthy();
  await new Promise(requestAnimationFrame);
  expect(api.ready).not.toHaveBeenCalled();
  fonts.resolve();
  await vi.waitFor(() => expect(api.ready).toHaveBeenCalledOnce());
  await click('.captureDestination');
  await click('.captureOptions button');
  expect(api.ready).toHaveBeenCalledOnce();
});

test('initialization failures reveal the error instead of leaving the window hidden', async () => {
  localStorage.setItem(key, '{');
  const api = await mount();
  await vi.waitFor(() => expect(api.ready).toHaveBeenCalledOnce());
  expect(document.querySelector('[role="alert"]')?.textContent).toBeTruthy();
});

test('a warm window reads drafts only on open and clears its editor between workspaces', async () => {
  const api = prepare();
  expect(api.mode).not.toHaveBeenCalled();
  expect(document.querySelector('#root')?.hasChildNodes()).toBe(false);
  localStorage.setItem(key, JSON.stringify({ id: 'first', text: 'Daffodils' }));
  await act(() => session({ name: 'Garden', root: '/garden' }));
  await vi.waitFor(() => expect(api.ready).toHaveBeenCalledOnce());
  expect(document.querySelector('.captureWrite')?.textContent).toContain('Daffodils');
  await act(() => session(null));
  expect(document.querySelector('#root')?.hasChildNodes()).toBe(false);
  await act(() => session({ name: 'Forest', path: 'Trees.md', root: '/forest' }));
  expect(api.destination).toHaveBeenCalledWith('Trees.md');
  expect(document.querySelector('.captureWrite')?.textContent).not.toContain('Daffodils');
  expect(localStorage.getItem(key)).toContain('Daffodils');
});
