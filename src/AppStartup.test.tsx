// @vitest-environment jsdom

import { StrictMode, act, useImperativeHandle } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, onTestFinished, vi } from 'vite-plus/test';
import type { MeetingDocument } from './content.ts';
import type { DocumentChangeEvent, WorkspaceSnapshot } from './documentApi.ts';
import type { EditableMarkdownHandle } from './EditableMarkdown.tsx';

const { applyExternalChange } = vi.hoisted(() => ({ applyExternalChange: vi.fn() }));
vi.mock('./EditableMarkdown.tsx', () => ({
  default: function Editor({
    document,
    ref,
  }: {
    document: MeetingDocument;
    ref: React.Ref<EditableMarkdownHandle>;
  }) {
    useImperativeHandle(ref, () => ({
      append: async () => true,
      applyExternalChange,
      flush: async () => true,
      formatAndSave: async () => true,
      getMarkdown: () => document.content,
      hasUnsavedChanges: () => false,
      restoreDeletedDocument: async () => true,
    }));
    return <article data-editor-path={document.path}>{document.content}</article>;
  },
}));
vi.mock('./documentApi.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./documentApi.ts')>()),
  loadWorkspace: vi.fn(),
  subscribeToDocumentChanges: vi.fn(),
  subscribeToWorkspaceMetadataChanges: vi.fn(),
}));

import App from './App.tsx';
import { loadWorkspace, subscribeToDocumentChanges } from './documentApi.ts';
import { writeRecoveryDraft } from './draftRecovery.ts';
import { labelFor, readPreferences, Setup } from './Workspace.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
const workspace: WorkspaceSnapshot = {
  documents: [
    { content: '# Fictional ToDo\n', hash: 'todo', mtimeMs: 1, path: 'docs/agenda.md' },
    { content: '# Fictional Example\n', hash: 'example', mtimeMs: 1, path: 'docs/example.md' },
  ],
  workspacePath: '/fictional/workspace',
};
let root: Root;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '#/docs/agenda.md');
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.resetAllMocks();
});
const render = async (props: Parameters<typeof App>[0]) => {
  await act(async () => {
    flushSync(() =>
      root.render(
        <StrictMode>
          <App {...props} />
        </StrictMode>,
      ),
    );
    expect(document.body.textContent).not.toMatch(/Loading/);
  });
};

test('commits the initial note immediately without another workspace request', async () => {
  await render({ initialWorkspace: workspace });
  expect(document.querySelector('[data-editor-path]')?.textContent).toBe('# Fictional ToDo\n');
  expect(loadWorkspace).not.toHaveBeenCalled();
});

const currentNote = () =>
  document.querySelector('[data-editor-path]')?.getAttribute('data-editor-path');

function stubPhone() {
  vi.stubGlobal('matchMedia', () => ({
    addEventListener() {},
    matches: true,
    removeEventListener() {},
  }));
  vi.stubGlobal('meetings', {
    isIOS: true,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    workspaces: [workspace.workspacePath, '/fictional/other'],
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  window.history.replaceState(null, '', '/');
}

test('iOS launches in the editor, opens recent notes from the sidebar and resumes per workspace', async () => {
  stubPhone();
  await render({ initialWorkspace: workspace });
  expect(currentNote()).toBe('');
  expect(document.querySelector('.library')).toBeNull();
  await click('Open navigation');
  expect(document.querySelector('.mobile-open input[placeholder="Search…"]')).toBeTruthy();
  await click('Recent notes');
  expect(document.querySelector('.library input[placeholder="Search…"]')).toBeTruthy();
  expect(document.querySelector('.library .nkzw-segments')).toBeNull();
  expect(document.querySelector('.library')?.textContent).not.toContain('Gallery');
  await act(async () => {
    const changed = new Promise((resolve) =>
      window.addEventListener('hashchange', resolve, { once: true }),
    );
    [...document.querySelectorAll<HTMLButtonElement>('.library .listItem')]
      .find((item) => item.textContent?.includes('Fictional Example'))!
      .click();
    await changed;
  });
  expect(currentNote()).toBe('docs/example.md');
  expect(document.querySelector('.library')).toBeNull();
  const relaunch = async (snapshot: WorkspaceSnapshot) => {
    await act(async () => root.render(null));
    window.history.replaceState(null, '', '/');
    sessionStorage.clear();
    await render({ initialWorkspace: snapshot });
  };
  await relaunch({ ...workspace, workspacePath: '/fictional/other' });
  expect(currentNote()).toBe('');
  await relaunch(workspace);
  expect(currentNote()).toBe('docs/example.md');
  await relaunch({ ...workspace, documents: [workspace.documents[0]!] });
  expect(currentNote()).toBe('');
});

test('a sidebar hold opens actions without following the touch, but scrolling cancels it', async () => {
  stubPhone();
  await render({ initialWorkspace: workspace });
  await click('Open navigation');
  const folder = document.querySelector<HTMLButtonElement>('[data-entry="docs/"]')!;
  vi.spyOn(folder, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  const touch = (type: string, clientY = 10) =>
    folder.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches: [{ clientX: 20, clientY }],
      }),
    );
  vi.useFakeTimers();
  try {
    await act(async () => {
      touch('touchstart');
      touch('touchmove', 45);
      vi.advanceTimersByTime(500);
    });
    expect(touch('touchend')).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await act(async () => {
      touch('touchstart');
      vi.advanceTimersByTime(500);
    });
    expect(touch('touchend')).toBe(false);
    expect(document.querySelector('[role="menu"]')?.textContent).toContain('Rename');
    expect(folder.getAttribute('aria-expanded')).toBe('false');
  } finally {
    vi.useRealTimers();
  }
});

