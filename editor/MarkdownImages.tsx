import { EditorView } from '@codemirror/view';
import { Button, Dialog } from '@nkzw/design';
import { ArrowsInSimpleIcon } from '@phosphor-icons/react/ArrowsInSimple';
import { MagnifyingGlassPlusIcon } from '@phosphor-icons/react/MagnifyingGlassPlus';
import type { Editor } from '@tiptap/core';
import {
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FocusEvent,
} from 'react';
import { EditorNotice, errorMessage, RetryButton } from './EditorNotice.tsx';
import './markdownImages.css';

type Preview = { alt: string; name: string; url: string };
type RichText = HTMLElement & { editor?: Editor };
type Destination = { editor?: Editor; source?: EditorView };

export type ImageOptions = {
  onUploadAsset?: (file: File) => string | Promise<string>;
  resolveImage?: (href: string) => Promise<string>;
};

const localImage = (src: string) => src && !/^\s*(?:[a-z][\w+.-]*:|[/\\])/i.test(src);

function ImageViewer({ close, image }: { close: () => void; image: Preview }) {
  const [zoom, setZoom] = useState(false);
  const toggle = () => setZoom(!zoom);
  const label = zoom ? 'Fit to window' : 'Zoom in';
  return (
    <Dialog
      className="ideeImageViewer"
      headerActions={
        <Button
          aria-label={label}
          icon={zoom ? <ArrowsInSimpleIcon /> : <MagnifyingGlassPlusIcon />}
          iconOnly
          onClick={toggle}
          variant="quiet"
        />
      }
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open
      size="wide"
      title={image.name}
    >
      <div className="ideeImageViewport">
        <button aria-label={label} data-zoom={zoom} onClick={toggle} type="button">
          <img alt={image.alt} src={image.url} />
        </button>
      </div>
      {image.alt && <p>{image.alt}</p>}
    </Dialog>
  );
}

// Use a ProseMirror node view so the resolved URL and caption never enter the
// document, undo history, or clipboard representation of the original image.
function installImages(
  editor: Editor,
  read: NonNullable<ImageOptions['resolveImage']>,
  show: (preview: Preview) => void,
) {
  const original = editor.view.props.nodeViews;
  editor.view.setProps({
    nodeViews: {
      ...original,
      image(node) {
        const { alt, height, src, title, width } = node.attrs;
        const dom = document.createElement('span');
        dom.className = 'ideeImage';
        const button = document.createElement('button');
        button.type = 'button';
        button.disabled = true;
        button.setAttribute('aria-label', 'Enlarge picture');
        const label = document.createElement('span');
        label.textContent = alt || title || 'Image';
        dom.append(button, label);
        let disposed = false;
        if (typeof src === 'string' && localImage(src)) {
          void read(src)
            .then((url) => {
              if (disposed) {
                return;
              }
              const image = document.createElement('img');
              image.alt = alt || '';
              if (width) {
                image.width = width;
              }
              if (height) {
                image.height = height;
              }
              image.src = url;
              button.disabled = false;
              button.append(image);
              button.onclick = () =>
                show({ alt: alt || title || '', name: src.split('/').at(-1) || 'Image', url });
              label.textContent = alt || title || '';
            })
            .catch(() => {
              label.title = 'Image unavailable';
            });
        }
        return {
          destroy: () => {
            disposed = true;
          },
          dom,
          ignoreMutation: () => true,
          stopEvent: (event) => event.target !== dom,
        };
      },
    },
  });
  return () => {
    if (!editor.isDestroyed) {
      editor.view.setProps({ nodeViews: original });
    }
  };
}

export function destination(container: HTMLElement, source: boolean): Destination {
  const code = source && container.querySelector<HTMLElement>('.cm-content');
  if (code) {
    return { source: EditorView.findFromDOM(code) ?? undefined };
  }
  return { editor: container.querySelector<RichText>('.ProseMirror')?.editor };
}

