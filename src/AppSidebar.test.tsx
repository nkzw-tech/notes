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

test.each([undefined, true, false])(
  'shows tool folders only in a workspace opened as-is (organized: %s)',
  async (organized) => {
    if (organized !== undefined) {
      localStorage.setItem(
        'notes.settings:/fictional/workspace',
        JSON.stringify({
          organized,
          tools: ['Meetings', 'Interviews', 'Direct reports'],
        }),
      );
    }
    const managed = ['interviews', 'meetings', 'people', 'reports'];
    const paths = ['interviews/round.md', 'people/example.md', 'reports/summary.md'];
    const documents = [
      ...workspace.documents,
      ...paths.map((path) => ({ content: '# Example\n', hash: path, mtimeMs: 2, path })),
    ];
    await act(async () =>
      root.render(
        <App
          initialWorkspace={{
            ...workspace,
            documents,
            folders: [
              ...managed,
              'config/internal',
              'people/history',
              'docs',
              'reports-old',
              'Empty',
            ],
          }}
        />,
      ),
    );
    const tree = document.querySelector('[role=tree]')!;
    const entries = [...tree.querySelectorAll<HTMLElement>('[data-entry]')].map(
      (node) => node.dataset.entry,
    );
    expect(entries).toEqual(expect.arrayContaining(['config/', 'docs/', 'reports-old/', 'Empty/']));
    for (const folder of managed) {
      expect(entries.includes(folder + '/')).toBe(!organized);
    }
    const sections = [
      ...document.querySelectorAll<HTMLElement>('.collapsible-section [data-entry]'),
    ];
    expect(sections.map((node) => node.dataset.entry).sort()).toEqual(!organized ? [] : paths);
  },
);

test('grouping by tool only replaces folders for enabled sections and leaves files in place', async () => {
  const key = 'notes.settings:/fictional/workspace';
  localStorage.setItem(key, JSON.stringify({ tools: ['Meetings'] }));
  const documents = ['people/profile.md', 'people/upcoming/chat.md', 'reports/summary.md'].map(
    (path) => ({
      content: '# Fictional note',
      hash: path,
      mtimeMs: 1,
      path,
    }),
  );
  await act(async () =>
    root.render(
      <App
        initialWorkspace={{
          ...workspace,
          documents,
          folders: ['people', 'people/upcoming', 'reports'],
        }}
      />,
    ),
  );
  const tree = document.querySelector('[role=tree]')!;
  expect(tree.querySelector('[data-entry="people/"]')).toBeTruthy();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click(),
  );
  const toggle = [...document.querySelectorAll<HTMLInputElement>('[role="switch"]')].find(
    (input) => input.closest('label')?.textContent === 'Group notes by tool',
  )!;
  await act(async () => toggle.click());
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ organized: true });
  expect(tree.querySelector('[data-entry="people/"]')).toBeNull();
  expect(tree.querySelector('[data-entry="reports/"]')).toBeTruthy();
  expect(
    document.querySelector('.collapsible-section [data-entry="people/profile.md"]'),
  ).toBeTruthy();
  expect(
    document.querySelector('.collapsible-section [data-entry="people/upcoming/chat.md"]'),
  ).toBeTruthy();
  await act(async () => toggle.click());
  expect(tree.querySelector('[data-entry="people/"]')).toBeTruthy();
  expect(document.querySelector('.collapsible-section')).toBeNull();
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
    { content: '\n', hash: 'empty', mtimeMs: 30, path: 'Trips/untitled.md' },
  ];
  await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
  const tree = document.querySelector('[role=tree]')!;
  const folder = (id: string) => tree.querySelector<HTMLButtonElement>(`[data-entry="${id}/"]`)!;
  expect(tree.querySelectorAll('[role=treeitem]')).toHaveLength(3);
  expect(tree.querySelector('[aria-expanded=true]')).toBeNull();
  await act(async () => folder('reports').click());
  expect(folder('reports/Trip').getAttribute('aria-expanded')).toBe('false');
  expect(tree.textContent).not.toContain('pack.md');
  for (const id of ['reports/Trip', 'Trips', 'docs']) {
    await act(async () => folder(id).click());
  }
  const rows = [...tree.querySelectorAll<HTMLButtonElement>('[role=treeitem]')];
  const packing = rows.find((row) => row.dataset.entry === 'reports/Trip/pack.md')!;
  expect(packing.getAttribute('aria-level')).toBe('3');
  expect(packing.querySelector('small')?.textContent).toBe('No title');
  expect(packing.querySelector('small')?.getAttribute('aria-hidden')).toBe('true');
  expect(tree.querySelector('[data-entry="Trips/untitled.md"] small')?.textContent).toBe('Draft');
  expect(folder('Trips').querySelector('small')).toBeNull();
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
  expect(document.querySelectorAll('[role=treeitem][aria-expanded=false]')).toHaveLength(2);
  expect(document.querySelector('[role=treeitem]:not([aria-expanded])')).toBeNull();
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
  await act(async () => document.querySelector<HTMLButtonElement>('[data-entry="docs/"]')!.click());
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
  const selected = document.querySelector('[aria-selected=true]')!;
  expect(selected.querySelector('span:last-of-type')?.textContent).toBe('Ideas.markdown');
  expect(selected.querySelector('small')?.textContent).toBe('Draft');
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

