// @vitest-environment jsdom

import { act, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { WorkspaceSnapshot } from './documentApi.ts';
import type { EditableMarkdownHandle } from './EditableMarkdown.tsx';

const { flush, formatAndSave } = vi.hoisted(() => ({
  flush: vi.fn<() => Promise<boolean>>(),
  formatAndSave: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
}));
vi.mock('./EditableMarkdown.tsx', () => ({
  default: function FakeEditor({
    header,
    ref,
  }: {
    header?: React.ReactNode;
    ref: React.Ref<EditableMarkdownHandle>;
  }) {
    useImperativeHandle(ref, () => ({
      append: async () => true,
      applyExternalChange: vi.fn(),
      flush,
      formatAndSave,
      getMarkdown: () => '',
      hasUnsavedChanges: () => false,
      restoreDeletedDocument: vi.fn().mockResolvedValue(true),
    }));
    return (
      <>
        {header}
        <textarea aria-label="Editor" />
      </>
    );
  },
}));
vi.mock('./documentApi.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./documentApi.ts')>()),
  subscribeToDocumentChanges: vi.fn(),
  subscribeToWorkspaceMetadataChanges: vi.fn(),
}));

import App from './App.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
const workspace: WorkspaceSnapshot = {
  documents: [{ content: '# Fictional ToDo\n', hash: 'todo', mtimeMs: 1, path: 'docs/todo.md' }],
  metadataError: null,
  peoplePaths: [],
  workspacePath: '/fictional/workspace',
};
let root: Root;
let width: number;
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '#/docs/todo.md');
  width = 390;
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: width <= 780,
      media: query,
    })),
  );
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const render = async (collapsed = false) => {
  localStorage.setItem('notes.sidebar.collapsed', String(collapsed));
  await act(async () => root.render(<App initialWorkspace={workspace} />));
};
const press = async (key: string, modifiers: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    ...modifiers,
  });
  await act(async () => (document.activeElement ?? window).dispatchEvent(event));
  return event;
};
const toggle = (modifier = 'metaKey') => press('B', { [modifier]: true, shiftKey: true });
const isOpen = () => document.querySelector('.sidebar')!.classList.contains('mobile-open');
const isCollapsed = () =>
  document.querySelector('.app-shell')!.classList.contains('sidebar-collapsed');
const menu = () => document.querySelector<HTMLButtonElement>('.mobile-menu')!;

test.each([
  ['metaKey', false],
  ['metaKey', true],
  ['ctrlKey', false],
  ['ctrlKey', true],
] as const)(
  '%s+Shift+B toggles the narrow sidebar with desktop collapsed=%s',
  async (modifier, collapsed) => {
    await render(collapsed);
    const editor = document.querySelector('textarea')!;
    editor.focus();
    expect((await toggle(modifier)).defaultPrevented).toBe(true);
    expect(isOpen()).toBe(true);
    expect(menu().getAttribute('aria-expanded')).toBe('true');
    expect(isCollapsed()).toBe(collapsed);
    expect(localStorage.getItem('notes.sidebar.collapsed')).toBe(String(collapsed));
    await toggle(modifier);
    expect(isOpen()).toBe(false);
    expect(menu().getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('textarea')).toBe(editor);
    expect(flush).not.toHaveBeenCalled();
  },
);

test('uses the current window width after crossing the sidebar breakpoint', async () => {
  width = 781;
  await render();
  await toggle();
  expect(isCollapsed()).toBe(true);
  expect(isOpen()).toBe(false);
  width = 780;
  await toggle();
  expect(isOpen()).toBe(true);
  expect(isCollapsed()).toBe(true);
  await toggle();
  expect(isOpen()).toBe(false);
  width = 781;
  await toggle();
  expect(isCollapsed()).toBe(false);
  expect(localStorage.getItem('notes.sidebar.collapsed')).toBe('false');
});