export function useMarkdownImages(
  { onUploadAsset, resolveImage }: ImageOptions,
  mode: string,
  readOnly: boolean,
) {
  const host = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pending = useRef(new Set<Promise<boolean>>());
  const inSource = useRef(false);
  const [preview, show] = useState<Preview | null>(null);
  const [failure, setFailure] = useState<{ message: string; retry: () => Promise<void> } | null>(
    null,
  );
  useLayoutEffect(() => {
    const container = host.current;
    if (!container || !resolveImage || mode === 'Markdown') {
      return;
    }
    let cleanup: (() => void) | undefined;
    // Apollo mounts Tiptap after hydration.
    const mount = () => {
      const editor = destination(container, false).editor;
      if (editor && !editor.isDestroyed) {
        observer.disconnect();
        cleanup = installImages(editor, resolveImage, show);
      }
    };
    const observer = new MutationObserver(mount);
    observer.observe(container, { childList: true, subtree: true });
    mount();
    return () => {
      observer.disconnect();
      cleanup?.();
    };
  }, [mode, readOnly, resolveImage]);

  const enabled = onUploadAsset && !readOnly;
  const upload = async (file: File, target: Destination, href?: string) => {
    if (!enabled) {
      return false;
    }
    const { editor, source } = target;
    const selection = source?.state.selection ?? editor?.state.selection;
    let saved = href;
    try {
      saved ??= await onUploadAsset(file);
      // Never replace a new selection that appeared while a file was being copied.
      if (selection !== (source?.state.selection ?? editor?.state.selection)) {
        throw Error('Choose a place in the note and retry.');
      }
      const alt = file.name
        .replace(/\.[^.]+$/, '')
        .replaceAll(/[[\]\\\r\n]/g, ' ')
        .trim();
      if (source?.dom.isConnected && !source.state.readOnly) {
        let link = '![' + alt + '](' + saved + ')';
        const { main, ranges } = source.state.selection;
        if (main.empty && ranges.length === 1) {
          const line = source.state.doc.lineAt(main.head);
          if (/^ {0,3}#{1,6}(?:\s|$)/.test(line.text)) {
            if (main.head === line.from) {
              link += '\n\n';
            }
            if (main.head === line.to) {
              link = '\n\n' + link;
            }
          }
        }
        source.dispatch({
          ...source.state.replaceSelection(link),
          scrollIntoView: true,
          userEvent: 'input.paste',
        });
        source.focus();
      } else if (
        editor &&
        !editor.isDestroyed &&
        editor.isEditable &&
        editor.view.dom.isConnected
      ) {
        const image = { attrs: { alt, src: saved }, type: 'image' };
        const { $from, empty } = editor.state.selection;
        const command = editor.chain().focus();
        if (
          empty &&
          $from.parent.type.name === 'heading' &&
          ($from.parentOffset === 0 || $from.parentOffset === $from.parent.content.size)
        ) {
          command.insertContentAt($from.parentOffset === 0 ? $from.before() : $from.after(), {
            content: [image],
            type: 'paragraph',
          });
        } else {
          command.insertContent(image);
        }
        if (!command.run()) {
          throw Error('Choose a place in the note and retry.');
        }
      } else {
        throw Error('Choose a place in the note and retry.');
      }
      setFailure(null);
      return true;
    } catch (error) {
      setFailure({
        message:
          error instanceof Error
            ? errorMessage(error.message)
            : 'Choose a different image or retry.',
        retry: async () => {
          if (host.current) {
            await insert(
              [file],
              destination(
                host.current,
                inSource.current || !host.current.querySelector('.ProseMirror'),
              ),
              saved,
            );
          }
        },
      });
      return false;
    }
  };
  const insert = async (files: Array<File>, target: Destination, href?: string) => {
    const task = (async () => {
      for (const file of files) {
        if (!(await upload(file, target, href))) {
          return false;
        }
      }
      return true;
    })();
    pending.current.add(task);
    try {
      await task;
    } finally {
      pending.current.delete(task);
    }
  };
  const receive = (event: ClipboardEvent<HTMLDivElement> | DragEvent<HTMLDivElement>) => {
    if (!enabled) {
      return;
    }
    const files = 'clipboardData' in event ? event.clipboardData?.files : event.dataTransfer.files;
    const images = Array.from(files ?? []).filter((file) => file.type.startsWith('image/'));
    if (!images.length) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const target = destination(
      event.currentTarget,
      mode === 'Markdown' || !!(event.target as Element).closest('.cm-editor'),
    );
    if ('dataTransfer' in event) {
      const { clientX: x, clientY: y } = event;
      const { editor, source } = target;
      const anchor = source?.posAtCoords({ x, y });
      if (anchor != null) {
        source?.dispatch({ selection: { anchor } });
      }
      const position = editor?.view.posAtCoords({ left: x, top: y });
      if (position) {
        editor?.commands.setTextSelection(position.pos);
      }
    }
    void insert(images, target);
  };
  const openImage = async (href: string) => {
    if (!resolveImage || !localImage(href)) {
      return;
    }
    try {
      const url = await resolveImage(href);
      setFailure(null);
      show({ alt: '', name: href.split('/').at(-1) || 'Image', url });
    } catch {
      setFailure({
        message: 'Check that the image is available in this folder.',
        retry: () => openImage(href),
      });
    }
  };
  return {
    chooseImage: () => picker.current?.click(),
    controls: (
      <>
        {enabled && (
          <input
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file && host.current) {
                void insert(
                  [file],
                  destination(host.current, mode === 'Markdown' || inSource.current),
                );
              }
            }}
            ref={picker}
            type="file"
          />
        )}
        {failure && (
          <EditorNotice
            actions={<RetryButton action={failure.retry} />}
            onDismiss={() => setFailure(null)}
            title="Image unavailable"
          >
            {failure.message}
          </EditorNotice>
        )}
        {preview && <ImageViewer close={() => show(null)} image={preview} />}
      </>
    ),
    events: {
      onDragOverCapture: (event: DragEvent) => {
        if (
          enabled &&
          Array.from(event.dataTransfer.items).some((item) => item.type.startsWith('image/'))
        ) {
          event.preventDefault();
        }
      },
      onDropCapture: receive,
      onFocusCapture: (event: FocusEvent<HTMLDivElement>) => {
        inSource.current = !!event.target.closest('.cm-editor');
      },
      onPasteCapture: receive,
      ref: host,
    },
    hasPending: () => !!pending.current.size,
    openImage,
    wait: async () => (await Promise.all(pending.current)).every(Boolean),
  };
}