test('an attached tree waits for expansion and only reveals one level', async () => {
  width = 1000;
  const listFolder = vi.fn(async () => ['src/feature/main.ts', 'README.md']);
  vi.stubGlobal('meetings', {
    attachments: [{ id: 'sample', mode: 'Markdown', name: 'Sample', view: 'tree' }],
    listFolder,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    onFolderIndex: vi.fn(() => () => {}),
  });
  await render();
  const section = document.querySelector('[data-attachment="sample"]')!;
  const toggle = section.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(listFolder).not.toHaveBeenCalled();
  await act(async () => toggle.click());
  expect(listFolder).toHaveBeenCalledExactlyOnceWith('sample');
  expect(section.textContent).toContain('README.md');
  expect(section.textContent).toContain('src');
  expect(section.textContent).not.toContain('feature');
  expect(section.textContent).not.toContain('main.ts');
});

const tabs = () =>
  [...document.querySelectorAll('.toolbar .fileTabs .projectItem > button:first-child')].map(
    (button) => button.getAttribute('aria-label'),
  );
const active = () =>
  document.querySelector('.fileTabs [aria-current=page]')?.getAttribute('aria-label');
const click = async (id: string) =>
  act(async () => document.querySelector<HTMLButtonElement>(`[data-entry="${id}"]`)!.click());

async function waitForNavigation(action: () => Promise<unknown>) {
  const changed = new Promise((resolve) =>
    window.addEventListener('hashchange', resolve, { once: true }),
  );
  await action();
  await act(async () => {
    await changed;
  });
}

test.each([true, false])(
  'sidebar opens and reuses Markdown tabs (project: %s)',
  async (project) => {
    width = 1180;
    vi.stubGlobal('meetings', {
      listTextFiles: vi.fn(async () => []),
      onChooseWorkspaceRequested: vi.fn(),
      onCloseBlocked: vi.fn(),
      project,
    });
    const documents = [
      ...workspace.documents,
      { content: '# Second note', hash: 'second', mtimeMs: 2, path: 'docs/second.md' },
    ];
    await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
    await click('docs/');
    expect(tabs()).toEqual(project ? ['docs/todo.md'] : []);
    expect(flush).not.toHaveBeenCalled();
    flush.mockResolvedValueOnce(false);
    await click('docs/second.md');
    expect(window.location.hash).toBe('#/docs/todo.md');
    expect(tabs()).toEqual(project ? ['docs/todo.md'] : []);
    await waitForNavigation(() => click('docs/second.md'));
    expect(tabs()).toEqual(['docs/todo.md', 'docs/second.md']);
    expect(active()).toBe('docs/second.md');
    await waitForNavigation(() => click('docs/todo.md'));
    expect(active()).toBe('docs/todo.md');
    expect(tabs()).toEqual(['docs/todo.md', 'docs/second.md']);
    await waitForNavigation(() => press('w', { metaKey: true }));
    expect(tabs()).toEqual(['docs/second.md']);
    expect(active()).toBe('docs/second.md');
    await waitForNavigation(() =>
      act(async () =>
        document
          .querySelector<HTMLButtonElement>('.fileTabs [aria-label="Close docs/second.md"]')!
          .click(),
      ),
    );
    expect(tabs()).toEqual([]);
    expect(window.location.hash).toBe('#new');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  },
);