test('opens on primary pointer press without waiting for release, with a keyboard click fallback', async () => {
  await render();
  await act(async () => {
    menu().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 2 }));
  });
  expect(isOpen()).toBe(false);
  await act(async () => {
    menu().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
  });
  expect(isOpen()).toBe(true);
  await act(async () => menu().click());
  expect(isOpen()).toBe(true);
  await press('Escape');
  expect(isOpen()).toBe(false);
  await act(async () => menu().click());
  expect(isOpen()).toBe(true);
  await toggle();
  expect(isOpen()).toBe(false);
});

test('ignores unrelated shortcut modifiers', async () => {
  await render();
  for (const modifiers of [{ metaKey: true }, { altKey: true, metaKey: true, shiftKey: true }]) {
    expect((await press('B', modifiers)).defaultPrevented).toBe(false);
    expect(isOpen()).toBe(false);
    expect(isCollapsed()).toBe(false);
  }
});

test('explicit save honors the device preference and updates from other windows', async () => {
  await render();
  expect((await press('s', { metaKey: true })).defaultPrevented).toBe(true);
  expect(formatAndSave).toHaveBeenCalledOnce();
  expect(flush).not.toHaveBeenCalled();
  localStorage.setItem('notes.formatOnSave', 'false');
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'notes.formatOnSave', newValue: 'false' }),
    );
  });
  expect((await press('s', { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(flush).toHaveBeenCalledOnce();
  expect(formatAndSave).toHaveBeenCalledOnce();
});

test('shows real folders and only adds a title for an opening H1', async () => {
  localStorage.setItem('notes.settings:/fictional/workspace', JSON.stringify({ organized: false }));
  const documents = [
    ...workspace.documents,
    {
      content: 'Packing list\n\n# Not the title',
      hash: 'pack',
      mtimeMs: 10,
      path: 'reports/Trip/pack.md',
    },
    { content: '# Ferry times\n', hash: 'sail', mtimeMs: 20, path: 'Trips/route.markdown' },
  ];
  await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
  const tree = document.querySelector('[role=tree]')!;
  const rows = [...tree.querySelectorAll<HTMLButtonElement>('[role=treeitem]')];
  const packing = rows.find((row) => row.textContent === 'pack.md')!;
  expect(packing.getAttribute('aria-level')).toBe('3');
  expect(packing.querySelector('small')).toBeNull();
  const ferry = rows.find((row) => row.textContent?.includes('route.markdown'))!;
  expect(ferry.querySelector('small')?.textContent).toBe('Ferry times');
  const trips = rows.find((row) => row.textContent === 'Trips')!;
  const todo = rows.find((row) => row.textContent?.includes('todo.md'))!;
  const selected = () => [...tree.querySelectorAll('[aria-selected=true]')];
  await act(async () => trips.click());
  expect(tree.textContent).not.toContain('Ferry times');
  expect(tree.querySelector('[aria-expanded][aria-selected]')).toBeNull();
  expect(selected()).toEqual([todo]);
  await act(async () => trips.click());
  expect(tree.textContent).toContain('Ferry times');
  await act(async () => todo.focus());
  await press('ArrowLeft');
  expect(document.activeElement?.textContent).toBe('docs');
  expect(selected()).toEqual([todo]);
  await press('ArrowLeft');
  expect(selected()).toHaveLength(0);
  await press('ArrowRight');
  expect(selected().map((row) => row.textContent)).toEqual([todo.textContent]);
  expect(flush).not.toHaveBeenCalled();
  expect(window.location.hash).toBe('#/docs/todo.md');
});

test('recent and compact are independent and keep pins above recently edited files', async () => {
  const path = 'notes.settings:/fictional/workspace';
  const documents = [
    ...workspace.documents,
    { content: '# Ferry times', hash: 'sail', mtimeMs: 10, path: 'Trips/route.md' },
    { content: '# Island map', hash: 'map', mtimeMs: 20, path: 'Trips/map.md' },
  ];
  localStorage.setItem(path, JSON.stringify({ browseBy: 'recent', pins: ['docs/todo.md'] }));
  await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
  const navigation = document.querySelector('.navigation')!;
  const rows = () => [...navigation.querySelectorAll('.fileRow')];
  expect(rows().map((row) => row.querySelector('span')?.textContent)).toEqual([
    'todo.md',
    'map.md',
    'route.md',
  ]);
  expect(rows()[1].querySelector('small')?.textContent).toBe('Island map');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click(),
  );
  const settings = document.querySelector('.nkzw-settings')!;
  const pick = async (label: string) => {
    const item = [...settings.querySelectorAll<HTMLElement>('button, label')].find(
      (b) => b.textContent === label,
    )!;
    await act(async () => item.click());
  };
  await pick('Sidebar');
  await pick('Compact');
  expect(rows()).toHaveLength(3);
  expect(document.querySelector('.navigation small')).toBeNull();
  await pick('Folder tree');
  expect(document.querySelectorAll('[role=treeitem]:not([aria-expanded])')).toHaveLength(3);
  expect(document.querySelector('.navigation small')).toBeNull();
  expect(JSON.parse(localStorage.getItem(path)!)).toMatchObject({
    browseBy: 'tree',
    fileDetails: 'compact',
  });
});

test('only displays a cover chosen for this note in this workspace', async () => {
  const path = 'docs/todo.md';
  const key = 'notes.settings:' + workspace.workspacePath;
  await render();
  const editor = document.querySelector('main')!;
  const cover = () => editor.querySelector('button[aria-label="Change cover"]');
  expect(cover()).toBeNull();
  const setCover = async (workspaceKey: string, choice: number) => {
    localStorage.setItem(workspaceKey, JSON.stringify({ covers: { [path]: choice } }));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: workspaceKey }));
    });
  };
  await setCover('notes.settings:/fictional/other', 0);
  expect(cover()).toBeNull();
  await setCover(key, 0);
  expect(cover()?.querySelector('svg')).toBeTruthy();
  await setCover(key, -1);
  expect(cover()).toBeNull();
});

