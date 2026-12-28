// @vitest-environment jsdom

import { EditorView } from '@codemirror/view';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import { EditorFeedback } from '../editor/EditorNotice.tsx';
import { createMeetingDocument } from './content.ts';
import { RECOVERY_DRAFT_KEY } from './draftRecovery.ts';

const api = vi.hoisted(() => ({
  formatDocument: vi.fn(),
  restoreDocument: vi.fn(),
  saveDocument: vi.fn(),
}));

vi.mock('./documentApi.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./documentApi.ts')>()),
  ...api,
}));

import EditableMarkdown, { type EditableMarkdownHandle } from './EditableMarkdown.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const roots: Array<Root> = [];
const storageValues = new Map<string, string>();
const storage = {
  clear: () => storageValues.clear(),
  getItem: (key: string) => storageValues.get(key) ?? null,
  removeItem: (key: string) => storageValues.delete(key),
  setItem: (key: string, value: string) => storageValues.set(key, value),
};

beforeEach(() => {
  storage.clear();
  // ProseMirror measures the selection after focus changes. jsdom has no range layout.
  Object.assign(Range.prototype, {
    getBoundingClientRect: () => new DOMRect(),
    getClientRects: () => [],
  });
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => null,
  });
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: storage,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({
      addEventListener: vi.fn(),
      matches: false,
      removeEventListener: vi.fn(),
    }),
  });
});

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.replaceChildren();
  storage.clear();
  delete window.meetings;
  vi.clearAllMocks();
});

const modifiedClick = async (element: Element, options: MouseEventInit) => {
  const event = { bubbles: true, cancelable: true, ...options };
  await act(async () => {
    const down = new MouseEvent('mousedown', event);
    element.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    element.dispatchEvent(new MouseEvent('click', event));
  });
};

describe('EditableMarkdown blank space', () => {
  const renderEditor = async (content = 'First paragraph\n\nLast paragraph\n') => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () =>
      root.render(
        <EditableMarkdown
          document={createMeetingDocument({
            content,
            hash: 'disk-hash',
            mtimeMs: 1,
            path: 'docs/example.md',
          })}
          onLocalChange={vi.fn()}
          onNavigate={vi.fn()}
          onStatusChange={vi.fn()}
          onStoredChange={vi.fn()}
          resolveLink={() => null}
        />,
      ),
    );
    const editor = container.querySelector<HTMLElement>('.nkzw-markdown-content')!;
    vi.spyOn(editor, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 20, 400, 200));
    return { editor, scroll: container.querySelector<HTMLElement>('.document-scroll')! };
  };

  test('modified clicks follow links once in both panes and never select a paragraph', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    const onNavigate = vi.fn();
    const resolveLink = vi.fn(async () => 'docs/trip.md');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const content = 'Read [the **plan**](trip.md) or [the website](https://example.org/).\n';
    await act(async () =>
      root.render(
        <EditableMarkdown
          document={createMeetingDocument({
            content,
            hash: 'hash',
            mtimeMs: 1,
            path: 'docs/start.md',
          })}
          mode="Split"
          onLocalChange={vi.fn()}
          onNavigate={onNavigate}
          onStatusChange={vi.fn()}
          onStoredChange={vi.fn()}
          resolveLink={resolveLink}
        />,
      ),
    );
    const prose = container.querySelector('.nkzw-markdown-content')!;
    const source = container.querySelector<HTMLElement>('.cm-content')!;
    const view = EditorView.findFromDOM(source)!;
    const pos = vi.spyOn(view, 'posAtCoords');
    vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect());
    try {
      await modifiedClick(prose.querySelector('p')!, { metaKey: true });
      expect(prose.querySelector('.ProseMirror-selectednode')).toBeNull();
      await modifiedClick(prose.querySelector('strong')!, { metaKey: true });
      await modifiedClick(prose.querySelectorAll('a')[1], { metaKey: true });
      expect(open).toHaveBeenCalledExactlyOnceWith(
        'https://example.org/',
        '_blank',
        'noopener,noreferrer',
      );
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith('docs/trip.md');
      for (const label of ['plan', 'trip.md', 'website']) {
        pos.mockReturnValue(content.indexOf(label) + 1);
        await modifiedClick(source, { ctrlKey: true });
      }
      expect(resolveLink.mock.calls).toEqual([['trip.md'], ['trip.md'], ['trip.md']]);
      expect(onNavigate).toHaveBeenCalledTimes(3);
      expect(open).toHaveBeenCalledTimes(2);
      expect(api.saveDocument).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });

  test('keeps the selected heading through smooth jumps until manual scrolling resumes', async () => {
    const { editor, scroll } = await renderEditor('# Trip\n\n## Port\n\n## Bridge\n\n## Return\n');
    await act(async () => {
      await new Promise(requestAnimationFrame);
    });
    Object.defineProperties(scroll, {
      clientHeight: { value: 400 },
      scrollHeight: { value: 1400 },
    });
    scroll.scrollTo = vi.fn();
    editor.querySelectorAll('h1,h2').forEach((heading, i) => {
      vi.spyOn(heading, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, 16 + i * 400 - scroll.scrollTop, 400, 28),
      );
    });
    const links = document.querySelectorAll<HTMLButtonElement>('.nkzw-contents-list button');
    const move = async (top: number, active: string) => {
      await act(async () => {
        scroll.scrollTop = top;
        scroll.dispatchEvent(new Event('scroll'));
      });
      expect(document.querySelector('.nkzw-contents-list [aria-current]')?.textContent).toBe(
        active,
      );
    };
    await act(async () => links[3].click());
    await move(450, 'Return');
    await act(async () => links[0].click());
    await move(420, 'Trip');
    await move(0, 'Trip');
    await move(450, 'Port');

    await act(async () => links[3].click());
    await move(510, 'Return');
    scroll.dispatchEvent(new Event('wheel'));
    await move(400, 'Port');
  });

  test.each(['First paragraph\n\nLast paragraph\n', ''])(
    'allows native selection to start anywhere on the canvas without editing: %j',
    async (content) => {
      const { editor, scroll } = await renderEditor(content);
      for (const [clientX, clientY] of [
        [100, 5],
        [5, 100],
        [450, 100],
        [100, 250],
      ]) {
        for (const target of [scroll, editor]) {
          const down = new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
          });
          await act(async () => target.dispatchEvent(down));
          expect(down.defaultPrevented).toBe(false);
        }
      }
      expect(api.saveDocument).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(RECOVERY_DRAFT_KEY)).toBeNull();
    },
  );

  test('leaves text clicks, context clicks, and read-only documents alone', async () => {
    const { editor, scroll } = await renderEditor();
    for (const [target, options] of [
      [editor.firstElementChild!, { clientY: 250 }],
      [scroll, { button: 2, clientY: 250 }],
      [scroll, { clientY: 250, ctrlKey: true }],
    ] satisfies Array<[Element, MouseEventInit]>) {
      const click = new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...options });
      await act(async () => target.dispatchEvent(click));
      expect(click.defaultPrevented).toBe(false);
    }
    editor.setAttribute('contenteditable', 'false');
    const click = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      clientY: 250,
    });
    await act(async () => scroll.dispatchEvent(click));
    expect(click.defaultPrevented).toBe(false);
  });
});

