// @vitest-environment jsdom

import { Editor } from '@tiptap/core';
import { expect, test } from 'vite-plus/test';
import {
  markdownExtensions,
  parseEditorMarkdown,
  serializeEditorMarkdown,
} from './editorMarkdown.ts';

test('editing a note retains its Markdown structures and literal source', () => {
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
  const editor = new Editor({
    content: parseEditorMarkdown(markdown),
    extensions: markdownExtensions,
  });
  try {
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe('./another.md');
    expect(editor.view.dom.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(editor.view.dom.querySelector('td br')).toBeTruthy();
    expect(editor.view.dom.querySelector('blockquote .markdown-source')?.textContent).toBe(
      '<!-- A comment\non two lines -->',
    );
    editor.view.dispatch(editor.state.tr.insertText('Updated ', 1));
    const saved = serializeEditorMarkdown(editor.getJSON());
    expect(saved.startsWith('# Updated Example note\n')).toBe(true);
    expect(saved).toContain('> <!-- A comment\n> on two lines -->');
    expect(saved).toContain('\n\n>\n\n');
    expect(saved).toContain('```ts title="Example"');
    expect(saved).toContain('[^example]: A fictional reference.');
    const reopened = editor.schema.nodeFromJSON(parseEditorMarkdown(saved));
    // Tiptap adds an empty paragraph as a typing target after the final atom.
    const last = editor.state.doc.lastChild!;
    const withoutTypingTarget = editor.state.doc.copy(
      editor.state.doc.content.cut(0, editor.state.doc.content.size - last.nodeSize),
    );
    expect(reopened.eq(withoutTypingTarget)).toBe(true);
  } finally {
    editor.destroy();
  }
});

test('Markdown link input keeps the label and target', () => {
  const editor = new Editor({
    content: parseEditorMarkdown('[Another note](./another.md'),
    extensions: markdownExtensions,
  });
  try {
    const end = editor.state.doc.content.size - 1;
    expect(
      editor.view.someProp('handleTextInput', (handler) =>
        handler(editor.view, end, end, ')', () => editor.state.tr.insertText(')', end)),
      ),
    ).toBe(true);
    expect(editor.view.dom.querySelector('a')?.textContent).toBe('Another note');
    expect(serializeEditorMarkdown(editor.getJSON())).toBe('[Another note](./another.md)');
  } finally {
    editor.destroy();
  }
});
