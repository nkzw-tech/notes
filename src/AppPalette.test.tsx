// @vitest-environment jsdom

import { act, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { completeInterview, deleteDocument, subscribeToDocumentChanges } from './documentApi.ts';
import { readRecoveryDraft, writeRecoveryDraft } from './draftRecovery.ts';
import type { EditableMarkdownHandle } from './EditableMarkdown.tsx';
import type { WindowAppearance } from './windowAppearance.ts';

const { flush, getMarkdown } = vi.hoisted(() => ({
  flush: vi.fn<() => Promise<boolean>>(),
  getMarkdown: vi.fn<() => string>(),
}));

vi.mock('./EditableMarkdown.tsx', () => ({
  default: function FakeEditor({ ref }: { ref: React.Ref<EditableMarkdownHandle> }) {
    useImperativeHandle(ref, () => ({
      append: async () => true,
      applyExternalChange: vi.fn(),
      flush,
      formatAndSave: vi.fn().mockResolvedValue(true),
      getMarkdown,
      hasUnsavedChanges: () => false,
      restoreDeletedDocument: vi.fn().mockResolvedValue(true),
    }));
    return <textarea aria-label="Editor" />;
  },
}));

vi.mock('./documentApi.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./documentApi.ts')>()),
  completeInterview: vi.fn(),
  deleteDocument: vi.fn(),
  loadWorkspace: vi.fn().mockResolvedValue({
    documents: [
      { content: '# ToDo\n', hash: 'todo', mtimeMs: 1, path: 'docs/agenda.md' },
      { content: '# Design Notes\n', hash: 'design', mtimeMs: 1, path: 'docs/design.md' },
      {
        content: '# 1. Ada Example\n',
        hash: 'interview',
        mtimeMs: 1,
        path: 'interviews/01-ada-example.md',
      },
    ],
    workspacePath: '/fictional/workspace',
  }),
  subscribeToDocumentChanges: vi.fn(),
  subscribeToWorkspaceMetadataChanges: vi.fn(),
}));

import App from './App.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root;

beforeEach(async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  localStorage.setItem(
    'notes.settings:/fictional/workspace',
    JSON.stringify({ organized: true, tools: ['Interviews'] }),
  );
  window.history.replaceState(null, '', '#/docs/agenda.md');
  flush.mockResolvedValue(true);
  getMarkdown.mockReturnValue('# Unsaved *draft*');
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<App />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  delete window.meetings;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const palette = () =>
  document.querySelector('[role="dialog"].document-palette .nkzw-dialog-content');
const paletteInput = () => palette()!.querySelector('input')!;
const press = async (key: string, modifiers: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    ...modifiers,
  });
  await act(async () => {
    (document.activeElement ?? window).dispatchEvent(event);
  });
  // Apollo records the return target before focusing Quick open on the next frame.
  if (event.defaultPrevented && (key === 'k' || key === 'p') && palette()) {
    await vi.waitFor(() => expect(document.activeElement).toBe(paletteInput()), { interval: 5 });
  }
  return event;
};
const search = async (value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      paletteInput(),
      value,
    );
    paletteInput().dispatchEvent(new Event('input', { bubbles: true }));
  });
};

test.each(['metaKey', 'ctrlKey'])(
  '%s+Shift+C copies the live Markdown without saving or changing the selected note',
  async (modifier) => {
    const copyMarkdown = vi.fn(async () => {});
    window.meetings = { copyMarkdown } as unknown as Window['meetings'];
    document.querySelector('textarea')!.focus();
    const shortcut = await press('c', { [modifier]: true, shiftKey: true });
    expect(shortcut.defaultPrevented).toBe(true);
    expect(copyMarkdown).toHaveBeenCalledExactlyOnceWith('# Unsaved *draft*');
    expect(flush).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/docs/agenda.md');

    expect((await press('c', { [modifier]: true })).defaultPrevented).toBe(false);
    expect(copyMarkdown).toHaveBeenCalledTimes(1);

    await press('k', { [modifier]: true });
    expect((await press('c', { [modifier]: true, shiftKey: true })).defaultPrevented).toBe(false);
    expect(copyMarkdown).toHaveBeenCalledTimes(1);
  },
);

