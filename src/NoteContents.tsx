import { ensureSyntaxTree } from '@codemirror/language';
import { Compartment, StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { TableOfContents } from '@nkzw/design';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { EditorMode } from './PersistentMarkdownEditor.tsx';

type Heading = { jump?: () => void; label: string; level: number; top: () => number };
const changes = new Compartment();

// A long source document only mounts the lines near the viewport. Use the editor's
// incremental syntax tree and line map so jumping never changes the selection.
function sourceHeadings(view: EditorView) {
  const { state } = view;
  const tree = ensureSyntaxTree(state, state.doc.length, 5);
  if (!tree) {
    return null;
  }
  const headings: Array<Heading> = [];
  tree.iterate({
    enter(node) {
      if (node.name === 'Document') {
        return;
      }
      const match = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
      if (match) {
        const { from, to } = node;
        let cursor = from;
        let text = '';
        node.node.cursor().iterate((child) => {
          if (
            child.name.endsWith('Mark') ||
            child.name === 'LinkTitle' ||
            (child.name === 'URL' && child.node.parent?.name === 'Link')
          ) {
            text += state.sliceDoc(cursor, child.from);
            cursor = child.to;
            return false;
          }
        });
        const label = (text + state.sliceDoc(cursor, to)).trim().replaceAll(/\s+/g, ' ');
        if (label) {
          headings.push({
            jump: () =>
              view.dispatch({
                effects: EditorView.scrollIntoView(Math.min(from, view.state.doc.length), {
                  y: 'start',
                  yMargin: 16,
                }),
              }),
            label,
            level: Number(match[1]),
            top: () =>
              view.documentTop + view.lineBlockAt(Math.min(from, view.state.doc.length)).top,
          });
        }
      }
      // Skip fenced code, paragraphs, lists and block quotes.
      return false;
    },
  });
  return headings;
}

function documentHeadings(scroll: HTMLElement) {
  const headings: Array<Heading> = [];
  for (const node of scroll.querySelectorAll<HTMLElement>(
    '.nkzw-markdown-content > :is(h1,h2,h3,h4,h5,h6)',
  )) {
    const label = node.textContent?.trim();
    if (label) {
      headings.push({
        label,
        level: Number(node.tagName[1]),
        top: () => node.getBoundingClientRect().top,
      });
    }
  }
  return headings;
}

export function NoteContents({
  mode,
  scroll,
}: {
  mode: EditorMode;
  scroll: RefObject<HTMLDivElement | null>;
}) {
  const [items, setItems] = useState<Array<{ id: string; label: string; level: number }>>([]);
  const [active, setActive] = useState('0');
  const headings = useRef<Array<Heading>>([]);
  // Several headings can share the last possible scroll position.
  const destination = useRef<string | null>(null);

  const pendingTop = useRef<number | null>(null);

  useLayoutEffect(() => {
    destination.current = null;
    pendingTop.current = null;
    const pane = scroll.current!;
    const source = mode === 'Markdown' && pane.querySelector<HTMLElement>('.cm-content');
    const view = source ? EditorView.findFromDOM(source) : null;
    let frame = 0;

    function track() {
      const entries = headings.current;
      if (entries.length < 2) {
        return;
      }
      // A smooth jump crosses other headings. Only the chosen heading owns the dot.
      if (pendingTop.current !== null) {
        if (Math.abs(pane.scrollTop - pendingTop.current) <= 1) {
          pendingTop.current = null;
        }
        return;
      }
      const end = pane.scrollHeight - pane.clientHeight;
      if (
        destination.current !== null &&
        pane.scrollTop >= end - 10 &&
        entries[Number(destination.current)]?.top() >= pane.getBoundingClientRect().top
      ) {
        setActive(destination.current);
        return;
      }
      if (end > 10 && pane.scrollTop >= end - 10) {
        setActive(String(entries.length - 1));
        return;
      }
      const line = pane.getBoundingClientRect().top + Math.min(48, pane.clientHeight * 0.2);
      let lo = 0,
        hi = entries.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1;
        if (entries[mid].top() <= line) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      setActive(String(lo));
    }

    function schedule() {
      if (!frame) {
        frame = requestAnimationFrame(scan);
      }
    }
    function scan() {
      frame = 0;
      const next = view ? sourceHeadings(view) : documentHeadings(pane);
      if (!next) {
        schedule();
        return;
      }
      headings.current = next;
      setItems((previous) =>
        previous.length === next.length &&
        next.every(
          ({ label, level }, i) => label === previous[i].label && level === previous[i].level,
        )
          ? previous
          : next.map(({ label, level }, i) => ({ id: String(i), label, level })),
      );
      track();
    }
    const observer = new MutationObserver(schedule);
    if (view) {
      const listener = EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          schedule();
        }
      });
      view.dispatch({
        effects: changes.get(view.state)
          ? changes.reconfigure(listener)
          : StateEffect.appendConfig.of(changes.of(listener)),
      });
    } else {
      // Both panes share one scroll container in Split. Follow the rendered headings.
      observer.observe(pane.querySelector('.nkzw-markdown-editor') ?? pane, {
        characterData: true,
        childList: true,
        subtree: true,
      });
    }
    const resize = new ResizeObserver(track);
    resize.observe(pane);
    const writing = pane.querySelector('.writing');
    if (writing) {
      resize.observe(writing);
    }
    function finishJump() {
      pendingTop.current = null;
    }
    function resume() {
      finishJump();
      destination.current = null;
    }
    const manual = ['wheel', 'pointerdown', 'keydown'];
    for (const event of manual) {
      pane.addEventListener(event, resume, { passive: true });
    }
    pane.addEventListener('scroll', track, { passive: true });
    pane.addEventListener('scrollend', finishJump);
    scan();
    return () => {
      if (view?.dom.isConnected && changes.get(view.state)) {
        view.dispatch({ effects: changes.reconfigure([]) });
      }
      observer.disconnect();
      resize.disconnect();
      for (const event of manual) {
        pane.removeEventListener(event, resume);
      }
      pane.removeEventListener('scroll', track);
      pane.removeEventListener('scrollend', finishJump);
      cancelAnimationFrame(frame);
    };
  }, [mode, scroll]);

  return (
    <TableOfContents
      items={items}
      label="Table of contents"
      onChange={(id) => {
        const pane = scroll.current!;
        const entry = headings.current[Number(id)];
        if (entry) {
          destination.current = id;
          setActive(id);
          if (entry.jump) {
            entry.jump();
            return;
          }
          const top = Math.max(
            0,
            Math.min(
              pane.scrollHeight - pane.clientHeight,
              pane.scrollTop + entry.top() - pane.getBoundingClientRect().top - 16,
            ),
          );
          const instant = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          pendingTop.current = instant || top === pane.scrollTop ? null : top;
          pane.scrollTo({ behavior: instant ? 'instant' : 'smooth', top });
        }
      }}
      value={active}
    />
  );
}
