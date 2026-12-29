// @vitest-environment jsdom

import { act, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { FolderDeletion, WorkspaceSnapshot } from './documentApi.ts';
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

async function openDelete(placeholder = false) {
  width = 1180;
  flush.mockResolvedValue(true);
  const remove = vi.fn(async ({ path }) => ({ path }));
  const cloud = vi.fn(async () => ({ cloud: true, missing: true }));
  vi.stubGlobal('meetings', {
    cloud,
    deleteDocument: remove,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
  });
  const note = { content: '', hash: 'empty', mtimeMs: 1, path: 'untitled.md' };
  const offline = { ...note, hash: 'cloud-only' };
  const documents = [placeholder ? offline : note, { ...offline, path: 'other.md' }];
  window.history.replaceState(null, '', '#/untitled.md');
  await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
  const row = document.querySelector('[data-entry="untitled.md"]')!;
  await act(async () => row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
  await act(async () => document.querySelector<HTMLButtonElement>('.deleteFile')!.click());
  const confirm = document.querySelector<HTMLButtonElement>(
    '.noteDialog .nkzw-dialog-footer button:last-child',
  )!;
  return { cloud, confirm, remove, row };
}

async function openFolderDelete(
  blocked: 'before' | 'after' | null,
  extras?: FolderDeletion['extras'],
) {
  width = 1180;
  flush.mockResolvedValue(true);
  const share = vi.fn().mockResolvedValue(undefined);
  const manageFile = vi.fn(async ({ type }) => {
    if (blocked && type === (blocked === 'before' ? 'checkDeleteFolder' : 'deleteFolder')) {
      throw new Error('The folder changed. Review its contents before deleting it.');
    }
    return { extras, folder: 'assets' };
  });
  vi.stubGlobal('meetings', {
    manageFile,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    share,
  });
  await act(async () =>
    root.render(<App initialWorkspace={{ ...workspace, folders: ['assets'] }} />),
  );
  const row = document.querySelector('[data-entry="assets/"]')!;
  await act(async () => row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
  await act(async () => document.querySelector<HTMLButtonElement>('.deleteFile')!.click());
  expect(manageFile).toHaveBeenCalledExactlyOnceWith({
    documents: [],
    folder: 'assets',
    folders: ['assets'],
    type: 'checkDeleteFolder',
  });
  return { manageFile, row, share };
}

const folderAction = () =>
  document.querySelector<HTMLButtonElement>('.noteDialog .nkzw-dialog-footer button:last-child')!;

test.each(['before', 'after'] as const)(
  'a change detected %s confirmation replaces Delete with a way to inspect the folder',
  async (when) => {
    const { manageFile, row, share } = await openFolderDelete(when);
    if (when === 'after') {
      expect(folderAction().textContent).toBe('Delete');
      await act(async () => folderAction().click());
    }
    const dialog = document.querySelector('.noteDialog')!;
    expect(dialog.textContent).toContain('The folder changed');
    expect(dialog.textContent).not.toContain('empty folder');
    expect(dialog.textContent).not.toContain('Trash');
    expect(folderAction().textContent).toMatch(/^Open in /);
    await act(async () => folderAction().click());
    expect(share).toHaveBeenCalledExactlyOnceWith('assets/', true);
    expect(manageFile).toHaveBeenCalledTimes(when === 'after' ? 2 : 1);
    expect(row.isConnected).toBe(true);
    expect(document.querySelector('.noteDialog')).toBeNull();
  },
);

test.each([
  [{ files: 0, images: 14, pdfs: 0 }, '14 images'],
  [{ files: 2, images: 1, pdfs: 1 }, '1 image, 1 PDF, and 2 other files'],
] as const)('confirms the reviewed folder contents with %s', async (counts, expected) => {
  const extras = { ...counts, version: 'reviewed' };
  const { manageFile, row } = await openFolderDelete(null, extras);
  expect(document.querySelector('.deleteMessage')?.textContent).toContain(
    'This moves the folder and its ' + expected + ' to the Trash.',
  );
  expect(folderAction().textContent).toBe('Delete');
  expect(row.isConnected).toBe(true);
  await act(async () => folderAction().click());
  expect(manageFile).toHaveBeenCalledTimes(2);
  expect(manageFile).toHaveBeenLastCalledWith({
    documents: [],
    extras,
    folder: 'assets',
    folders: ['assets'],
    type: 'deleteFolder',
  });
  expect(row.isConnected).toBe(false);
  expect(document.querySelector('.noteDialog')).toBeNull();
});

test('cancelling a reviewed folder leaves it in the sidebar', async () => {
  const { manageFile, row } = await openFolderDelete(null, {
    files: 0,
    images: 1,
    pdfs: 0,
    version: 'reviewed',
  });
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('.noteDialog .nkzw-dialog-footer button:first-child')!
      .click(),
  );
  expect(manageFile).toHaveBeenCalledTimes(1);
  expect(row.isConnected).toBe(true);
  expect(document.querySelector('.noteDialog')).toBeNull();
});

test('an empty folder is removed only after confirmation', async () => {
  const { manageFile, row } = await openFolderDelete(null);
  expect(row.isConnected).toBe(true);
  await act(async () => folderAction().click());
  expect(manageFile).toHaveBeenLastCalledWith({
    documents: [],
    folder: 'assets',
    folders: ['assets'],
    type: 'deleteFolder',
  });
  expect(row.isConnected).toBe(false);
  expect(document.querySelector('.noteDialog')).toBeNull();
});

test('deleting a local draft waits for saving but not for unrelated iCloud downloads', async () => {
  const { confirm, remove, row } = await openDelete();
  expect(document.querySelector('.noteDialog')?.textContent).toContain('Only downloaded notes');
  const pending = Promise.withResolvers<boolean>();
  flush.mockReturnValueOnce(pending.promise);
  await act(async () => confirm.click());
  expect(confirm.disabled).toBe(true);
  expect(remove).not.toHaveBeenCalled();
  await act(async () => pending.resolve(true));
  expect(remove).toHaveBeenCalledExactlyOnceWith({
    allowOffline: true,
    baseHash: 'empty',
    path: 'untitled.md',
  });
  expect(row.isConnected).toBe(false);
  expect(document.querySelector('.noteDialog')).toBeNull();
});

test('a cloud-only note offers a download without queuing a deletion', async () => {
  const { cloud, confirm, remove, row } = await openDelete(true);
  expect(confirm.textContent).toBe('Download');
  await act(async () => confirm.click());
  expect(cloud).toHaveBeenCalledWith('untitled.md', 'download');
  expect(remove).not.toHaveBeenCalled();
  expect(row.isConnected).toBe(true);
  expect(document.querySelector('.noteDialog')).toBeNull();
});

test('a stalled save releases the dialog and never deletes on a late acknowledgement', async () => {
  const { confirm, remove, row } = await openDelete();
  const pending = Promise.withResolvers<boolean>();
  flush.mockReturnValueOnce(pending.promise);
  vi.useFakeTimers();
  try {
    await act(async () => confirm.click());
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(confirm.disabled).toBe(false);
    expect(document.querySelector('.noteDialog [role="alert"]')?.textContent).toContain(
      'Still saving',
    );
    await act(async () => pending.resolve(true));
    expect(remove).not.toHaveBeenCalled();
    expect(row.isConnected).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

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

const touch = (target: Element, type: string, x: number, time: number, y = 200, count = 1) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    timeStamp: { value: time },
    touches: { value: Array.from({ length: count }, () => ({ clientX: x, clientY: y })) },
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

test('the narrow sidebar tracks the finger and settles on distance or a quick flick', async () => {
  await render();
  const main = document.querySelector('main')!;
  const sidebar = document.querySelector<HTMLElement>('#sidebar')!;
  const backdrop = document.querySelector<HTMLElement>('.sidebar-backdrop')!;
  vi.spyOn(sidebar, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(isOpen() ? 0 : -310, 0, 310, 800),
  );
  touch(main, 'touchstart', 85, 0);
  expect(touch(main, 'touchmove', 240, 200)).toBe(true);
  expect(sidebar.style.transform).toBe('translateX(-50%)');
  expect(backdrop.style.opacity).toBe('0.5');
  expect(isOpen()).toBe(false);
  await act(async () => {
    touch(main, 'touchend', 240, 340);
  });
  expect(isOpen()).toBe(true);
  expect(sidebar.style.transform).toBe('');
  expect(menu().getAttribute('aria-expanded')).toBe('true');
  touch(sidebar, 'touchstart', 250, 400);
  touch(sidebar, 'touchmove', 201, 443);
  await act(async () => {
    touch(sidebar, 'touchend', 201, 450);
  });
  expect(isOpen()).toBe(false);
  expect(flush).not.toHaveBeenCalled();
});

test('iOS uses one native pan, including its final distance and release velocity', async () => {
  let pan!: NonNullable<Window['ideeSidebarPan']>;
  const unsubscribe = vi.fn();
  const onSidebarPan = vi.fn((_open: boolean, next: typeof pan) => {
    pan = next;
    return unsubscribe;
  });
  vi.stubGlobal('meetings', {
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    onSidebarPan,
  });
  await render();
  const sidebar = document.querySelector<HTMLElement>('#sidebar')!;
  vi.spyOn(sidebar, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(isOpen() ? 0 : -310, 0, 310, 800),
  );
  expect(onSidebarPan).toHaveBeenLastCalledWith(false, pan);
  const main = document.querySelector('main')!;
  touch(main, 'touchstart', 5, 0);
  expect(touch(main, 'touchmove', 220, 150)).toBe(false);
  pan('start', 12, 240);
  pan('move', 155, 400);
  expect(sidebar.style.transform).toBe('translateX(-50%)');
  pan('cancel', 155, 0);
  expect(sidebar.style.transform).toBe('');
  expect(isOpen()).toBe(false);
  pan('start', 15, 800);
  await act(async () => {
    pan('end', 65, 750);
    // No snap to the closed position while the new Fate state is in flight.
    expect(sidebar.style.transform).not.toBe('');
    expect(
      Number(document.querySelector<HTMLElement>('.sidebar-backdrop')!.style.opacity),
    ).toBeCloseTo(65 / 310);
  });
  expect(sidebar.style.transform).toBe('');
  expect(isOpen()).toBe(true);
  expect(unsubscribe).toHaveBeenCalled();
  expect(onSidebarPan).toHaveBeenLastCalledWith(true, pan);
  pan('start', -20, -100);
  await act(async () => {
    pan('end', -170, 0);
    expect(sidebar.style.transform).not.toBe('');
  });
  expect(sidebar.style.transform).toBe('');
  expect(isOpen()).toBe(false);
});

test('scrolling, selection, cancellation and short pulls leave the drawer closed', async () => {
  await render();
  const main = document.querySelector('main')!;
  const sidebar = document.querySelector<HTMLElement>('#sidebar')!;
  vi.spyOn(sidebar, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(isOpen() ? 0 : -310, 0, 310, 800),
  );
  for (const [x, y, time, count] of [
    [120, 200, 40, 1],
    [10, 480, 40, 1],
    [10, 200, 400, 1],
    [10, 200, 40, 2],
  ]) {
    touch(main, 'touchstart', x, 0);
    expect(touch(main, 'touchmove', 220, time, y, count)).toBe(false);
  }
  touch(main, 'touchstart', 8, 0);
  touch(main, 'touchmove', 280, 60);
  touch(main, 'touchcancel', 280, 70);
  expect(sidebar.style.transform).toBe('');
  touch(main, 'touchstart', 8, 0);
  touch(main, 'touchmove', 88, 60);
  await act(async () => {
    touch(main, 'touchend', 88, 250);
  });
  expect(isOpen()).toBe(false);
  width = 1100;
  touch(main, 'touchstart', 8, 0);
  expect(touch(main, 'touchmove', 260, 50)).toBe(false);
  expect(isCollapsed()).toBe(false);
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
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('.nkzw-settings nav button')]
      .find((button) => button.textContent === 'Tools')!
      .click(),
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

test('pins stay below folders and do not promote parent folders', async () => {
  localStorage.setItem(
    'notes.settings:/fictional/workspace',
    JSON.stringify({ organized: false, pins: ['todo.md', 'Trips/route.md'] }),
  );
  const documents = [
    ...workspace.documents,
    ...['alpha.md', 'todo.md', 'Trips/map.md', 'Trips/route.md', 'Trips/Islands/plans.md'].map(
      (path) => ({ content: '', hash: path, mtimeMs: 1, path }),
    ),
  ];
  await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
  const tree = document.querySelector('[role=tree]')!;
  const entries = () =>
    [...tree.querySelectorAll<HTMLElement>('[data-entry]')].map((node) => node.dataset.entry);
  expect(entries()).toEqual(['docs/', 'Trips/', 'todo.md', 'alpha.md']);
  await click('Trips/');
  expect(entries()).toEqual([
    'docs/',
    'Trips/',
    'Trips/Islands/',
    'Trips/route.md',
    'Trips/map.md',
    'todo.md',
    'alpha.md',
  ]);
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

test('New Note from the menu reveals the hidden sidebar for inline renaming', async () => {
  width = 1100;
  const manageFile = vi.fn().mockResolvedValue({
    document: { content: '', hash: 'initial', mtimeMs: 2, path: 'untitled.md' },
  });
  const onNewNote = vi.fn();
  flush.mockResolvedValue(true);
  vi.stubGlobal('meetings', {
    manageFile,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    onNewNote,
  });
  await render(true);
  await act(async () => onNewNote.mock.calls.at(-1)![0]());
  expect(manageFile).toHaveBeenCalledExactlyOnceWith({ folder: '', type: 'create' });
  expect(isCollapsed()).toBe(false);
  const input = document.querySelector<HTMLInputElement>('[aria-label="File name"]')!;
  expect(document.activeElement).toBe(input);
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('untitled');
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
  const preloadText = vi.fn();
  const listFolder = vi.fn(async () => ['src/feature/main.ts', 'README.md']);
  vi.stubGlobal('meetings', {
    attachments: [{ id: 'sample', mode: 'Markdown', name: 'Sample', view: 'tree' }],
    listFolder,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    onFolderIndex: vi.fn(() => () => {}),
    preloadText,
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
  const row = section.querySelector<HTMLButtonElement>('[role=treeitem]:last-child')!;
  expect(preloadText).not.toHaveBeenCalled();
  await act(async () => row.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
  expect(preloadText).toHaveBeenCalledExactlyOnceWith(':sample/README.md');
  expect(flush).not.toHaveBeenCalled();
  expect(window.location.hash).toBe('#/docs/todo.md');
});

const fileTab = (path: string) =>
  document.querySelector<HTMLButtonElement>(`.fileTabs [aria-label="${path}"]`)!;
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

test('reorders across pinned tabs and persists the order without switching files', async () => {
  width = 1180;
  const updateWindowState = vi.fn();
  const todo = 'docs/todo.md';
  const route = 'docs/route.md';
  const pins = [todo, route];
  localStorage.setItem('notes.settings:/fictional/workspace', JSON.stringify({ pins }));
  vi.stubGlobal('meetings', {
    listTextFiles: vi.fn(async () => ['a.ts', 'b.ts']),
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    tabs: ['a.ts', todo, 'b.ts', route],
    updateWindowState,
  });
  const documents = [
    ...workspace.documents,
    { content: '# Route', hash: 'route', mtimeMs: 2, path: route },
  ];
  await act(async () => root.render(<App initialWorkspace={{ ...workspace, documents }} />));
  expect(tabs()).toEqual(['a.ts', todo, 'b.ts', route]);
  const transfer = { setData: vi.fn() };
  const drag = async (path: string, type: string) =>
    act(async () => {
      fileTab(path).dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          dataTransfer: transfer,
        }),
      );
    });
  await drag('b.ts', 'dragstart');
  await drag(route, 'drop');
  expect(tabs()).toEqual(['a.ts', todo, route, 'b.ts']);
  await drag('b.ts', 'dragstart');
  await drag('a.ts', 'dragover');
  await drag('a.ts', 'drop');
  expect(tabs()).toEqual(['b.ts', 'a.ts', todo, route]);
  await drag('b.ts', 'dragstart');
  await act(async () => {
    fileTab('a.ts')
      .closest('.fileTabGroup')!
      .dispatchEvent(
        Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
          clientX: 420,
          dataTransfer: transfer,
        }),
      );
  });
  expect(tabs()).toEqual(['a.ts', todo, route, 'b.ts']);
  fileTab(todo).focus();
  await press('ArrowRight', { altKey: true, shiftKey: true });
  await press('ArrowRight', { altKey: true, shiftKey: true });
  expect(tabs()).toEqual(['a.ts', route, 'b.ts', todo]);
  expect(updateWindowState).toHaveBeenLastCalledWith(expect.objectContaining({ tabs: tabs() }));
  expect(active()).toBe(todo);
  expect(flush).not.toHaveBeenCalled();
});

test('plain text in the tree opens in a single tab without duplicating the sidebar entry', async () => {
  width = 1180;
  flush.mockResolvedValue(true);
  const readText = vi.fn(async (path: string) => ({
    content: 'Example',
    hash: 'one',
    mtimeMs: 1,
    path,
  }));
  const preloadText = vi.fn();
  vi.stubGlobal('meetings', {
    listTextFiles: vi.fn(async () => ['README', 'docs/Plan.TXT', 'index.js']),
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    onTextChange: vi.fn(() => vi.fn()),
    preloadText,
    readText,
  });
  await act(async () =>
    root.render(
      <App
        initialWorkspace={{
          ...workspace,
          textPaths: ['README', 'docs/Plan.TXT'],
        }}
      />,
    ),
  );
  expect(document.querySelector('[data-entry="README"]')).toBeTruthy();
  expect(document.querySelector('[data-entry="index.js"]')).toBeNull();
  expect(document.querySelector('[data-entry="docs/Plan.TXT"]')).toBeNull();
  const filter = document.querySelector<HTMLInputElement>('.sidebarSearch')!;
  const search = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        filter,
        value,
      );
      filter.dispatchEvent(new Event('input', { bubbles: true }));
    });
  await search('plan');
  expect(document.querySelector('[data-entry="README"]')).toBeNull();
  const file = document.querySelector<HTMLButtonElement>('[data-entry="docs/Plan.TXT"]')!;
  await act(async () => file.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
  expect(preloadText).toHaveBeenCalledWith('docs/Plan.TXT');
  expect(readText).not.toHaveBeenCalled();
  await click('docs/Plan.TXT');
  expect(readText).toHaveBeenCalledExactlyOnceWith('docs/Plan.TXT');
  expect(active()).toBe('docs/Plan.TXT');
  expect(document.querySelector('.textPane')).toBeTruthy();
  await search('');
  if (!document.querySelector('[data-entry="docs/Plan.TXT"]')) {
    await click('docs/');
  }
  expect(
    document.querySelector('[data-entry="docs/Plan.TXT"]')?.getAttribute('aria-selected'),
  ).toBe('true');
  expect(document.querySelector('.openFiles')).toBeNull();
  await click('README');
  expect(active()).toBe('README');
  expect(document.querySelector('.openFiles')).toBeNull();
});

test('a slow text open keeps the note visible and cannot replace a later selection', async () => {
  width = 1180;
  flush.mockResolvedValue(true);
  const pending = Promise.withResolvers<unknown>();
  const readText = vi.fn(() => pending.promise);
  const preloadText = vi.fn();
  vi.stubGlobal('meetings', {
    listTextFiles: vi.fn(async () => ['sample.ts']),
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    preloadText,
    readText,
    tabs: ['sample.ts', 'docs/todo.md'],
  });
  await render();
  const editor = document.querySelector('textarea')!;
  const tab = document.querySelector<HTMLButtonElement>('.fileTabs [aria-label="sample.ts"]')!;
  await act(async () => tab.focus());
  expect(preloadText).toHaveBeenCalledWith('sample.ts');
  expect(readText).not.toHaveBeenCalled();
  await act(async () => tab.click());
  expect(readText).toHaveBeenCalledOnce();
  expect(document.querySelector('textarea')).toBe(editor);
  expect(active()).toBe('docs/todo.md');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('.fileTabs [aria-current]')!.click(),
  );
  await act(async () => pending.reject(new Error('Stale read')));
  expect(document.body.textContent).not.toContain('Stale read');
  expect(document.querySelector('textarea')).toBe(editor);
});

test.each([false, true])(
  'creating in a folder reveals the note and selects the stem (search active: %s)',
  async (search) => {
    width = 1000;
    const initial = { content: '', hash: 'blank', mtimeMs: 1, path: 'Trips/untitled.md' };
    const manageFile = vi
      .fn()
      .mockResolvedValueOnce({ document: initial })
      .mockResolvedValueOnce({ document: { ...initial, path: 'Trips/Map.md' } });
    flush.mockResolvedValue(true);
    vi.stubGlobal('meetings', {
      listTextFiles: vi.fn(async () => []),
      manageFile,
      onChooseWorkspaceRequested: vi.fn(),
      onCloseBlocked: vi.fn(),
      project: true,
    });
    const documents = search ? [{ ...workspace.documents[0], path: 'Trips/Route.md' }] : [];
    await act(async () =>
      root.render(<App initialWorkspace={{ ...workspace, documents, folders: ['Trips'] }} />),
    );
    expect(document.querySelector('[data-entry="Trips/"]')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    if (search) {
      const filter = document.querySelector<HTMLInputElement>('.sidebarSearch')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          filter,
          'Route',
        );
        filter.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(filter.value).toBe('Route');
    }
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="New note in Trips"]')!.click(),
    );
    expect(manageFile).toHaveBeenCalledWith({ folder: 'Trips', type: 'create' });
    const input = document.querySelector<HTMLInputElement>('[aria-label="File name"]')!;
    expect(document.activeElement).toBe(input);
    expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('untitled');
    expect(document.querySelector('[data-entry="Trips/"]')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    input.value = 'Map.md';
    await press('Enter');
    expect(manageFile).toHaveBeenLastCalledWith({
      baseHash: 'blank',
      name: 'Map.md',
      path: initial.path,
      type: 'rename',
    });
    expect(document.querySelector('[data-entry="Trips/Map.md"]')?.getAttribute('aria-level')).toBe(
      '2',
    );
    expect(active()).toBe('Trips/Map.md');
  },
);

test('renaming a folder keeps its expanded subtree, tabs and workspace preferences', async () => {
  width = 1000;
  flush.mockResolvedValue(true);
  const manageFile = vi.fn().mockResolvedValue({ folder: 'Travel' });
  const key = 'notes.settings:' + workspace.workspacePath;
  const path = 'Trips/Spring/Route.md';
  localStorage.setItem(
    key,
    JSON.stringify({
      covers: { [path]: 'fictional-cover' },
      folderColors: { Trips: 'blue', 'Trips/Spring': 'red' },
      pins: [path],
    }),
  );
  window.history.replaceState(null, '', '#/' + path);
  vi.stubGlobal('meetings', {
    listTextFiles: vi.fn(async () => []),
    manageFile,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    project: true,
    tabs: [path, 'Trips-extra/data.ts', 'Trips/list.txt'],
  });
  await act(async () =>
    root.render(
      <App
        initialWorkspace={{
          ...workspace,
          documents: [{ ...workspace.documents[0], path }],
          folders: ['Trips', 'Trips/Spring', 'Trips-extra'],
        }}
      />,
    ),
  );
  await click('Trips/');
  await click('Trips/Spring/');
  const folder = document.querySelector<HTMLButtonElement>('[data-entry="Trips/"]')!;
  folder.focus();
  await press('F2');
  const input = document.querySelector<HTMLInputElement>('[aria-label="Folder name"]')!;
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('Trips');
  input.value = '../Unsafe';
  await press('Enter');
  expect(manageFile).not.toHaveBeenCalled();
  input.value = 'Travel';
  await press('Enter');
  expect(manageFile).toHaveBeenCalledExactlyOnceWith({
    folder: 'Trips',
    name: 'Travel',
    type: 'renameFolder',
  });
  const next = 'Travel/Spring/Route.md';
  expect(active()).toBe(next);
  expect(tabs()).toEqual([next, 'Trips-extra/data.ts', 'Travel/list.txt']);
  expect(window.location.hash).toBe('#/' + next);
  expect(
    document.querySelector('[data-entry="Travel/Spring/Route.md"]')?.getAttribute('aria-selected'),
  ).toBe('true');
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    covers: { [next]: 'fictional-cover' },
    folderColors: { Travel: 'blue', 'Travel/Spring': 'red' },
    pins: [next],
  });
});

