import { readFileSync } from 'node:fs';
// @vitest-environment jsdom
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { MarkdownEditor } from '@nkzw/design-editor';
import { MarkdownSource } from '@nkzw/design-editor/source';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vite-plus/test';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// CodeMirror measures text on the next animation frame. jsdom has no range layout.
Object.assign(Range.prototype, {
  getBoundingClientRect: () => new DOMRect(),
  getClientRects: () => [],
});

test('editing a note retains its Markdown structures and literal source', async () => {
  const markdown = [
    '# Example note',
    '',
    'A **bold and *italic*** phrase, a [local note](./another.md "Example"), and a footnote[^example].',
    '',
    '- An ordinary bullet',
    '- [x] Already done',
    '  - [ ] A nested task',
    '- Another ordinary bullet',
    '',
    '7. An ordered item',
    '',
    '> <!-- A comment',
    '> on two lines -->',
    '',
    '>',
    '',
    '| Name | Status |',
    '| :--- | -----: |',
    '| Example<br>note | `a\\|b` |',
    '',
    '```ts title="Example"',
    'const example = true;',
    '```',
    '',
    'Two lines  ',
    'with a hard break.',
    '',
    '[^example]: A fictional reference.',
  ].join('\n');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  vi.stubGlobal('matchMedia', () => ({
    addEventListener() {},
    matches: false,
    removeEventListener() {},
  }));
  let saved = '';
  try {
    await act(async () =>
      root.render(
        <MarkdownEditor
          onChange={(next) => {
            saved = next;
          }}
          toolbar={false}
          value={markdown}
        />,
      ),
    );
    const dom = document.querySelector('.nkzw-markdown-content')!;
    expect(dom.querySelector('a')?.getAttribute('href')).toBe('./another.md');
    expect(dom.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(dom.querySelector('td br')).toBeTruthy();
    expect(dom.querySelector('blockquote .nkzw-markdown-source')?.textContent).toBe(
      '<!-- A comment\non two lines -->',
    );
    await act(async () => {
      dom.querySelector('h1')!.textContent = 'Updated Example note';
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(saved.startsWith('# Updated Example note\n')).toBe(true);
    expect(saved).toContain('> <!-- A comment\n> on two lines -->');
    expect(saved).toContain('\n\n>\n\n');
    expect(saved).toContain('\u0060\u0060\u0060ts title="Example"');
    expect(saved).toContain('[^example]: A fictional reference.');
    expect(saved).toContain('[local note](./another.md "Example")');
    await act(async () =>
      root.render(<MarkdownEditor key="reopened" toolbar={false} value={saved} />),
    );
    expect(document.querySelector('.nkzw-markdown-content h1')?.textContent).toBe(
      'Updated Example note',
    );
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

test('Markdown source permits italic emphasis in Fira Code and leaves literal text alone', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <>
          <style>{readFileSync(import.meta.dirname + '/styles.css', 'utf8')}</style>
          <MarkdownSource value={'*first* _second_ **bold** `*code*` snake_case_name'} />
        </>,
      ),
    );
    const editor = container.querySelector('.nkzw-markdown-source-editor')!;
    expect(
      [...editor.querySelectorAll('.nkzw-md-emphasis')].map((mark) => mark.textContent),
    ).toEqual(['*first*', '_second_']);
    expect(editor.querySelector('.nkzw-md-strong')?.textContent).toBe('**bold**');
    expect(editor.querySelector('.nkzw-md-code')?.textContent).toBe('`*code*`');
    expect(getComputedStyle(editor).getPropertyValue('font-synthesis')).toContain('style');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test.each([
  ['* One', '\n\n* Two', '* ', '\n\n* Two'],
  ['* One\n\n* Two', '', '* ', ''],
  ['- [x] One', '\n\n- [ ] Two', '- [ ] ', '\n\n- [ ] Two'],
  ['1. One', '\n\n2. Two', '2. ', '\n\n3. Two'],
  ['* One', '', '* ', ''],
])(
  'source continues %j directly below and exits an empty item (suffix %j)',
  async (line, suffix, marker, remaining) => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const before = '# Packing list\n\n' + line;
    try {
      await act(async () => root.render(<MarkdownSource value={before + suffix} />));
      const view = EditorView.findFromDOM(container.querySelector('.cm-content')!)!;
      view.dispatch({ selection: { anchor: before.length } });
      const enter = () =>
        act(() => {
          expect(
            runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Enter' }), 'editor'),
          ).toBe(true);
        });
      await enter();
      expect(view.state.sliceDoc()).toBe(before + '\n' + marker + remaining);
      expect(view.state.selection.main.head).toBe(before.length + 1 + marker.length);
      await enter();
      expect(view.state.sliceDoc()).toBe(before + '\n' + suffix);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  },
);
