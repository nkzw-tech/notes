// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vite-plus/test';
import {
  PersistentMarkdownEditor,
  type MarkdownDocument,
  type PersistentMarkdownEditorHandle,
  type EditorMode,
} from './PersistentMarkdownEditor.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5sAAAAASUVORK5CYII=';
const file = new File(['test'], 'Train.png', { type: 'image/png' });

async function mount(
  mode: EditorMode,
  content: string,
  cleanup: (fn: () => Promise<void>) => void,
) {
  vi.stubGlobal('matchMedia', () => ({
    addEventListener() {},
    matches: false,
    removeEventListener() {},
  }));
  Object.assign(Range.prototype, {
    getBoundingClientRect: () => new DOMRect(),
    getClientRects: () => [],
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const ref = createRef<PersistentMarkdownEditorHandle<MarkdownDocument>>();
  const upload = vi.fn(async (_file: File) => 'assets/train.png');
  const read = vi.fn(async (_href: string) => image);
  const save = vi.fn(async ({ content }: { content: string }) => ({
    document: { content, id: 'Trip.md', version: 'v2' },
    status: 'saved' as const,
  }));
  cleanup(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  await act(async () =>
    root.render(
      <PersistentMarkdownEditor
        adapter={{ save }}
        document={{ content, id: 'Trip.md', version: 'v1' }}
        mode={mode}
        onUploadAsset={upload}
        ref={ref}
        resolveImage={read}
      />,
    ),
  );
  const paste = async () => {
    const event = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
      clipboardData: { files: [file] },
    });
    await act(async () => {
      container.querySelector('.ProseMirror,.cm-content')!.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  };
  return { container, paste, read, ref, save, upload };
}
test.for(['Document', 'Markdown'] as const)(
  'paste in %s saves a link only after the image has been stored',
  async (mode, { onTestFinished }) => {
    const { container, paste, ref, save, upload } = await mount(mode, '', onTestFinished);
    const pending = Promise.withResolvers<string>();
    upload.mockReturnValueOnce(pending.promise);
    await paste();
    expect(ref.current?.getMarkdown()).toBe('');
    await act(async () => pending.resolve('assets/train.png'));
    expect(ref.current?.getMarkdown()).toContain('![Train](assets/train.png)');
    await act(async () => {
      await ref.current?.flush();
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ content: '![Train](assets/train.png)\n' }),
    );
    if (mode === 'Document') {
      expect(container.querySelector('.ideeImage img')?.getAttribute('src')).toBe(image);
    }
  },
);
test('rich image previews never request a remote or file URL and leave Markdown unchanged', async ({
  onTestFinished,
}) => {
  const content =
    '![A](assets/train.png) ![B](https://example.invalid/a.png) ![C](file:///tmp/c.png)';
  const { container, read, ref } = await mount('Document', content, onTestFinished);
  expect(read.mock.calls).toEqual([['assets/train.png']]);
  expect(container.querySelectorAll('.ideeImage img')).toHaveLength(1);
  expect(ref.current?.getMarkdown()).toBe(content);
  await act(async () => container.querySelector<HTMLButtonElement>('.ideeImage button')!.click());
  expect(document.querySelector('[role="dialog"] img')?.getAttribute('src')).toBe(image);
});
test('a failed paste keeps the text intact and offers retry', async ({ onTestFinished }) => {
  const { container, paste, ref, upload } = await mount('Markdown', 'Original', onTestFinished);
  upload.mockRejectedValueOnce(Error('Disk full'));
  await paste();
  expect(ref.current?.getMarkdown()).toBe('Original');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Disk full');
  await act(async () =>
    container.querySelector<HTMLButtonElement>('.noticeActions button')!.click(),
  );
  expect(ref.current?.getMarkdown()).toBe('![Train](assets/train.png)Original');
});

test('navigation flush waits for pending images before saving', async ({ onTestFinished }) => {
  const { paste, ref, save, upload } = await mount('Document', '', onTestFinished);
  const pending = Promise.withResolvers<string>();
  upload.mockReturnValueOnce(pending.promise);
  await paste();
  expect(ref.current?.hasUnsavedChanges()).toBe(true);
  const flush = ref.current!.flush();
  expect(save).not.toHaveBeenCalled();
  await act(async () => {
    pending.resolve('assets/train.png');
    expect(await flush).toBe(true);
  });
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ content: '![Train](assets/train.png)\n' }),
  );
});
test('external captures leave the rich editor selection in place', async ({ onTestFinished }) => {
  const { container, ref } = await mount('Document', 'Paragraph\n', onTestFinished);
  const rich = container.querySelector<HTMLElement & { editor: import('@tiptap/core').Editor }>(
    '.ProseMirror',
  )!.editor;
  await act(async () => {
    rich.commands.setTextSelection({ from: 3, to: 6 });
  });
  await act(async () =>
    ref.current!.applyExternalChange({
      content: 'Paragraph\n\nCapture\n',
      id: 'Trip.md',
      version: 'v2',
    }),
  );
  expect(rich.state.selection.from).toBe(3);
  expect(rich.state.selection.to).toBe(6);
  expect(ref.current!.getVersion?.()).toBe('v2');
});

test('switching selections during an upload keeps the new selection intact and retries without duplicating the asset', async ({
  onTestFinished,
}) => {
  const { container, paste, ref, upload } = await mount('Document', 'Paragraph\n', onTestFinished);
  const rich = container.querySelector<HTMLElement & { editor: import('@tiptap/core').Editor }>(
    '.ProseMirror',
  )!.editor;
  const pending = Promise.withResolvers<string>();
  upload.mockReturnValueOnce(pending.promise);
  await paste();
  await act(async () => {
    rich.commands.setTextSelection({ from: 3, to: 6 });
    pending.resolve('assets/train.png');
  });
  expect(ref.current?.getMarkdown()).toBe('Paragraph\n');
  await act(async () => {
    rich.commands.setTextSelection(1);
    container.querySelector<HTMLButtonElement>('.noticeActions button')!.click();
  });
  expect(upload).toHaveBeenCalledOnce();
  expect(ref.current?.getMarkdown()).toContain('![Train](assets/train.png)Paragraph');
});

test.for(['Document', 'Markdown'] as const)(
  'paste in %s leaves the heading title intact',
  async (mode, { onTestFinished }) => {
    const { paste, ref } = await mount(mode, '# Trip\n', onTestFinished);
    await paste();
    expect(ref.current!.getMarkdown()).toContain('![Train](assets/train.png)\n\n# Trip');
  },
);