test.each(['metaKey', 'ctrlKey'])(
  '%s+P searches only files and saves before switching',
  async (modifier) => {
    document.querySelector('textarea')!.focus();
    expect((await press('p', { [modifier]: true })).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(paletteInput());
    expect(palette()!.querySelectorAll('button')).toHaveLength(3);
    expect(palette()!.textContent).not.toMatch(
      /Create document|Delete document|Complete Interview/,
    );
    expect(palette()!.querySelector('.selected')!.textContent).toContain('ToDo');

    await search('create');
    expect(palette()!.textContent).toBe('No matching documents');
    await press('Enter');
    expect(flush).not.toHaveBeenCalled();

    await search('Design');
    expect(palette()!.querySelectorAll('button')).toHaveLength(1);
    await press('Enter');
    expect(flush).toHaveBeenCalledOnce();
    expect(window.location.hash).toBe('#/docs/design.md');
    expect(palette()).toBeNull();
  },
);

test('Escape restores focus to the editor after Quick open', async () => {
  const editor = document.querySelector('textarea')!;
  editor.focus();
  await press('k', { metaKey: true });
  expect(document.querySelectorAll('.nkzw-backdrop')).toHaveLength(1);
  await press('Escape');
  expect(palette()).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(editor));
});

test('switching shortcuts resets command steps and keeps the full palette available', async () => {
  await press('k', { metaKey: true });
  expect(palette()!.textContent).toContain('Create document');
  expect(palette()!.textContent).toContain('Delete document');
  await press('Enter');
  expect(paletteInput().placeholder).toBe('Choose a document type…');

  await press('p', { metaKey: true });
  expect(palette()!.querySelectorAll('button')).toHaveLength(3);
  expect(palette()!.textContent).not.toContain('Regular doc');
  await search('Design');
  await press('k', { metaKey: true });
  expect(paletteInput().value).toBe('');
  expect(palette()!.textContent).toContain('Create document');
  expect(palette()!.textContent).toContain('Delete document');
  await press('k', { metaKey: true });
  expect(palette()).toBeNull();

  await press('p', { metaKey: true });
  await press('p', { metaKey: true });
  expect(palette()).toBeNull();
  await press('p', { metaKey: true });
  await press('Escape');
  expect(palette()).toBeNull();
});