test('the table of contents defaults on and follows the device setting across windows', async () => {
  await render();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click(),
  );
  const toggle = [...document.querySelectorAll<HTMLInputElement>('[role="switch"]')].find(
    (input) => input.closest('label')?.textContent === 'Table of contents',
  )!;
  expect(toggle.checked).toBe(true);
  await act(async () => toggle.click());
  const key = 'notes.tableOfContents';
  expect(localStorage.getItem(key)).toBe('false');
  expect(toggle.checked).toBe(false);
  localStorage.setItem(key, 'true');
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'true' }));
  });
  expect(toggle.checked).toBe(true);
});

test('the tab menu pins and unpins a background tab without changing the editor', async () => {
  width = 1180;
  const todo = 'docs/todo.md';
  const key = 'notes.settings:/fictional/workspace';
  vi.stubGlobal('meetings', {
    listTextFiles: vi.fn(async () => ['one.ts', 'two.ts']),
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    tabs: [todo, 'one.ts', 'two.ts'],
  });
  await render();
  const menu = async (label: string) => {
    await act(async () => {
      fileTab('two.ts').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      );
    });
    const action = [
      ...document.querySelectorAll<HTMLButtonElement>('.noteTabMenu [role=menuitem]'),
    ].find((button) => button.textContent === label);
    expect(action).toBeDefined();
    await act(async () => action!.click());
  };
  expect(document.querySelector('.fileTabs .tabPin')).toBeNull();
  await menu('Pin tab');
  expect(active()).toBe(todo);
  expect(tabs()).toEqual([todo, 'one.ts', 'two.ts']);
  expect(JSON.parse(localStorage.getItem(key)!).pins).toEqual(['two.ts']);
  expect(document.querySelectorAll('.fileTabs .tabPin')).toHaveLength(1);
  await menu('Unpin tab');
  expect(active()).toBe(todo);
  expect(tabs()).toEqual([todo, 'one.ts', 'two.ts']);
  expect(JSON.parse(localStorage.getItem(key)!).pins).toEqual([]);
  expect(document.querySelector('.fileTabs .tabPin')).toBeNull();
  await menu('Close tab');
  expect(tabs()).toEqual([todo, 'one.ts']);
});