describe('EditableMarkdown recovery integration', () => {
  test('recovers an interrupted session once and saves against its original disk version', async () => {
    const ref = createRef<EditableMarkdownHandle>();
    const diskDocument = {
      content: 'Saved disk text\n',
      hash: 'disk-hash',
      mtimeMs: 1,
      path: 'docs/example.md',
    };
    window.localStorage.setItem(
      RECOVERY_DRAFT_KEY,
      JSON.stringify({
        baseHash: diskDocument.hash,
        content: 'Text from the interrupted session',
        path: diskDocument.path,
        updatedAt: 123,
      }),
    );
    api.saveDocument.mockImplementation(async ({ content }) => ({
      ...diskDocument,
      content,
      hash: 'recovered-hash',
    }));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () =>
      root.render(
        <EditableMarkdown
          document={createMeetingDocument(diskDocument)}
          onLocalChange={vi.fn()}
          onNavigate={vi.fn()}
          onStatusChange={vi.fn()}
          onStoredChange={vi.fn()}
          ref={ref}
          resolveLink={() => null}
        />,
      ),
    );
    expect(api.saveDocument).toHaveBeenCalledExactlyOnceWith({
      baseHash: 'disk-hash',
      content: 'Text from the interrupted session\n',
      keepalive: false,
      path: diskDocument.path,
    });
    expect(container.querySelector('[data-kind="conflict"]')).toBeNull();
    expect(container.querySelector('.nkzw-markdown-content')?.textContent).toBe(
      'Text from the interrupted session',
    );
    expect(ref.current!.hasUnsavedChanges()).toBe(false);
    expect(window.localStorage.getItem(RECOVERY_DRAFT_KEY)).toBeNull();
  });

  test('locks the disk copy until a conflicting recovered draft is resolved', async () => {
    window.meetings = { readyToClose: vi.fn() } as unknown as Window['meetings'];
    const ref = createRef<EditableMarkdownHandle>();
    const path = 'docs/todo.md';
    const diskDocument = {
      content: 'Changed on disk\n',
      hash: 'disk-hash',
      mtimeMs: 2,
      path,
    };
    window.localStorage.setItem(
      RECOVERY_DRAFT_KEY,
      JSON.stringify({
        baseHash: 'old-hash',
        content: 'Recovered unsaved text',
        path,
        updatedAt: 123,
      }),
    );
    api.saveDocument.mockImplementation(async ({ content }) => ({
      ...diskDocument,
      content,
      hash: 'recovered-hash',
    }));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        <EditableMarkdown
          document={createMeetingDocument(diskDocument)}
          onLocalChange={vi.fn()}
          onNavigate={vi.fn()}
          onStatusChange={vi.fn()}
          onStoredChange={vi.fn()}
          ref={ref}
          resolveLink={() => null}
        />,
      );
    });

    expect(container.textContent).toContain('Unsaved text from the previous session was recovered');
    expect(container.querySelector('.nkzw-markdown-content')?.getAttribute('contenteditable')).toBe(
      'false',
    );

    const closeEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closeEvent);
    expect(closeEvent.defaultPrevented).toBe(true);
    await expect(ref.current!.flush()).resolves.toBe(false);
    expect(ref.current!.hasUnsavedChanges()).toBe(true);
    await act(async () => {
      ref.current!.applyExternalChange({
        ...diskDocument,
        content: 'Another window saved\n',
        hash: 'peer-hash',
      });
    });
    expect(window.localStorage.getItem(RECOVERY_DRAFT_KEY)).toContain('Recovered unsaved text');

    const restoreButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Restore recovered text',
    );
    await act(async () => restoreButton?.click());
    await vi.waitFor(() =>
      expect(api.saveDocument).toHaveBeenCalledWith(
        expect.objectContaining({ content: 'Recovered unsaved text\n' }),
      ),
    );
    expect(window.localStorage.getItem(RECOVERY_DRAFT_KEY)).toBeNull();
  });
});