test('iOS lets you rename a note without opening it or dismissing the sidebar', async () => {
  stubPhone();
  await render({ initialWorkspace: workspace });
  await click('Open navigation');
  await act(async () => document.querySelector<HTMLButtonElement>('[data-entry="docs/"]')!.click());
  await click('Actions for example.md');
  await press('Rename');
  const input = document.querySelector<HTMLInputElement>('.fileNameEdit')!;
  expect(document.activeElement).toBe(input);
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe('example');
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  expect(document.querySelector('.fileNameEdit')).toBeNull();
  expect(document.querySelector('.mobile-open [data-entry="docs/example.md"]')).toBeTruthy();
  expect(currentNote()).toBe('');
});

test('iOS prioritizes recovery over the last note', async () => {
  stubPhone();
  window.history.replaceState(null, '', '#/docs/agenda.md');
  await render({ initialWorkspace: workspace });
  await act(async () => root.render(null));
  window.history.replaceState(null, '', '/');
  writeRecoveryDraft({
    baseHash: 'example',
    content: '# Unsaved fictional text',
    path: 'docs/example.md',
  });
  await render({ initialWorkspace: workspace });
  expect(document.querySelector('[data-editor-path="docs/example.md"]')).toBeTruthy();
});

test('iOS opens a standalone file directly', async () => {
  stubPhone();
  vi.stubGlobal('meetings', { ...window.meetings, closeMarkdown: vi.fn(), fileName: 'agenda.md' });
  await render({ initialWorkspace: { ...workspace, documents: [workspace.documents[0]!] } });
  expect(document.querySelector('[data-editor-path="docs/agenda.md"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="Back to Idee"]')).toBeTruthy();
});

test('switching editor modes only updates this window, even as workspace settings change', async () => {
  const key = 'notes.settings:' + workspace.workspacePath;
  const updateWindowState = vi.fn();
  vi.stubGlobal('meetings', {
    initialWindowLayout: {
      editorMode: 'Markdown',
      sectionExpanded: {},
      sidebarCollapsed: false,
      sidebarWidth: 310,
    },
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    updateWindowState,
  });
  try {
    await render({ initialWorkspace: workspace });
    const toolbar = document.querySelector('.toolbar')!;
    const selected = () => toolbar.querySelector<HTMLInputElement>('input:checked')?.value;
    expect(selected()).toBe('Markdown');
    await act(async () =>
      toolbar.querySelector<HTMLInputElement>('input[value="Document"]')!.click(),
    );
    expect(selected()).toBe('Document');
    expect(updateWindowState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        layout: expect.objectContaining({ editorMode: 'Document' }),
      }),
    );
    expect(localStorage.getItem(key)).toBeNull();
    localStorage.setItem(key, JSON.stringify({ accent: 'orange', mode: 'Markdown' }));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key }));
    });
    expect(document.documentElement.dataset.nkzwAccent).toBe('orange');
    expect(selected()).toBe('Document');
  } finally {
    vi.unstubAllGlobals();
  }
});

const textSize = () =>
  document.querySelector('[role="spinbutton"][aria-label="Document text size"]')!;
