import { Button } from '@nkzw/design';
import { BracketsCurlyIcon } from '@phosphor-icons/react/BracketsCurly';
import { FileCodeIcon } from '@phosphor-icons/react/FileCode';
import { FileCssIcon } from '@phosphor-icons/react/FileCss';
import { FileTsIcon } from '@phosphor-icons/react/FileTs';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { EditorNotice, errorMessage, RetryButton } from '../editor/EditorNotice.tsx';
import { FileStrip as Tabs, type FileNavigation } from '../editor/FileStrip.tsx';
import { isAttached, displayPath, type AttachedFolder } from './attached.ts';
import type { StoredDocument } from './content.ts';
import { clearRecoveryDraft, readRecoveryDraft, textDraftStorage } from './draftRecovery.ts';
import EditableMarkdown, {
  type EditableMarkdownHandle,
  type SaveStatus,
} from './EditableMarkdown.tsx';
import { FilePath } from './FilePath.tsx';
import { FileText } from './symbols.ts';
import './projectFiles.css';

export { groupFileTabs } from '../editor/FileStrip.tsx';

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
// Workspace Markdown is already in memory. Only loose text and attached
// files need an opportunistic read, without a navigation or a write grant.
export const needsTextRead = (path: string) => isAttached(path) || !isMarkdown(path);
export function preloadFile(path: string | undefined, active?: string) {
  if (path && path !== active && needsTextRead(path)) {
    window.meetings?.preloadText?.(path);
  }
}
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

export type Navigation = FileNavigation & { folders: Array<AttachedFolder> };

export function FileStrip({
  formatLabel,
  nav,
  sidebar,
  treePaths,
}: {
  formatLabel?: (path: string) => string;
  nav: Navigation;
  sidebar?: boolean;
  treePaths?: ReadonlySet<string>;
}) {
  return (
    <Tabs
      formatLabel={formatLabel}
      nav={{
        ...nav,
        formatPath: (path) => displayPath(path, nav.folders),
        preload: preloadFile,
        renderIcon: (path) => <FileIcon path={path} />,
        tabs: sidebar
          ? nav.tabs.filter(
              (path) => !isMarkdown(path) && !isAttached(path) && !treePaths?.has(path),
            )
          : nav.tabs,
      }}
      sidebar={sidebar}
    />
  );
}

export function TextFile({
  editor,
  initialFile,
  location,
  markdownMode,
  onNavigate,
  onStatusChange,
  path,
  resolveLink,
  tableOfContents,
}: {
  editor: RefObject<EditableMarkdownHandle | null>;
  initialFile?: StoredDocument;
  location: string;
  markdownMode?: AttachedFolder['mode'];
  onNavigate: (path: string) => void;
  onStatusChange: (status: SaveStatus) => void;
  path: string;
  resolveLink: (href: string) => Promise<string | null>;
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
          onNavigate={onNavigate}
          onStatusChange={onStatusChange}
          onStoredChange={() => {}}
          ref={editor}
          resolveLink={resolveLink}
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
