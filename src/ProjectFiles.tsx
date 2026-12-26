import { Button, Dialog, SearchField } from '@nkzw/design';
import { BracketsCurlyIcon } from '@phosphor-icons/react/BracketsCurly';
import { FileCodeIcon } from '@phosphor-icons/react/FileCode';
import { FileCssIcon } from '@phosphor-icons/react/FileCss';
import { FileTsIcon } from '@phosphor-icons/react/FileTs';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isAttached, displayPath, prefix, type AttachedFolder } from './attached.ts';
import type { MeetingDocument, StoredDocument } from './content.ts';
import { fuzzyScore } from './documentPalette.ts';
import { clearRecoveryDraft, readRecoveryDraft, textDraftStorage } from './draftRecovery.ts';
import {
  EditableMarkdown,
  type EditableMarkdownHandle,
  type SaveStatus,
} from './EditableMarkdown.tsx';
import { FilePath } from './FilePath.tsx';
import { CaretRight, FileText, X } from './symbols.ts';
import './projectFiles.css';

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);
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
  return <Icon aria-hidden className="projectIcon" data-language={lang} size={18} />;
}

export function rankedPaths(
  paths: Array<string>,
  query: string,
  titles: Map<string, string>,
  folders: Array<AttachedFolder> = [],
) {
  const q = query.trim().toLowerCase();
  if (!q) {
    return paths.slice(0, 100);
  }
  const matches = [];
  for (const path of paths) {
    const title = titles.get(path);
    const score = Math.min(
      fuzzyScore(basename(path), q) ?? Infinity,
      (fuzzyScore(displayPath(path, folders), q) ?? Infinity) + 50,
      title ? (fuzzyScore(title, q) ?? Infinity) + 25 : Infinity,
    );
    if (Number.isFinite(score)) {
      matches.push({ path, score });
    }
  }
  return matches
    .sort((a, b) => a.score - b.score)
    .slice(0, 100)
    .map(({ path }) => path);
}

export function QuickOpen({
  close,
  documents,
  folder,
  folders,
  open,
  tabs,
}: {
  close: () => void;
  documents: Array<MeetingDocument>;
  folder: string;
  folders: Array<AttachedFolder>;
  open: (path: string) => void;
  tabs: Array<string>;
}) {
  const [files, setFiles] = useState<Array<string> | null>(null);
  const [error, setError] = useState('');
  const [query, filter] = useState('');
  const [cursor, point] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      window.meetings!.listTextFiles!().catch((error) => {
        if (!folders.length) {
          throw error;
        }
        return [];
      }),
      ...folders.map(async (folder) => {
        const paths = await window.meetings!.listFolder!(folder.id).catch(() => []);
        return paths.map((path) => prefix(folder) + path);
      }),
    ]).then(
      (paths) => {
        if (alive) {
          setFiles(paths.flat());
        }
      },
      () => {
        if (alive) {
          setError('Could not list project files.');
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [folders]);
  const titles = new Map(documents.map((doc) => [doc.path, doc.title]));
  const paths = rankedPaths(
    [...new Set([...tabs, ...titles.keys(), ...(files ?? [])])],
    query,
    titles,
    folders,
  );
  const choose = (path: string) => {
    close();
    open(path);
  };
  useLayoutEffect(() => {
    list.current?.children[cursor]?.scrollIntoView?.({ block: 'nearest' });
  }, [cursor, query]);
  return (
    <Dialog
      className="noteDialog quickFiles"
      initialFocus={input}
      onOpenChange={(value) => {
        if (!value) {
          close();
        }
      }}
      open
      title="Quick open"
    >
      <SearchField
        autoFocus
        label="Find a file"
        onChange={(value) => {
          filter(value);
          point(0);
        }}
        onKeyDown={(event) => {
          if (!paths.length || event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === 'Enter' && paths[cursor]) {
            event.preventDefault();
            choose(paths[cursor]);
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            point((cursor + paths.length + (event.key === 'ArrowUp' ? -1 : 1)) % paths.length);
          }
        }}
        placeholder={folders.length ? 'Find a file' : 'Open a file in ' + folder}
        ref={input}
        value={query}
      />
      <div className="quickMatches" ref={list}>
        {paths.map((path, index) => (
          <button
            aria-current={index === cursor || undefined}
            key={path}
            onClick={() => choose(path)}
            onMouseMove={() => point(index)}
            title={displayPath(path, folders)}
            type="button"
          >
            <FileIcon path={path} />
            <span>{basename(path)}</span>
            <small>{parent(displayPath(path, folders)) || folder}</small>
          </button>
        ))}
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          !paths.length && <p role="status">{files ? 'No matching files' : 'Looking for files…'}</p>
        )}
      </div>
    </Dialog>
  );
}

export type Navigation = {
  active: string;
  close: (path: string) => void;
  folders: Array<AttachedFolder>;
  open: (path: string) => void;
  tabs: Array<string>;
};

export function FileStrip({ nav, sidebar = false }: { nav: Navigation; sidebar?: boolean }) {
  const [folded, fold] = useState(false);
  const items = sidebar
    ? nav.tabs.filter((path) => !isMarkdown(path) && !isAttached(path))
    : nav.tabs;
  const active = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!sidebar) {
      active.current?.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, [nav.active, sidebar]);
  if (!items.length || (!sidebar && items.length === 1 && isMarkdown(items[0]))) {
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
  location,
  markdownMode,
  onStatusChange,
  path,
}: {
  editor: RefObject<EditableMarkdownHandle | null>;
  location: string;
  markdownMode?: AttachedFolder['mode'];
  onStatusChange: (status: SaveStatus) => void;
  path: string;
}) {
  const [file, loaded] = useState<StoredDocument | null>(null);
  const [error, failed] = useState('');
  const [attempt, retry] = useState(0);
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
    void read();
    return () => {
      alive = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [attempt, editor, path]);
  return (
    <div className="textPane">
      {error && (
        <div className="notes-editor-notice" data-kind="error" role="alert">
          <span>{error.replace(/^Error invoking remote method .*?: Error: /, '')}</span>
          <Button onClick={() => retry(attempt + 1)}>Retry</Button>
          {!file && draft?.path === path && (
            <>
              <pre>{draft.content}</pre>
              <Button
                onClick={() => {
                  clearRecoveryDraft(path, textDraftStorage);
                  offer(null);
                }}
              >
                Discard recovered text
              </Button>
            </>
          )}
        </div>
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
