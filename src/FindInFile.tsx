import { closeSearchPanel, openSearchPanel } from '@codemirror/search';
import { Compartment, StateEffect } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { Button, SearchField } from '@nkzw/design';
import { CaretDownIcon } from '@phosphor-icons/react/CaretDown';
import { CaretUpIcon } from '@phosphor-icons/react/CaretUp';
import { useCallback, useEffectEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from './symbols.ts';
import './find.css';

const editors = '.nkzw-markdown-content, .cm-content';
const marks = new Compartment();
type Results = { clear: () => void; count: number; show: (index: number) => void };

// CodeMirror virtualizes long files. Count against its document and decorate only visible text.
function codeResults(view: EditorView, pattern: RegExp): Results {
  const offsets: Array<number> = [];
  const { doc } = view.state;
  const source = doc.toString();
  let length = 0;
  for (const match of source.matchAll(pattern)) {
    offsets.push(match.index);
    length = match[0].length;
  }
  const mark = Decoration.mark({ class: 'findMatch' });
  const active = Decoration.mark({ class: 'findCurrent' });
  return {
    clear() {
      if (view.dom.isConnected && marks.get(view.state)) {
        view.dispatch({ effects: marks.reconfigure([]) });
      }
    },
    count: offsets.length,
    show(index) {
      const from = offsets[index];
      if (from === undefined || !view.dom.isConnected || view.state.doc !== doc) {
        return;
      }
      const visible = EditorView.decorations.of(({ state, visibleRanges }) => {
        const ranges = [];
        if (state.doc !== doc) {
          return Decoration.none;
        }
        for (const range of visibleRanges) {
          let low = 0,
            high = offsets.length;
          while (low < high) {
            const mid = (low + high) >>> 1;
            if (offsets[mid] < range.from) {
              low = mid + 1;
            } else {
              high = mid;
            }
          }
          for (let i = low; i < offsets.length && offsets[i] < range.to; i++) {
            ranges.push((i === index ? active : mark).range(offsets[i], offsets[i] + length));
          }
        }
        return Decoration.set(ranges);
      });
      view.dispatch({
        effects: [
          marks.get(view.state)
            ? marks.reconfigure(visible)
            : StateEffect.appendConfig.of(marks.of(visible)),
          EditorView.scrollIntoView(from, { y: 'center' }),
        ],
        selection: { anchor: from, head: from + length },
      });
    },
  };
}

// Match across inline emphasis and links without inserting markup into the editable DOM.
function proseResults(editor: HTMLElement, pattern: RegExp): Results {
  const ranges: Array<Range> = [];
  for (const block of editor.querySelectorAll('p, h1, h2, h3, h4, h5, h6, pre')) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const nodes: Array<Node> = [];
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push(node);
      text += node.textContent;
    }
    let node = 0,
      base = 0;
    const locate = (offset: number, end: boolean) => {
      while (
        node + 1 < nodes.length &&
        (end
          ? offset > base + nodes[node].textContent!.length
          : offset >= base + nodes[node].textContent!.length)
      ) {
        base += nodes[node++].textContent!.length;
      }
      return [nodes[node], offset - base] as const;
    };
    for (const match of text.matchAll(pattern)) {
      const range = new Range();
      range.setStart(...locate(match.index, false));
      range.setEnd(...locate(match.index + match[0].length, true));
      ranges.push(range);
    }
  }
  const all = new Highlight();
  for (const range of ranges) {
    all.add(range);
  }
  CSS.highlights.set('notes-matches', all);
  return {
    clear() {
      CSS.highlights.delete('notes-matches');
      CSS.highlights.delete('notes-current');
    },
    count: ranges.length,
    show(index) {
      const range = ranges[index];
      if (!range) {
        return;
      }
      const current = new Highlight(range);
      current.priority = 1;
      CSS.highlights.set('notes-current', current);
      const scroller = editor.closest('.document-scroll');
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        const match = range.getBoundingClientRect();
        if (match.top < box.top + 64 || match.bottom > box.bottom - 12) {
          scroller.scrollTop += match.y - box.y - box.height / 2;
        }
      }
    },
  };
}