const click = (label: string) =>
  act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());

test('editor shortcuts, View menu and Settings share a window-local text size without resizing the app', async () => {
  let adjust!: (step: -1 | 0 | 1) => void;
  const updateWindowState = vi.fn();
  let narrow = false;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', () => ({
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    matches: narrow,
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  vi.stubGlobal('meetings', {
    initialWindowLayout: {
      sectionExpanded: {},
      sidebarCollapsed: false,
      sidebarWidth: 310,
      textSizeOffset: 1,
    },
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    onEditorTextSize: (listener: typeof adjust) => {
      adjust = listener;
      return () => {};
    },
    updateWindowState,
  });
  try {
    await render({ initialWorkspace: workspace });
    const editor = document.querySelector<HTMLElement>('.documentPanes')!;
    const size = () => editor.style.getPropertyValue('--nkzw-editor-size');
    expect(size()).toBe('16px');
    for (const [key, expected] of [
      ['=', '17px'],
      ['+', '18px'],
      ['-', '17px'],
      ['0', '15px'],
    ]) {
      const event = new KeyboardEvent('keydown', { cancelable: true, ctrlKey: true, key });
      await act(async () => {
        window.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      expect(size()).toBe(expected);
    }
    await act(async () => adjust(-1));
    expect(size()).toBe('14px');
    expect(updateWindowState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        layout: expect.objectContaining({ textSizeOffset: -1 }),
      }),
    );
    await click('Settings');
    const value = () => textSize().getAttribute('aria-valuetext');
    expect(value()).toBe('14px');
    await click('Increase Document text size');
    expect(value()).toBe('15px');
    expect(size()).toBe('15px');
    await act(async () => adjust(1));
    expect(value()).toBe('16px');
    await act(async () => {
      narrow = true;
      for (const listener of listeners) {
        listener();
      }
    });
    expect(value()).toBe('16px');
    expect(size()).toBe('16px');
    await act(async () =>
      [...document.querySelectorAll('button')]
        .find((button) => button.textContent === 'Reset')!
        .click(),
    );
    expect(value()).toBe('15px');
    expect(size()).toBe('15px');
    for (const [key, expected] of [
      ['Home', '10px'],
      ['End', '35px'],
    ]) {
      await act(async () =>
        textSize().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })),
      );
      expect(size()).toBe(expected);
    }
    expect(document.querySelector('.toolbar')?.closest('.documentPanes')).toBeNull();
    expect(document.querySelector('.sidebar')?.closest('.documentPanes')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('opens the root readme first in a project without enabling workspace tools', async () => {
  window.history.replaceState(null, '', '/');
  vi.stubGlobal('meetings', {
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    project: true,
    workspaces: [],
  });
  try {
    await render({
      initialWorkspace: {
        ...workspace,
        documents: [
          ...workspace.documents,
          { content: '# Project overview\n', hash: 'overview', mtimeMs: 1, path: 'README.md' },
        ],
      },
    });
    expect(document.querySelector('[data-editor-path]')?.textContent).toBe('# Project overview\n');
    expect(readPreferences('/fictional/workspace')).toMatchObject({ organized: false, tools: [] });
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a new window starts with an empty editor and opens the document picker on demand', async () => {
  window.history.replaceState(null, '', '#new');
  await render({ initialWorkspace: workspace });
  expect(document.querySelector('[data-editor-path=""]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector('[aria-current="page"]')).toBeNull();
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'p', metaKey: true }));
  });
  const palette = document.querySelector('[role="dialog"]')!;
  await vi.waitFor(() => expect(document.activeElement).toBe(palette.querySelector('input')));
  expect(palette.textContent).toContain('Fictional Example');
  expect(palette.textContent).not.toMatch(/Create document|Delete document|Complete Interview/);
  expect(window.location.hash).toBe('#new');
  await act(async () => {
    const navigated = new Promise((resolve) =>
      window.addEventListener('hashchange', resolve, { once: true }),
    );
    [...palette.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Fictional Example'))!
      .click();
    await navigated;
  });
  expect(document.querySelector('[data-editor-path]')?.getAttribute('data-editor-path')).toBe(
    'docs/example.md',
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(window.location.hash).toBe('#/docs/example.md');
});

test('dismissing a new window picker leaves it blank and allows reopening or creating', async () => {
  window.history.replaceState(null, '', '#new');
  await render({ initialWorkspace: workspace });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'p', metaKey: true }));
  });
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }),
    );
  });
  expect(document.querySelector('[data-editor-path=""]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(window.location.hash).toBe('#new');
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'k', metaKey: true }));
  });
  const palette = document.querySelector('[role="dialog"]')!;
  expect(palette.textContent).toContain('Create document');
  expect(palette.textContent).not.toMatch(/Delete document|Complete Interview/);
});

