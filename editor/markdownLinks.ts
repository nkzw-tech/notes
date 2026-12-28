import { syntaxTree } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { parser } from '@lezer/markdown';
import type { Editor } from '@tiptap/core';
import type { MouseEvent } from 'react';

type Tree = ReturnType<typeof syntaxTree>;
type Node = Tree['topNode'];
type Read = (node: Node) => string;

const unescapeURL = (value: string) =>
  value.replace(/^<(.*)>$/, '$1').replaceAll(/\\([!-/:-@[-`{-~])/g, '$1');

const normalize = (text: string) => text.slice(1, -1).trim().replaceAll(/\s+/g, ' ').toLowerCase();

function reference(tree: Tree, read: Read, label: string) {
  const key = normalize(label);
  let href: string | undefined;
  tree.iterate({
    enter({ name, node }) {
      if (href) {
        return false;
      }
      if (name === 'LinkReference') {
        const id = node.getChild('LinkLabel');
        const url = node.getChild('URL');
        if (id && url && normalize(read(id)) === key) {
          href = unescapeURL(read(url));
        }
      }
    },
  });
  return href;
}

function destination(link: Node, tree: Tree, read: Read) {
  const url = link.getChild('URL');
  if (url) {
    return unescapeURL(read(url));
  }
  const label = link.getChild('LinkLabel');
  const id = label && read(label);
  return reference(tree, read, id && id !== '[]' ? id : read(link).replace(/\[\]$/, ''));
}

function sourceLink(view: EditorView, event: MouseEvent) {
  const { clientX: x, clientY: y } = event;
  const pos = view.posAtCoords({ x, y });
  if (pos == null) {
    return;
  }
  // CodeMirror returns the nearest caret even far beyond the last character.
  const rect = view.coordsAtPos(pos);
  if (!rect || Math.abs(rect.left - x) > view.defaultCharacterWidth * 1.5) {
    return;
  }
  const tree = syntaxTree(view.state);
  const read: Read = ({ from, to }) => view.state.sliceDoc(from, to);
  const side = x < rect.left ? -1 : 1;
  let node: Node | null = tree.resolveInner(pos, side);
  while (node) {
    if (node.name === 'Image') {
      const href = destination(node, tree, read);
      return href ? { image: href } : undefined;
    }
    if (node.name === 'Link' || node.name === 'Autolink') {
      return destination(node, tree, read);
    }
    if (node.name === 'URL' && node.parent?.name !== 'Image') {
      return unescapeURL(read(node));
    }
    node = node.parent;
  }
}

export function markdownLink(event: MouseEvent, markdown: string) {
  const target = event.target as Element;
  const source = target.closest<HTMLElement>('.cm-content');
  if (source) {
    const view = EditorView.findFromDOM(source);
    return view && sourceLink(view, event);
  }
  const anchor = target.closest('a');
  if (anchor) {
    const href = anchor.getAttribute('href');
    if (href) {
      return href;
    }
    // Tiptap deliberately leaves file: out of the DOM. Read just that scheme
    // from the link mark without ever making it a browser navigation target.
    const host = anchor.closest<HTMLElement & { editor?: Editor }>('.ProseMirror');
    const view = host?.editor?.view;
    const mark = view?.state.doc
      .nodeAt(view.posAtDOM(anchor, 0))
      ?.marks.find((m) => m.type.name === 'link');
    const file = mark?.attrs.href;
    if (typeof file === 'string' && /^file:/i.test(file)) {
      return file;
    }
  }
  // Apollo preserves Markdown references as literal inline source in rich text.
  const literal = target.closest('span.nkzw-markdown-source')?.textContent;
  if (literal?.startsWith('[')) {
    const link = parser.parse(literal).topNode.firstChild?.firstChild;
    if (link?.name === 'Link') {
      const label = link.getChild('LinkLabel');
      const id = label && literal.slice(label.from, label.to);
      return reference(
        parser.parse(markdown),
        ({ from, to }) => markdown.slice(from, to),
        id && id !== '[]' ? id : literal.replace(/\[\]$/, ''),
      );
    }
  }
}