export function FindInFile({ consume, jump }: { consume?: () => void; jump?: string } = {}) {
  const [target, open] = useState<HTMLElement | null>(null);
  const [query, update] = useState('');
  const [index, choose] = useState(0);
  const [count, total] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<Results | null>(null);
  const last = useRef<HTMLElement | null>(null);
  const move = (by: number) => {
    if (count) {
      const next = (index + by + count) % count;
      choose(next);
      results.current?.show(next);
    }
  };
  const dismiss = useCallback(() => {
    results.current?.clear();
    results.current = null;
    open(null);
  }, []);
  const close = () => {
    dismiss();
    target?.focus({ preventScroll: true });
  };
  const find = (editor: HTMLElement, value: string) => {
    update(value);
    choose(0);
    results.current?.clear();
    results.current = null;
    if (!value) {
      total(0);
      return;
    }
    const pattern = new RegExp(value.replaceAll(/[.*+?^$()|[\]\\]/g, String.raw`\$&`), 'giu');
    const view = EditorView.findFromDOM(editor);
    const found = view ? codeResults(view, pattern) : proseResults(editor, pattern);
    results.current = found;
    total(found.count);
    found.show(0);
  };
  const reveal = useEffectEvent((editor: HTMLElement, value: string) => {
    find(editor, value);
    open(editor);
    consume?.();
  });
  useEffect(() => {
    if (!jump) {
      return;
    }
    // The editor can mount after the palette closes (lazy chunk, disk read).

    const locate = () => {
      const editor = document.querySelector<HTMLElement>(
        '.writing .nkzw-markdown-content, .writing .cm-content',
      );
      if (!editor) {
        return false;
      }
      observer?.disconnect();
      reveal(editor, jump);
      return true;
    };
    const observer = new MutationObserver(locate);
    if (locate()) {
      return;
    }
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer?.disconnect();
  }, [jump]);
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || document.querySelector('[role="dialog"]')) {
      return;
    }
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && key === 'f' && event.shiftKey && target) {
      dismiss();
      return;
    }
    if (mod && key === 'f' && !event.shiftKey) {
      const editor = last.current?.isConnected
        ? last.current
        : (document.querySelector<HTMLElement>('.textPane .cm-content') ??
          document.querySelector<HTMLElement>(editors));
      if (!editor) {
        return;
      }
      const view = EditorView.findFromDOM(editor);
      if (event.altKey && !view) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.altKey && view) {
        dismiss();
        openSearchPanel(view);
        return;
      }
      if (view) {
        closeSearchPanel(view);
      }
      const selection = window.getSelection();
      if (
        editor !== target &&
        selection?.anchorNode &&
        editor.contains(selection.anchorNode) &&
        selection.toString().trim()
      ) {
        find(editor, selection.toString().slice(0, 256));
      } else if (editor !== target) {
        find(editor, query);
      }
      open(editor);
      input.current?.focus();
      input.current?.select();
    } else if (target && (key === 'escape' || (event.metaKey !== event.ctrlKey && key === 'g'))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (key === 'escape') {
        close();
      } else {
        move(event.shiftKey ? -1 : 1);
      }
    }
  });
  useLayoutEffect(
    () => () => {
      results.current?.clear();
    },
    [],
  );
  useEffect(() => {
    const focused = (event: FocusEvent) => {
      const node = event.target as HTMLElement | null;
      if (node?.matches?.(editors)) {
        last.current = node;
      }
    };
    window.addEventListener('focusin', focused);
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('focusin', focused);
      window.removeEventListener('keydown', keydown, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!target) {
      return;
    }
    input.current?.focus();
    input.current?.select();
    target.addEventListener('beforeinput', dismiss);
    return () => target.removeEventListener('beforeinput', dismiss);
  }, [dismiss, target]);
  if (!target) {
    return null;
  }
  return (
    <div aria-label="Find in file" className="findPanel" role="search">
      <SearchField
        label="Find in file"
        onChange={(value) => find(target, value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }
        }}
        ref={input}
        value={query}
      />
      <span aria-live="polite">{query ? (count ? index + 1 + '/' + count : '0/0') : ''}</span>
      <Button
        aria-label="Previous match"
        disabled={!count}
        icon={<CaretUpIcon weight="bold" />}
        iconOnly
        onClick={() => move(-1)}
        title="Previous match"
        variant="quiet"
      />
      <Button
        aria-label="Next match"
        disabled={!count}
        icon={<CaretDownIcon weight="bold" />}
        iconOnly
        onClick={() => move(1)}
        title="Next match"
        variant="quiet"
      />
      <Button
        aria-label="Close search"
        icon={<X weight="bold" />}
        iconOnly
        onClick={close}
        title="Close"
        variant="quiet"
      />
    </div>
  );
}
