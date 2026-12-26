// @vitest-environment jsdom
import { MarkdownEditor } from '@nkzw/design-editor';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vite-plus/test';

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
