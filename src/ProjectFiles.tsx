import { Button } from '@nkzw/design';
import { BracketsCurlyIcon } from '@phosphor-icons/react/BracketsCurly';
import { FileCodeIcon } from '@phosphor-icons/react/FileCode';
import { FileCssIcon } from '@phosphor-icons/react/FileCss';
import { FileTsIcon } from '@phosphor-icons/react/FileTs';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isAttached, displayPath, type AttachedFolder } from './attached.ts';
import type { StoredDocument } from './content.ts';
import { clearRecoveryDraft, readRecoveryDraft, textDraftStorage } from './draftRecovery.ts';
import EditableMarkdown, {
  type EditableMarkdownHandle,
  type SaveStatus,
} from './EditableMarkdown.tsx';
import { EditorNotice, errorMessage, RetryButton } from './EditorNotice.tsx';
import { FilePath } from './FilePath.tsx';
import { basename } from './paletteSearch.ts';
import { CaretRight, FileText, X } from './symbols.ts';
import './projectFiles.css';

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
// Workspace Markdown is already in memory. Only loose text and attached
// files need an opportunistic read, without a navigation or a write grant.
export const needsTextRead = (path: string) => isAttached(path) || !isMarkdown(path);
export function preloadFile(path: string | undefined, active?: string) {
  if (path && path !== active && needsTextRead(path)) {
    window.meetings?.preloadText?.(path);
  }
}
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const languages: Record<string, string> = {
  cjs: 'JavaScript',
  css: 'CSS',
  cts: 'TypeScript',
  htm: 'HTML',
  html: 'HTML',
  js: 'JavaScript',
  json: 'JSON',
  jsonc: 'JSON',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  mts: 'TypeScript',
  py: 'Python',
  rs: 'Rust',
  sql: 'SQL',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  yaml: 'YAML',
  yml: 'YAML',
};
const language = (path: string) => languages[path.split('.').at(-1)!.toLowerCase()] ?? 'Plain text';
export function FileIcon({ path }: { path: string }) {
  const lang = language(path);
  const Icon =
    isMarkdown(path) || lang === 'Plain text'
      ? FileText
      : lang === 'TypeScript'
        ? FileTsIcon
        : lang === 'CSS'
          ? FileCssIcon
          : lang === 'JSON'
            ? BracketsCurlyIcon
            : FileCodeIcon;
  return (
    <Icon
      aria-hidden
      className="projectIcon"
      data-file-path={path}
      data-language={lang}
      size={18}
    />
  );
}

export type Navigation = {
  active: string;
  close: (path: string) => void;
  folders: Array<AttachedFolder>;
  open: (path: string) => void;
  tabs: Array<string>;
};

export function FileStrip({
  nav,
  sidebar = false,
  treePaths,
}: {
  nav: Navigation;
  sidebar?: boolean;
  treePaths?: ReadonlySet<string>;
}) {
  const [folded, fold] = useState(false);
  const items = sidebar
    ? nav.tabs.filter((path) => !isMarkdown(path) && !isAttached(path) && !treePaths?.has(path))
    : nav.tabs;
  const active = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!sidebar) {
      active.current?.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, [nav.active, sidebar]);
  if (!items.length) {
    return null;
  }
  return (
    <nav
      aria-label={sidebar ? 'Open files' : 'File tabs'}
      className={sidebar ? 'openFiles' : 'fileTabs'}
    >
      {sidebar && (
        <button
          aria-expanded={!folded}
          className="openFilesHeading"
          onClick={() => fold(!folded)}
          type="button"
        >
          <CaretRight size={13} />
          Open files
        </button>
      )}
      {!folded &&
        items.map((path) => {
          const current = path === nav.active;
          const label = displayPath(path, nav.folders);
          const duplicate = items.some((p) => p !== path && basename(path) === basename(p));
          return (
            <div className="projectItem" data-current={current} key={path}>
              <button
                aria-current={current ? 'page' : undefined}
                aria-label={label}
                onClick={() => nav.open(path)}
                onFocus={() => preloadFile(path, nav.active)}
                onPointerEnter={(event) => {
                  if (event.pointerType !== 'touch') {
                    preloadFile(path, nav.active);
                  }
                }}
                ref={current ? active : undefined}
                title={label}
                type="button"
              >
                <FileIcon path={path} />
                <span>{basename(path)}</span>
                {duplicate && <small>{parent(label)}</small>}
              </button>
              <Button
                aria-label={'Close ' + label}
                icon={<X />}
                iconOnly
                onClick={() => nav.close(path)}
                variant="quiet"
              />
            </div>
          );
        })}
    </nav>
  );
}

export function TextFile({
  editor,
  initialFile,
  location,
  markdownMode,
  onStatusChange,
  path,
  tableOfContents,
}: {
  editor: RefObject<EditableMarkdownHandle | null>;
  initialFile?: StoredDocument;
  location: string;
  markdownMode?: AttachedFolder['mode'];
  onStatusChange: (status: SaveStatus) => void;
  path: string;
  tableOfContents: boolean;
}) {
  const [file, loaded] = useState<StoredDocument | null>(initialFile ?? null);
  const [error, failed] = useState('');
  const retry = useRef<() => Promise<void>>(null);
  const [draft, offer] = useState(() => readRecoveryDraft(textDraftStorage));
  useEffect(() => {
    let alive = true;
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      const id = ++revision;
      try {
        const next = await window.meetings!.readText!(path);
        if (!alive || id !== revision) {
          return;
        }
        failed('');
        if (editor.current) {
          editor.current.applyExternalChange(next);
        } else {
          loaded(next);
        }
      } catch (error) {
        if (alive && id === revision) {
          failed(error instanceof Error ? error.message : 'Cannot open this file.');
        }
      }
    }
    const unsubscribe = window.meetings!.onTextChange!((changed) => {
      if (path === changed) {
        clearTimeout(timer);
        timer = setTimeout(() => void read(), 80);
      }
    });
    retry.current = read;
    if (!initialFile) {
      void read();
    }
    return () => {
      retry.current = null;
      alive = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [editor, initialFile, path]);
  useEffect(() => {
    if (file || error) {
      window.meetings?.rendererReady?.();
    }
  }, [file, error]);
  return (
    <div className="textPane">
      {error && (
        <EditorNotice
          actions={
            <>
              <RetryButton
                action={async () => {
                  await retry.current?.();
                }}
              />
              {!file && draft?.path === path && (
                <Button
                  onClick={() => {
                    clearRecoveryDraft(path, textDraftStorage);
                    offer(null);
                  }}
                  tone="danger"
                  variant="quiet"
                >
                  Discard recovered text
                </Button>
              )}
            </>
          }
          title={file ? 'Couldn’t refresh the file' : 'Couldn’t open the file'}
        >
          {errorMessage(error)}
          {!file && draft?.path === path && <pre>{draft.content}</pre>}
        </EditorNotice>
      )}
      {file && (
        <EditableMarkdown
          document={file}
          literal={!markdownMode}
          mode={markdownMode}
          onLocalChange={() => {}}
          onNavigate={() => {}}
          onStatusChange={onStatusChange}
          onStoredChange={() => {}}
          ref={editor}
          resolveLink={() => null}
          tableOfContents={tableOfContents}
        />
      )}
      <footer className="row deskFoot">
        <div className="fileLocation">
          <FilePath path={location} />
        </div>
        <span>{markdownMode ? 'Markdown' : language(path)}</span>
      </footer>
    </div>
  );
}