test('file quick open omits interview completion and ignores modified shortcuts', async () => {
  await act(async () => {
    window.history.replaceState(null, '', '#/interviews/01-ada-example.md');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  for (const modifiers of [
    {},
    { metaKey: true, shiftKey: true },
    { altKey: true, metaKey: true },
  ]) {
    expect((await press('p', modifiers)).defaultPrevented).toBe(false);
    expect(palette()).toBeNull();
  }
  await press('p', { metaKey: true });
  expect(palette()!.querySelectorAll('button')).toHaveLength(3);
  expect(palette()!.textContent).not.toContain('Complete Interview');
  await press('k', { metaKey: true });
  expect(palette()!.textContent).toContain('Complete Interview');
});

const deletionActions = [
  { label: 'Delete document', path: 'docs/design.md', remove: deleteDocument },
  {
    label: 'Complete Interview',
    path: 'interviews/01-ada-example.md',
    remove: completeInterview,
  },
];

const installAppearanceBridge = (clearGlassAvailable = true) => {
  const updateWindowAppearance = vi.fn(async (appearance: WindowAppearance) => appearance);
  Object.defineProperty(window, 'meetings', {
    configurable: true,
    value: { clearGlassAvailable, updateWindowAppearance },
  });
  return updateWindowAppearance;
};

const toggleWindowCommand = async (query: string, active: boolean) => {
  await press('k', { metaKey: true });
  await search(query);
  const button = palette()!.querySelector('button')!;
  expect(button.getAttribute('aria-pressed')).toBe(String(active));
  expect(palette()!.querySelector('input[type="range"], select')).toBeNull();
  await press('Enter');
};

test('Cmd+K offers independent transparency and keep-on-top toggles, without a configuration panel', async () => {
  const update = installAppearanceBridge();
  const editor = document.querySelector('textarea')!;
  editor.classList.add('nkzw-markdown-content');
  editor.setAttribute('contenteditable', 'true');
  expect(document.documentElement.dataset.notesTransparent).toBe('false');
  await toggleWindowCommand('keep window on top', false);
  expect(update).toHaveBeenLastCalledWith({ alwaysOnTop: true, enabled: false });
  expect(document.documentElement.dataset.notesTransparent).toBe('false');
  expect(palette()).toBeNull();
  expect(document.activeElement).toBe(editor);

  await toggleWindowCommand('transparency', false);
  expect(update).toHaveBeenLastCalledWith({ alwaysOnTop: true, enabled: true });
  expect(document.documentElement.dataset.notesTransparent).toBe('true');
  expect(palette()).toBeNull();

  await toggleWindowCommand('transparency', true);
  expect(update).toHaveBeenLastCalledWith({ alwaysOnTop: true, enabled: false });
  expect(document.documentElement.dataset.notesTransparent).toBe('false');
  await toggleWindowCommand('keep window on top', true);
  expect(update).toHaveBeenLastCalledWith({ alwaysOnTop: false, enabled: false });
  expect(flush).not.toHaveBeenCalled();
});

test('Cmd+P omits window toggles and full-palette document navigation accounts for both actions', async () => {
  installAppearanceBridge();
  await press('p', { metaKey: true });
  await search('transparency');
  expect(palette()!.textContent).toBe('No matching documents');
  await search('keep window on top');
  expect(palette()!.textContent).toBe('No matching documents');
  await press('k', { metaKey: true });
  for (let index = 0; index < 5; index++) {
    await press('ArrowDown');
  }
  expect(palette()!.querySelector('.selected')!.textContent).toContain('Design Notes');
  await press('Enter');
  expect(flush).toHaveBeenCalledOnce();
  expect(window.location.hash).toBe('#/docs/design.md');
});

test('keep-on-top is available without glass support', async () => {
  const update = installAppearanceBridge(false);
  await press('k', { metaKey: true });
  await search('transparency');
  expect(palette()!.textContent).toBe('No matching documents');
  await search('keep window on top');
  await press('Enter');
  expect(update).toHaveBeenLastCalledWith({ alwaysOnTop: true, enabled: false });
  expect(document.documentElement.dataset.notesTransparent).toBe('false');
});

test('a failed native toggle keeps the palette open, reports the error, and leaves the appearance unchanged', async () => {
  const update = installAppearanceBridge();
  update.mockRejectedValueOnce(new Error('Window is unavailable.'));
  await press('k', { metaKey: true });
  await search('transparency');
  await press('Enter');
  expect(document.documentElement.dataset.notesTransparent).toBe('false');
  expect(palette()!.querySelector('[role="alert"]')!.textContent).toBe('Window is unavailable.');
  expect(palette()!.querySelector('button')!.getAttribute('aria-pressed')).toBe('false');
  expect(paletteInput().disabled).toBe(false);
});

const startDeletion = async (path: string, label: string) => {
  await act(async () => {
    window.history.replaceState(null, '', `#/${path}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await press('k', { metaKey: true });
  await search(label);
  await press('Enter');
  await press('Enter');
};

test.each(
  deletionActions.flatMap((action) =>
    [true, false, undefined].map((closesWindow) => ({ ...action, closesWindow })),
  ),
)(
  '$label handles a watcher event before deletion resolves (closes: $closesWindow)',
  async ({ closesWindow, label, path, remove }) => {
    const closeWindowIfOthersOpen = vi.fn(async () => {
      expect(readRecoveryDraft()).toBeNull();
      return closesWindow ?? false;
    });
    if (closesWindow !== undefined) {
      Object.defineProperty(window, 'meetings', {
        configurable: true,
        value: { closeWindowIfOthersOpen },
      });
    }
    const pending = Promise.withResolvers<{ path: string }>();
    vi.mocked(remove).mockImplementationOnce(() => pending.promise);
    writeRecoveryDraft({ baseHash: 'old', content: 'Fictional notes', path });
    await startDeletion(path, label);
    expect(flush).toHaveBeenCalledOnce();
    if (remove === deleteDocument) {
      expect(remove).toHaveBeenCalledWith(path, 'design', false);
    } else {
      expect(remove).toHaveBeenCalledWith(path);
    }

    await act(async () => {
      vi.mocked(subscribeToDocumentChanges).mock.calls[0]![0]({ deleted: true, path });
    });
    expect(window.location.hash).toBe(`#/${path}`);
    expect(closeWindowIfOthersOpen).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).toBeNull();

    await act(async () => pending.resolve({ path }));
    expect(readRecoveryDraft()).toBeNull();
    expect(closeWindowIfOthersOpen).toHaveBeenCalledTimes(closesWindow === undefined ? 0 : 1);
    expect(window.location.hash).toBe(closesWindow ? `#/${path}` : '#/docs/agenda.md');
    expect(palette()).toBeNull();
    if (!closesWindow) {
      await act(async () =>
        document.querySelector<HTMLButtonElement>('[data-entry="docs/"]')!.click(),
      );
      expect(
        document.querySelector('.navigation [role=treeitem][aria-selected=true]')!.textContent,
      ).toContain('ToDo');
      expect(document.querySelector('nav')!.textContent).not.toContain(
        path.startsWith('interviews/') ? 'Ada Example' : 'Design Notes',
      );
    }
  },
);

test.each(['save', 'delete'])('a failed %s keeps the document and window open', async (failure) => {
  const closeWindowIfOthersOpen = vi.fn().mockResolvedValue(true);
  Object.defineProperty(window, 'meetings', {
    configurable: true,
    value: { closeWindowIfOthersOpen },
  });
  if (failure === 'save') {
    flush.mockResolvedValueOnce(false);
  } else {
    vi.mocked(deleteDocument).mockRejectedValueOnce(new Error('Deletion failed.'));
  }
  const path = 'docs/design.md';
  writeRecoveryDraft({ baseHash: 'old', content: 'Fictional notes', path });
  await startDeletion(path, 'Delete document');
  expect(closeWindowIfOthersOpen).not.toHaveBeenCalled();
  expect(window.location.hash).toBe(`#/${path}`);
  expect(readRecoveryDraft()?.path).toBe(path);
  expect(palette()!.textContent).toContain(failure === 'save' ? 'save issue' : 'Deletion failed');
});

test.each(['p', 'k'])(
  'Cmd+%s ranks a nested Markdown filename above project path matches',
  async (key) => {
    const preloadText = vi.fn();
    const readText = vi.fn();
    const listTextFiles = vi.fn(async () => ['fate/3.ts', 'lib/formatJSON.ts']);
    window.meetings = {
      listTextFiles,
      onChooseWorkspaceRequested: vi.fn(),
      onCloseBlocked: vi.fn(),
      preloadText,
      project: true,
      readText,
    } as unknown as Window['meetings'];
    const target = 'docs/posts/fate-3.0.md';
    const documents = [
      { content: '# Tasks', hash: 'todo', mtimeMs: 1, path: 'docs/agenda.md' },
      { content: '# Release notes', hash: 'release', mtimeMs: 1, path: target },
    ];
    await act(async () =>
      root.render(
        <App
          initialWorkspace={{
            documents,
            workspacePath: '/fictional/project',
          }}
          key="project"
        />,
      ),
    );
    await press(key, { metaKey: true });
    expect(paletteInput().className).toBe('document-palette-input');
    expect(palette()!.textContent?.includes('Create document')).toBe(key === 'k');
    await search('fmtjs');
    expect(palette()!.querySelector('.selected')?.textContent).toContain('formatJSON.ts');
    expect(preloadText).toHaveBeenLastCalledWith('lib/formatJSON.ts');
    await search('fate 3');
    expect(preloadText).not.toHaveBeenCalledWith(target);
    expect(readText).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    expect(listTextFiles).toHaveBeenCalledTimes(1);
    expect(palette()!.querySelector('.selected strong')?.textContent).toBe('fate-3.0.md');
    expect(palette()!.querySelector('.selected .pathLabel')?.getAttribute('title')).toBe(target);
    await press('Enter');
    expect(window.location.hash).toBe('#/' + target);
    expect(palette()).toBeNull();
    expect(flush).toHaveBeenCalledOnce();
  },
);