test.each(['/', '#new'])('an empty workspace starts ready for writing at %s', async (url) => {
  window.history.replaceState(null, '', url);
  await render({ initialWorkspace: { ...workspace, documents: [] } });
  expect(document.querySelector('[data-editor-path=""]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test('a draft from before the first save reopens in the blank editor', async () => {
  writeRecoveryDraft({ baseHash: '', content: 'Fictional draft', path: '' });
  await render({ initialWorkspace: workspace });
  expect(document.querySelector('[data-editor-path=""]')).toBeTruthy();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.body.textContent).not.toContain('Restore recovered file');
});

test.each(['#/docs/agenda.md', '', '#/docs/missing.md'])(
  'delivers buffered startup edits to the mounted persistence owner at %s',
  async (hash) => {
    window.history.replaceState(null, '', `/${hash}`);
    const changed = { ...workspace.documents[0]!, content: '# Updated on disk\n', hash: 'updated' };
    vi.mocked(subscribeToDocumentChanges).mockImplementationOnce(
      (callback: (change: DocumentChangeEvent) => void) => {
        callback({ deleted: false, document: changed, path: changed.path });
        return () => {};
      },
    );
    await render({ initialWorkspace: workspace });
    expect(applyExternalChange).toHaveBeenCalledExactlyOnceWith(changed);
    expect(window.location.hash).toBe('#/docs/agenda.md');
  },
);

test.each(['#/docs/agenda.md', '#new'])(
  'opens the recoverable note in the first commit at %s',
  async (hash) => {
    window.history.replaceState(null, '', hash);
    writeRecoveryDraft({
      baseHash: 'example',
      content: '# Unsaved fictional text',
      path: 'docs/example.md',
    });
    await render({ initialWorkspace: workspace });
    expect(document.querySelector('[data-editor-path]')?.getAttribute('data-editor-path')).toBe(
      'docs/example.md',
    );
    expect(window.location.hash).toBe('#/docs/example.md');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  },
);

test('shows orphaned recovery controls immediately', async () => {
  writeRecoveryDraft({
    baseHash: 'deleted',
    content: '# Unsaved fictional text',
    path: 'docs/deleted.md',
  });
  await render({ initialWorkspace: workspace });
  expect(document.body.textContent).toContain('Restore recovered file');
});

test.each([
  [
    { initialWorkspace: { ...workspace, documents: [], workspacePath: null } },
    'How would you like to use Idee?',
  ],
  [{ initialLoadError: 'Fictional disk failure' }, 'Could not load notes'],
] satisfies Array<[Parameters<typeof App>[0], string]>)(
  'renders startup state without a loading intermediate: %s',
  async (props, text) => {
    await render(props);
    expect(document.body.textContent).toContain(text);
    expect(loadWorkspace).not.toHaveBeenCalled();
  },
);

const settingsSections = () => [
  ...document.querySelectorAll<HTMLButtonElement>('.nkzw-settings nav button'),
];
const selectedSection = () =>
  settingsSections().find((el) => el.getAttribute('aria-current') === 'page')?.textContent;

test('settings opens General by default and the workspace shortcut opens Workspaces directly', async () => {
  await render({ initialWorkspace: workspace });
  await click('Settings');
  expect(settingsSections().map((el) => el.textContent)).toEqual([
    'General',
    'Tools',
    'Workspaces',
  ]);
  expect(selectedSection()).toBe('General');
  const panel = document.querySelector('.nkzw-settings section')!;
  for (const label of [
    'Theme',
    'Accent color',
    'Editor',
    'Format on save',
    'Sidebar',
    'File details',
  ]) {
    expect(panel.textContent).toContain(label);
  }
  expect(panel.textContent).not.toContain('Group notes by tool');
  await act(async () => root.render(null));
  await render({ initialWorkspace: workspace });
  await act(async () => document.querySelector<HTMLButtonElement>('.workspaceButton')!.click());
  expect(selectedSection()).toBe('Workspaces');
  expect(document.querySelector('[aria-label="Workspace name"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="Accent color"]')).toBeNull();
});

const press = (label: string) =>
  act(async () => {
    [...document.querySelectorAll('button')]
      .find((button) => button.textContent === label)!
      .click();
  });

test('iOS removes a saved workspace only after confirmation and keeps the active note', async () => {
  stubPhone();
  const forget = vi
    .fn()
    .mockRejectedValueOnce(Error('Finish saving shared notes.'))
    .mockResolvedValue(undefined);
  window.meetings!.forgetWorkspace = forget;
  await render({ initialWorkspace: workspace });
  await click('Open navigation');
  await act(async () => document.querySelector<HTMLButtonElement>('.workspaceButton')!.click());
  await click('Remove workspace from Idee');
  expect(document.body.textContent).toContain('stay in Files');
  await press('Cancel');
  expect(forget).not.toHaveBeenCalled();
  await click('Remove other from Idee');
  await press('Remove from Idee');
  expect(document.body.textContent).toContain('Finish saving shared notes.');
  expect(document.querySelectorAll('.workspaceCard')).toHaveLength(2);
  await press('Remove from Idee');
  expect(forget).toHaveBeenLastCalledWith('/fictional/other');
  expect(document.querySelectorAll('.workspaceCard')).toHaveLength(1);
  expect(document.querySelector('.currentWorkspace')?.textContent).toBe('workspace');
});

test('iOS offers the remaining workspace when the active one is removed', async () => {
  stubPhone();
  window.meetings!.workspaces = ['/fictional/other'];
  await render({ initialWorkspace: { documents: [], workspacePath: null } });
  expect(document.querySelector('h1')?.textContent).toBe('Choose a workspace');
  expect(document.querySelector('.workspaceChoice')?.textContent).toBe('other');
});

test('accent is scoped to a workspace across reloads and windows, regardless of folder name', async () => {
  const first = { ...workspace, workspacePath: '/fictional/Work' };
  const key = 'notes.settings:' + first.workspacePath;
  const { dataset } = document.documentElement;
  await render({ initialWorkspace: first });
  expect(dataset.nkzwAccent).toBe('blue');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click(),
  );
  expect(document.body.textContent).not.toContain('Use for work');
  await act(async () =>
    document.querySelector<HTMLInputElement>('input[name="accent"][value="teal"]')!.click(),
  );
  expect(dataset.nkzwAccent).toBe('teal');
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ accent: 'teal' });
  expect(localStorage.getItem('notes.accent')).toBeNull();
  await act(async () => root.render(null));
  await render({ initialWorkspace: workspace });
  expect(dataset.nkzwAccent).toBe('blue');
  await act(async () => root.render(null));
  await render({ initialWorkspace: first });
  expect(dataset.nkzwAccent).toBe('teal');
  localStorage.setItem(key, JSON.stringify({ accent: 'orange' }));
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'notes.settings:' + workspace.workspacePath }),
    );
  });
  expect(dataset.nkzwAccent).toBe('teal');
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  expect(dataset.nkzwAccent).toBe('orange');
});

