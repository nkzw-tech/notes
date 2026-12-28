import { Button, SearchField } from '@nkzw/design';
import { MarkdownEditor, type MarkdownEditorHandle } from '@nkzw/design-editor';
import { MarkdownSource } from '@nkzw/design-editor/source';
import { Path } from '@nkzw/design/path';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/ArrowSquareOut';
import { CaretDownIcon } from '@phosphor-icons/react/CaretDown';
import { ImageSquareIcon } from '@phosphor-icons/react/ImageSquare';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ClipboardEvent,
} from 'react';
import { destination as editorDestination } from '../editor/MarkdownImages.tsx';
import {
  dataURL,
  draftKey,
  message,
  type CaptureAPI,
  type Draft,
  type Mode,
  type Note,
  type Workspace,
} from './captureDraft.ts';
import { imageStore } from './imageStore.ts';
import { basename, fuzzyMatcher } from './paletteSearch.ts';
import { CaretLeft, Check, FileText, Plus, X } from './symbols.ts';
import './capture.css';

function Destination({
  api,
  back,
  choose,
  draft,
  name,
  prepend,
}: {
  api: CaptureAPI;
  back: () => void;
  choose: (note?: Note) => void;
  draft: Draft;
  name: string;
  prepend: boolean;
}) {
  const [notes, list] = useState<Array<Note>>();
  const [error, warn] = useState('');
  const [query, search] = useState('');
  const searching = useRef(false);
  const [index, highlight] = useState(0);
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    void api.list().then(
      (files) => {
        if (active) {
          list(files);
          highlight(
            searching.current
              ? 0
              : Math.max(
                  0,
                  files.findIndex((file) => file.path === draft.path),
                ),
          );
        }
      },
      (error) => {
        if (active) {
          warn(message(error));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [api, draft.path]);
  const score = fuzzyMatcher(query);
  const filtered = query.trim()
    ? notes
        ?.filter((note) => Number.isFinite(score(note.path)))
        .sort((a, b) => score(a.path) - score(b.path))
    : notes;
  const options = [...(filtered ?? []), undefined];
  const current = options[index];
  const title = !prepend && current?.ending.match(/^#\s+(.+)$/m)?.[1];
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' });
    const ending = document.querySelector('.captureEndingText');
    if (ending) {
      ending.scrollTop = prepend ? 0 : ending.scrollHeight;
    }
  }, [index, notes, query, prepend]);
  return (
    <div className="capturePicker">
      <div className="captureRow captureHead">
        <Button
          aria-label="Back to capture"
          icon={<CaretLeft />}
          iconOnly
          onClick={back}
          variant="quiet"
        />
        <strong>Save to</strong>
      </div>
      <SearchField
        autoFocus
        icon
        label="Find a note"
        onChange={(value) => {
          searching.current = true;
          search(value);
          highlight(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            highlight(
              (index + options.length + (event.key === 'ArrowDown' ? 1 : -1)) % options.length,
            );
          } else if (event.key === 'Enter' && notes) {
            event.preventDefault();
            choose(current);
          }
        }}
        value={query}
      />
      <div className="captureDestinations">
        <div className="captureOptions">
          {error ? (
            <span role="alert">{error}</span>
          ) : notes ? null : (
            <span role="status">Loading notes…</span>
          )}
          {options.map((note, i) => (
            <button
              data-selected={i === index}
              key={note?.path ?? ''}
              onClick={() => choose(note)}
              onFocus={() => highlight(i)}
              onPointerMove={() => highlight(i)}
              ref={i === index ? selected : undefined}
              type="button"
            >
              {note ? <FileText /> : <Plus />}
              <span>
                <strong>{note ? basename(note.path) : 'New note'}</strong>
                <small>
                  {note?.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : name}
                </small>
              </span>
              {note?.path === draft.path && <Check weight="bold" />}
            </button>
          ))}
        </div>
        <section className="captureEnding">
          <Path inline path={current?.path ?? 'New note'} />
          {prepend && current?.heading && <strong>{current.heading}</strong>}
          <div className="captureEndingText" style={{ order: prepend ? 1 : 0 }}>
            {title && current?.ending.startsWith('# ') ? (
              <>
                <strong>{title}</strong>
                {current.ending.slice(2 + title.length).trimStart()}
              </>
            ) : (
              current?.ending
            )}
          </div>
          <div className="captureAddition">
            <Plus weight="bold" />
            <span>{draft.text || (draft.attachment ? 'Image' : 'New note')}</span>
          </div>
        </section>
      </div>
    </div>
  );
}

export function Capture({
  api,
  initial,
  initialMode,
  thumbnail,
  workspace,
}: {
  api: CaptureAPI;
  initial: Draft;
  initialMode: Mode;
  thumbnail?: string;
  workspace: Workspace;
}) {
  const [draft, setDraft] = useState(initial);
  const latest = useRef(initial);
  const editor = useRef<MarkdownEditorHandle>(null);
  const [preview, setPreview] = useState(thumbnail);
  const [picking, pick] = useState(false);
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const durable = useRef(true);
  const complete = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const dragging = useRef(false);
  const key = draftKey(workspace.root);
  const unavailable = draft.path && !draft.baseHash;
  const hasContent = !!(draft.text.trim() || draft.attachment);
  const openLabel = hasContent ? 'Save and open in Idee' : 'Open in Idee';
  const update = (patch: Partial<Draft>) => {
    if (lock.current) {
      return false;
    }
    const next = { ...latest.current, ...patch };
    if (
      next.text !== latest.current.text ||
      next.attachment !== latest.current.attachment ||
      next.path !== latest.current.path
    ) {
      next.id = crypto.randomUUID();
    }
    latest.current = next;
    setDraft(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      durable.current = true;
      warn('');
      return true;
    } catch {
      durable.current = false;
      warn('Keep this window open until you save the capture.');
      return false;
    }
  };
  const attach = async (file?: File) => {
    if (!file || lock.current) {
      return;
    }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type) || file.size > 16 * 1024 * 1024) {
      warn('Choose a PNG, JPEG, GIF or WebP up to 16 MB.');
      return;
    }
    lock.current = true;
    setBusy(true);
    const attachment = crypto.randomUUID();
    try {
      const url = await dataURL(file);
      await imageStore(attachment, file);
      lock.current = false;
      const stored = update({ attachment });
      setPreview(url);
      if (stored && draft.attachment) {
        await imageStore(draft.attachment, null);
      }
    } catch {
      warn('Couldn’t attach the image.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const transfer = (event: DragEvent<HTMLDivElement> | ClipboardEvent<HTMLDivElement>) => {
    const drop = 'dataTransfer' in event;
    const data = drop ? event.dataTransfer : event.clipboardData;
    const file = data.files[0];
    if (file) {
      event.preventDefault();
      event.stopPropagation();
      void attach(file);
      return;
    }
    const uri = data
      .getData('text/uri-list')
      .split(/\r?\n/)
      .find((line) => /^https?:\/\//i.test(line));
    const plain = data.getData('text/plain');
    const url = uri ?? (/^https?:\/\/\S+$/i.test(plain.trim()) ? plain.trim() : undefined);
    // Preserve the editors' native paste handling for formatted text and Markdown.
    if (!drop && !url) {
      return;
    }
    const text = url || plain;
    const { editor: rich, source } = editorDestination(event.currentTarget, mode === 'Markdown');
    if (drop && (rich?.view.dragging || dragging.current)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!text || lock.current) {
      return;
    }
    if (source) {
      const anchor = drop ? source.posAtCoords({ x: event.clientX, y: event.clientY }) : null;
      if (anchor != null) {
        source.dispatch({ selection: { anchor } });
      }
      const { from, to } = source.state.selection.main;
      const doc = source.state.doc;
      const left =
        url && /https?:\/\/\S*$/i.test(doc.sliceString(doc.lineAt(from).from, from)) ? ' ' : '';
      const right = url && /^https?:\/\//i.test(doc.sliceString(to, to + 8)) ? ' ' : '';
      source.dispatch(source.state.replaceSelection(left + text + right));
      source.focus();
    } else if (rich) {
      const pos = drop ? rich.view.posAtCoords({ left: event.clientX, top: event.clientY }) : null;
      if (pos) {
        rich.commands.setTextSelection(pos.pos);
      }
      rich.view.focus();
      if (/[\n\r]/.test(text)) {
        rich.view.pasteText(text);
        return;
      }
      // Dropping at a link boundary must not extend its mark to unrelated text.
      const { schema, selection, tr } = rich.state;
      const link = schema.marks.link;
      const linked = url && URL.canParse(url);
      const nodes = [schema.text(text, linked ? [link.create({ href: url })] : [])];
      if (linked && selection.$from.nodeBefore?.marks.some((mark) => mark.type === link)) {
        nodes.unshift(schema.text(' '));
      }
      if (linked && selection.$to.nodeAfter?.marks.some((mark) => mark.type === link)) {
        nodes.push(schema.text(' '));
      }
      rich.view.dispatch(
        tr
          .replaceWith(selection.from, selection.to, nodes)
          .setMeta('preventAutolink', true)
          .scrollIntoView(),
      );
    }
  };
  const save = async (expand = false) => {
    const text = editor.current?.getMarkdown();
    if (text !== undefined && text !== latest.current.text) {
      update({ text });
    }
    const draft = latest.current;
    const empty = !draft.text.trim() && !draft.attachment;
    if (lock.current || (draft.path && !draft.baseHash) || (empty && !expand)) {
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      if (empty) {
        await api.open(draft.path);
      } else {
        const file = draft.attachment ? await imageStore(draft.attachment) : undefined;
        if (draft.attachment && !file) {
          throw Error('Attach the missing image again.');
        }
        await api.save(
          {
            ...draft,
            image: file
              ? {
                  data: (await dataURL(file)).split(',')[1],
                  name: 'name' in file && typeof file.name === 'string' ? file.name : 'image',
                }
              : undefined,
            placement: workspace.placement,
          },
          expand,
        );
      }
      complete.current = true;
      localStorage.removeItem(key);
      if (draft.attachment) {
        await imageStore(draft.attachment, null).catch(() => {});
      }
      api.close();
    } catch (error) {
      warn(message(error));
      lock.current = false;
      setBusy(false);
    }
  };
  const toggle = (wide: boolean) => {
    pick(wide);
    api.resize(wide);
  };
  const close = useCallback(() => {
    if (!lock.current && durable.current) {
      api.close();
    }
  }, [api]);
  useEffect(() => api.onDismiss(close), [api, close]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!complete.current && (lock.current || !durable.current)) {
        event.preventDefault();
        event.returnValue = false;
      }
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);
  useEffect(() => {
    if (!picking) {
      editor.current?.focus();
    }
  }, [mode, picking]);
  useEffect(() => {
    const refresh = () => {
      const path = latest.current.path;
      void api.mode(path).then(
        (next) => {
          if (path === latest.current.path) {
            setMode(next);
          }
        },
        (error) => warn(message(error)),
      );
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [api]);
  const props = {
    'aria-label': 'Capture text',
    autoFocus: true,
    onChange: (text: string) => update({ text }),
    placeholder: 'Add a thought…',
    ref: editor,
    value: draft.text,
    variant: 'plain' as const,
  };
  return (
    <main
      className="captureFrame"
      onKeyDownCapture={(event) => {
        // Handle Escape before the editor consumes it, but leave portalled popups alone.
        if (
          event.nativeEvent.isComposing ||
          event.defaultPrevented ||
          !event.currentTarget.contains(event.target as Node)
        ) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (picking) {
            toggle(false);
          } else {
            close();
          }
        } else if (!picking && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }
      }}
    >
      {picking && (
        <Destination
          api={api}
          back={() => toggle(false)}
          choose={(note) => {
            void api.mode(note?.path).then(
              (next) => {
                update({ baseHash: note?.hash, path: note?.path, useDefault: false });
                setMode(next);
                toggle(false);
              },
              (error) => {
                warn(message(error));
                toggle(false);
              },
            );
          }}
          draft={draft}
          name={workspace.name}
          prepend={workspace.placement === 'prepend'}
        />
      )}
      <div
        className="captureComposer"
        hidden={picking}
        inert={busy}
        onDragEnd={() => {
          dragging.current = false;
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragStart={() => {
          dragging.current = true;
        }}
        onDropCapture={transfer}
        onPasteCapture={transfer}
      >
        <div className="captureRow captureHead">
          <button
            aria-label="Choose destination"
            className="captureDestination captureRow"
            onClick={() => toggle(true)}
            title={draft.path ?? 'New note'}
            type="button"
          >
            <strong>{draft.path ? basename(draft.path) : 'New note'}</strong>
            <CaretDownIcon />
          </button>
          <span className="captureSpace" />
          <Button
            aria-label={openLabel}
            disabled={!!unavailable || busy}
            icon={<ArrowSquareOutIcon />}
            iconOnly
            onClick={() => void save(true)}
            title={openLabel}
            variant="quiet"
          />
          <Button aria-label="Close" icon={<X />} iconOnly onClick={close} variant="quiet" />
        </div>
        <div className="captureWrite">
          {mode === 'Markdown' ? (
            <MarkdownSource {...props} headingMarkers="inline" />
          ) : (
            <MarkdownEditor {...props} emoji={false} toolbar={false} />
          )}
          {draft.attachment && (
            <div className="captureThumb">
              {preview ? (
                <img alt="Attachment" src={preview} />
              ) : (
                <span role="alert">Image unavailable. Attach it again or remove it.</span>
              )}
              <Button
                aria-label="Remove image"
                icon={<X />}
                iconOnly
                onClick={() => {
                  if (update({ attachment: undefined }) && draft.attachment) {
                    void imageStore(draft.attachment, null).catch(() => {});
                  }
                  setPreview(undefined);
                }}
                variant="quiet"
              />
            </div>
          )}
        </div>
        <div className="captureRow captureFooter">
          <input
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(event) => {
              void attach(event.target.files?.[0]);
              event.target.value = '';
            }}
            ref={input}
            type="file"
          />
          <Button
            aria-label="Attach image"
            icon={<ImageSquareIcon />}
            iconOnly
            onClick={() => input.current?.click()}
            variant="quiet"
          />
          <span className="captureSpace" />
          {(error || unavailable) && (
            <span role="alert">{error || 'File unavailable. Choose a destination.'}</span>
          )}
          <Button
            action={() => save()}
            disabled={!hasContent || !!unavailable || busy}
            icon={<Check weight="bold" />}
          >
            {draft.path ? 'Add' : 'Create note'}
          </Button>
        </div>
      </div>
    </main>
  );
}