test('Return edits the filename in place, preserves its extension and rejects pasted paths', async () => {
  width = 1000;
  await render();
  const row = document.querySelector<HTMLButtonElement>('[data-entry="docs/todo.md"]')!;
  row.focus();
  await press('Enter');
  const input = document.querySelector<HTMLInputElement>('[aria-label="File name"]')!;
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('todo.md');
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('todo');
  input.value = '../other.md';
  await press('Enter');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(flush).not.toHaveBeenCalled();
  await press('Escape');
  expect(document.querySelector('.fileNameEdit')).toBeNull();
  expect(document.querySelector('[aria-selected=true]')).toBe(row);
});

test('new note creates a real file before asking for a name and follows a rename', async () => {
  width = 1000;
  const manageFile = vi
    .fn()
    .mockResolvedValueOnce({
      document: { content: '', hash: 'initial', mtimeMs: 2, path: 'untitled (1).md' },
    })
    .mockResolvedValueOnce({
      document: { content: '', hash: 'initial', mtimeMs: 2, path: 'Ideas.markdown' },
    });
  flush.mockResolvedValue(true);
  vi.stubGlobal('meetings', {
    manageFile,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
  });
  await render();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="New note"]')!.click(),
  );
  expect(manageFile).toHaveBeenCalledWith({ folder: '', type: 'create' });
  const input = document.querySelector<HTMLInputElement>('[aria-label="File name"]')!;
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('untitled (1)');
  expect(document.querySelector('[role=dialog]')).toBeNull();
  input.value = 'Ideas.markdown';
  await press('Enter');
  expect(manageFile).toHaveBeenCalledWith({
    baseHash: 'initial',
    name: 'Ideas.markdown',
    path: 'untitled (1).md',
    type: 'rename',
  });
  expect(document.querySelector('[aria-selected=true]')?.textContent).toBe('Ideas.markdown');
  expect(window.location.hash).toBe('#/Ideas.markdown');
});

test.each([390, 1100])(
  'focuses the sidebar filter even when hidden at %ipx',
  async (screenWidth) => {
    width = screenWidth;
    await render(true);
    expect((await press('F', { metaKey: true, shiftKey: true })).defaultPrevented).toBe(true);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(width <= 780 ? isOpen() : !isCollapsed()).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('.sidebarSearch'));
  },
);