const chooseTheme = async (value: string) =>
  act(async () =>
    document
      .querySelector<HTMLInputElement>(`[aria-label="Theme"] input[value="${value}"]`)!
      .click(),
  );
test('theme is shared by every workspace and window on the device', async () => {
  const { dataset } = document.documentElement;
  const setTheme = vi.fn();
  vi.stubGlobal('meetings', {
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
    setTheme,
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  await render({ initialWorkspace: workspace });
  expect(dataset.nkzw).toBe('auto');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click(),
  );
  await chooseTheme('dark');
  expect(dataset.nkzw).toBe('dark');
  expect(setTheme).toHaveBeenLastCalledWith('dark');
  expect(localStorage.getItem('notes.theme')).toBe('dark');
  await act(async () => root.render(null));
  await render({ initialWorkspace: { ...workspace, workspacePath: '/fictional/Other' } });
  expect(dataset.nkzw).toBe('dark');
  localStorage.setItem('notes.theme', 'light');
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'notes.theme' }));
  });
  expect(dataset.nkzw).toBe('light');
  expect(setTheme).toHaveBeenLastCalledWith('light');
  localStorage.setItem('notes.theme', 'sepia');
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'notes.theme' }));
  });
  expect(dataset.nkzw).toBe('auto');
  expect(setTheme).toHaveBeenLastCalledWith('system');
});