test('failed saves leave the editor in place and keep retry pending until the write completes', async () => {
  const ref = createRef<EditableMarkdownHandle>();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const file = { content: 'Garden\n', hash: 'before', mtimeMs: 1, path: 'garden.md' };
  const write = Promise.withResolvers<typeof file>();
  api.saveDocument.mockRejectedValueOnce(new Error('Offline')).mockReturnValueOnce(write.promise);
  await act(async () =>
    root.render(
      <EditorFeedback>
        <EditableMarkdown
          document={createMeetingDocument(file)}
          onLocalChange={vi.fn()}
          onNavigate={vi.fn()}
          onStatusChange={vi.fn()}
          onStoredChange={vi.fn()}
          ref={ref}
          resolveLink={() => null}
        />
      </EditorFeedback>,
    ),
  );
  const editor = container.querySelector('.nkzw-markdown-content');
  await act(async () => {
    await ref.current!.append('New seedlings');
  });
  const alert = container.querySelector('.editorMessages [role="alert"]')!;
  expect(alert.textContent).toContain('Offline');
  expect(container.querySelector('.document-scroll [role="alert"]')).toBeNull();
  const retry = alert.querySelector('button')!;
  await act(async () => retry.click());
  expect(retry.disabled).toBe(true);
  expect(retry.getAttribute('aria-busy')).toBe('true');
  expect(retry.isConnected).toBe(true);
  expect(ref.current!.hasUnsavedChanges()).toBe(true);
  await act(async () =>
    write.resolve({
      ...file,
      content: api.saveDocument.mock.calls.at(-1)![0].content,
      hash: 'after',
    }),
  );
  expect(alert.isConnected).toBe(false);
  expect(container.querySelector('.nkzw-markdown-content')).toBe(editor);
  expect(ref.current!.hasUnsavedChanges()).toBe(false);
  expect(api.saveDocument).toHaveBeenCalledTimes(2);
});

test('one outline follows the visible Markdown editor and ignores fenced headings', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const file = createMeetingDocument({
    content:
      '# Trip\n\n~~~md\n## Hidden\n~~~\n\n## **Lunch** at [the port](https://example.org)\n\nReturn\n------\n',
    hash: 'trip',
    mtimeMs: 1,
    path: 'trip.md',
  });
  const show = (mode: 'Document' | 'Markdown' | 'Split', enabled = true) =>
    act(async () =>
      root.render(
        <EditableMarkdown
          document={file}
          mode={mode}
          onLocalChange={vi.fn()}
          onNavigate={vi.fn()}
          onStatusChange={vi.fn()}
          onStoredChange={vi.fn()}
          resolveLink={() => null}
          tableOfContents={enabled}
        />,
      ),
    );
  const labels = () =>
    [...container.querySelectorAll('.nkzw-contents-list button')].map((item) => item.textContent);
  for (const mode of ['Document', 'Markdown', 'Split'] as const) {
    await show(mode);
    await act(async () => {
      await new Promise(requestAnimationFrame);
    });
    expect(labels(), mode).toEqual(['Trip', 'Lunch at the port', 'Return']);
  }
  const editor = container.querySelector('.cm-content');
  await show('Split', false);
  expect(labels()).toEqual([]);
  expect(container.querySelector('.cm-content')).toBe(editor);
  expect(api.saveDocument).not.toHaveBeenCalled();
});
