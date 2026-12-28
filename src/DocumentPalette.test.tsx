// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { createMeetingDocument } from './content.ts';
import { DocumentPalette } from './DocumentPalette.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const roots: Array<Root> = [];
const dialog = () => document.querySelector('[role="dialog"].document-palette')!;

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('DocumentPalette creation flow', () => {
  test.each([true, false])(
    'chooses a type and submits the entered name (active document: %s)',
    async (hasActiveDocument) => {
      const onClose = vi.fn();
      const onCreate = vi.fn().mockResolvedValue(undefined);
      const container = document.createElement('div');
      document.body.append(container);
      const root = createRoot(container);
      roots.push(root);

      await act(async () => {
        root.render(
          <DocumentPalette
            activeDocument={
              hasActiveDocument
                ? createMeetingDocument({
                    content: '# ToDo\n',
                    hash: 'todo',
                    mtimeMs: 1,
                    path: 'docs/todo.md',
                  })
                : undefined
            }
            documents={[
              createMeetingDocument({
                content: '# ToDo\n',
                hash: 'todo',
                mtimeMs: 1,
                path: 'docs/todo.md',
              }),
            ]}
            onClose={onClose}
            onCompleteInterview={vi.fn()}
            onCreate={onCreate}
            onDeleteDocument={vi.fn()}
            onNavigate={vi.fn()}
          />,
        );
      });

      const findButton = (label: string) =>
        [...dialog().querySelectorAll('button')].find((button) =>
          button.textContent?.includes(label),
        );

      await act(async () => findButton('Create document')?.click());
      expect(dialog().textContent).toContain('Regular doc');
      expect(dialog().textContent).toContain('Interview');
      expect(dialog().textContent).toContain('Report');
      expect(dialog().textContent).toContain('Person');

      await act(async () => findButton('Interview')?.click());
      const input = dialog().querySelector('input')!;
      await act(async () => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setValue?.call(input, 'Ada Example');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });

      await act(async () => findButton('Create “Ada Example”')?.click());
      expect(onCreate).toHaveBeenCalledWith({
        kind: 'interview',
        title: 'Ada Example',
      });
      expect(onClose).toHaveBeenCalledOnce();
    },
  );

  test('offers interview completion only for the active interview and confirms deletion', async () => {
    const onCompleteInterview = vi.fn().mockResolvedValue(undefined);
    const interview = createMeetingDocument({
      content: '# 15. Candidate Name\n',
      hash: 'candidate',
      mtimeMs: 1,
      path: 'interviews/15-candidate-name.md',
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        <DocumentPalette
          activeDocument={interview}
          documents={[interview]}
          onClose={vi.fn()}
          onCompleteInterview={onCompleteInterview}
          onCreate={vi.fn()}
          onDeleteDocument={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
    });

    const findCompleteButton = () =>
      [...dialog().querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Complete Interview'),
      );
    await act(async () => findCompleteButton()?.click());
    expect(dialog().textContent).toContain('Permanently delete interviews/15-candidate-name.md');

    await act(async () => findCompleteButton()?.click());
    expect(onCompleteInterview).toHaveBeenCalledWith('interviews/15-candidate-name.md');
  });

  test('offers document deletion and requires a confirmation step', async () => {
    const onClose = vi.fn();
    const onDeleteDocument = vi.fn().mockResolvedValue(undefined);
    const activeDocument = createMeetingDocument({
      content: '# Design Notes\n',
      hash: 'design-notes',
      mtimeMs: 1,
      path: 'docs/design-notes.md',
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        <DocumentPalette
          activeDocument={activeDocument}
          documents={[activeDocument]}
          onClose={onClose}
          onCompleteInterview={vi.fn()}
          onCreate={vi.fn()}
          onDeleteDocument={onDeleteDocument}
          onNavigate={vi.fn()}
        />,
      );
    });

    const findDeleteButton = () =>
      [...dialog().querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Delete document'),
      );

    await act(async () => findDeleteButton()?.click());
    expect(dialog().textContent).toContain('Permanently delete docs/design-notes.md');
    expect(onDeleteDocument).not.toHaveBeenCalled();

    await act(async () => findDeleteButton()?.click());
    expect(onDeleteDocument).toHaveBeenCalledWith('docs/design-notes.md');
    expect(onClose).toHaveBeenCalledOnce();
  });
});

test.each([true, false])(
  'opens a highlighted body match even with over 100 matching paths (files only %s)',
  async (filesOnly) => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    const onNavigate = vi.fn();
    const documents = Array.from({ length: 105 }, (_, i) =>
      createMeetingDocument({ content: '', hash: 'v1', mtimeMs: i, path: 'maps/map-' + i + '.md' }),
    );
    documents.push(
      createMeetingDocument({
        content: '# Harbor\n\nFind the Map by the creek.',
        hash: 'v2',
        mtimeMs: 108,
        path: 'Trips.md',
      }),
    );
    await act(async () =>
      root.render(
        <DocumentPalette
          activeDocument={undefined}
          documents={documents}
          filesOnly={filesOnly}
          onClose={vi.fn()}
          onCompleteInterview={vi.fn()}
          onCreate={vi.fn()}
          onDeleteDocument={vi.fn()}
          onNavigate={onNavigate}
        />,
      ),
    );
    const input = dialog().querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'map');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const match = dialog().querySelector('mark');
    expect(match?.textContent).toBe('Map');
    expect(match?.parentElement?.textContent).toBe('Find the Map by the creek.');
    await act(async () => match?.closest('button')?.click());
    expect(onNavigate).toHaveBeenCalledWith('Trips.md', 'Map');
  },
);