test('uses the system folder name for new and saved defaults while keeping custom names', () => {
  const root = '/fictional/Container/Documents';
  const key = 'notes.settings:' + root;
  vi.stubGlobal('meetings', { workspaceNames: { [root]: 'Field journal' } });
  try {
    expect(labelFor(root)).toBe('Field journal');
    localStorage.setItem(key, JSON.stringify({ name: 'Documents' }));
    expect(readPreferences(root).name).toBe('Field journal');
    localStorage.setItem(key, JSON.stringify({ name: 'Trips' }));
    expect(labelFor(root)).toBe('Trips');
    localStorage.setItem(key, JSON.stringify({ customName: true, name: 'Documents' }));
    expect(labelFor(root)).toBe('Documents');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('keeps existing colors and discards retired workspace preferences', () => {
  const path = '/fictional/Library';
  localStorage.setItem('notes.accent', 'green');
  localStorage.setItem(
    'notes.settings:' + path,
    JSON.stringify({
      dates: { 'one.md': '2026-05-10T17:30' },
      name: 'Field notes',
      reminders: { 'one.md': 123, 'two.md': 0 },
      room: 'https://room.example',
      titles: false,
      work: true,
    }),
  );
  const prefs = readPreferences(path);
  expect(prefs).toMatchObject({
    accent: 'green',
    name: 'Field notes',
  });
  expect(prefs).not.toHaveProperty('room');
  expect(prefs).not.toHaveProperty('reminders');
  expect(prefs).not.toHaveProperty('dates');
  expect(prefs).not.toHaveProperty('work');
  expect(prefs).not.toHaveProperty('titles');
  expect(readPreferences('/fictional/New').accent).toBe('blue');
});

test('reMarkable and PDF tools are opt-in and follow the app profile across windows', async () => {
  const props = { initialWorkspace: workspace };
  await render(props);
  expect(document.querySelector('[aria-label="reMarkable"]')).toBeNull();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!.click(),
  );
  await act(async () =>
    settingsSections()
      .find((button) => button.textContent === 'Tools')!
      .click(),
  );
  const control = [...document.querySelectorAll<HTMLInputElement>('[role="switch"]')].find(
    (input) => input.closest('label')?.textContent === 'reMarkable and PDF tools',
  )!;
  expect(control.checked).toBe(false);
  await act(async () => control.click());
  expect(document.querySelector('[aria-label="reMarkable"]')).not.toBeNull();
  await act(async () => root.render(null));
  await render({ initialWorkspace: { ...workspace, workspacePath: '/fictional/other' } });
  expect(document.querySelector('[aria-label="reMarkable"]')).not.toBeNull();
  await act(async () => {
    localStorage.removeItem('notes.paperTools');
    window.dispatchEvent(new StorageEvent('storage', { key: 'notes.paperTools' }));
  });
  expect(document.querySelector('[aria-label="reMarkable"]')).toBeNull();
});

test('iPhone setup keeps the folder and name on cancellation and only creates on confirmation', async () => {
  stubPhone();
  const pick = vi
    .fn()
    .mockResolvedValueOnce({
      canceled: false,
      paths: ['Packing.md'],
      storage: 'local',
      workspacePath: 'id/Weekend',
    })
    .mockResolvedValueOnce({ canceled: true });
  window.meetings!.chooseWorkspace = pick;
  const choose = vi.fn().mockResolvedValue(undefined);
  await act(async () => root.render(<Setup choose={choose} error={null} pending={false} />));
  await press('Continue');
  await act(async () =>
    document.querySelectorAll<HTMLButtonElement>('.setupGroup button')[1]!.click(),
  );
  expect(pick).toHaveBeenCalledWith({ cloud: false, pick: true });
  expect(document.querySelector('.setupGroup small')?.textContent).toBe('On My iPhone');
  const input = document.querySelector<HTMLInputElement>('.workspaceName input')!;
  expect(input.value).toBe('Weekend');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Trips');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Change');
  await act(async () => document.querySelector<HTMLButtonElement>('.setupGroup button')!.click());
  expect(pick).toHaveBeenLastCalledWith({ cloud: true, pick: true });
  expect(document.querySelector<HTMLInputElement>('.workspaceName input')?.value).toBe('Trips');
  expect(choose).not.toHaveBeenCalled();
  await press('Create workspace');
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    { confirm: true },
    expect.objectContaining({ name: 'Trips', organized: false, tools: [] }),
  );
});

test('iPad reviews moves explicitly and never reuses a plan for another folder', async () => {
  stubPhone();
  window.meetings!.isIPad = true;
  window.meetings!.chooseWorkspace = vi
    .fn()
    .mockResolvedValueOnce({
      canceled: false,
      paths: ['Planning.md', 'Draft.md'],
      storage: 'cloud',
      workspacePath: 'id/Work',
    })
    .mockResolvedValueOnce({
      canceled: false,
      paths: ['Planning.md'],
      storage: 'local',
      workspacePath: 'id/Home',
    });
  const choose = vi.fn().mockResolvedValue(undefined);
  await act(async () => root.render(<Setup choose={choose} error={null} pending={false} />));
  await press('Use all');
  expect(document.body.textContent).toContain('On My iPad');
  await act(async () => document.querySelector<HTMLButtonElement>('.setupGroup button')!.click());
  await act(async () => document.querySelector<HTMLInputElement>('[role="switch"]')!.click());
  await press('Review folders');
  const select = document.querySelector<HTMLSelectElement>(
    'select[aria-label="Move Planning.md"]',
  )!;
  expect(select.value).toBe('');
  await act(async () => {
    select.value = 'meetings';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(choose).not.toHaveBeenCalled();
  await press('Move 1 file and create');
  expect(choose).toHaveBeenCalledExactlyOnceWith(
    {
      confirm: true,
      plan: {
        directories: ['docs', 'meetings', 'people', 'interviews', 'reports'],
        moves: [{ directory: 'meetings', path: 'Planning.md' }],
      },
    },
    expect.objectContaining({
      organized: true,
      tools: ['Meetings', 'Interviews', 'Direct reports'],
    }),
  );
  await press('Back');
  await press('Change');
  await act(async () =>
    document.querySelectorAll<HTMLButtonElement>('.setupGroup button')[1]!.click(),
  );
  await press('Create workspace');
  expect(choose).toHaveBeenLastCalledWith(
    { confirm: true },
    expect.objectContaining({ name: 'Home', organized: false }),
  );
});

test('setup lets people choose tools independently or start with all of them', async () => {
  await render({ initialWorkspace: { ...workspace, documents: [], workspacePath: null } });
  const setup = document.querySelector('.introbox')!;
  const click = async (text: string) => {
    const button = [...setup.querySelectorAll('button')].find((item) =>
      item.textContent?.includes(text),
    );
    await act(async () => button!.click());
  };
  const selected = () =>
    [...setup.querySelectorAll('.setup[aria-pressed="true"] .kit strong')].map(
      (item) => item.textContent,
    );
  expect(setup.querySelector('[role="switch"]')).toBeNull();
  expect(selected()).toEqual(['Notes']);
  await click('Continue with just notes');
  await click('Back');
  await click('Interviews');
  await click('Direct reports');
  await click('Interviews');
  expect(selected()).toEqual(['Notes', 'Direct reports']);
  await click('Continue with notes and direct reports');
  await click('Back');
  expect(selected()).toEqual(['Notes', 'Direct reports']);
  await click('Continue with all');
  await click('Back');
  expect(selected()).toEqual(['Notes', 'Meetings', 'Interviews', 'Direct reports']);
});

test('a cloud placeholder cannot be edited as an empty note and opens once downloaded', async () => {
  const cloud = vi.fn(async () => ({ cloud: true, missing: true }));
  vi.stubGlobal('meetings', {
    cloud,
    onChooseWorkspaceRequested: vi.fn(),
    onCloseBlocked: vi.fn(),
  });
  try {
    const note = workspace.documents[0]!;
    await render({
      initialWorkspace: { ...workspace, documents: [{ ...note, content: '', hash: 'cloud-only' }] },
    });
    expect(document.querySelector('[data-editor-path]')).toBeNull();
    const download = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Download',
    )!;
    await act(async () => download.click());
    expect(cloud).toHaveBeenCalledWith(note.path, 'download');
    const notify = vi.mocked(subscribeToDocumentChanges).mock.calls.at(-1)![0];
    await act(async () => notify({ deleted: false, document: note, path: note.path }));
    expect(document.querySelector('[data-editor-path]')?.textContent).toBe(note.content);
    await act(async () =>
      notify({
        deleted: false,
        document: { ...note, content: '', hash: 'cloud-only' },
        path: note.path,
      }),
    );
    expect(applyExternalChange).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
