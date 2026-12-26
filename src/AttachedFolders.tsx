import { Button, DropdownMenu, Tree, type TreeItem } from '@nkzw/design';
import { useEffect, useMemo, useState } from 'react';
import { prefix, type AttachedFolder, type FolderAction } from './attached.ts';
import { FilePath } from './FilePath.tsx';
import { rankedPaths } from './paletteSearch.ts';
import { FileIcon, preloadFile, type Navigation } from './ProjectFiles.tsx';
import { CaretRight, DotsThree, Folder, FolderOpen } from './symbols.ts';

type Props = {
  closeFolder: (folder: AttachedFolder) => Promise<void>;
  nav: Navigation;
  query: string;
  quick: () => void;
};

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function fileTree(base: string, files: Array<string>) {
  const root: Array<TreeItem> = [];
  const branches = new Map<string, Array<TreeItem>>([[base, root]]);
  for (const path of files) {
    const parts = path.split('/');
    const label = parts.pop()!;
    let parent = root;
    let id = base;
    for (const part of parts) {
      id += part + '/';
      let children = branches.get(id);
      if (!children) {
        children = [];
        branches.set(id, children);
        parent.push({ children, id, label: part });
      }
      parent = children;
    }
    parent.push({ icon: <FileIcon path={base + path} />, id: base + path, label });
  }
  for (const items of branches.values()) {
    items.sort(
      (a, b) => Number(!!b.children) - Number(!!a.children) || names.compare(a.label, b.label),
    );
  }
  return root;
}
function FolderSection({
  closeFolder,
  folder,
  nav,
  query,
  quick,
}: Props & { folder: AttachedFolder }) {
  const base = prefix(folder);
  const [collapsed, collapse] = useState(folder.view === 'tree');
  const [hiddenSearch, hideSearch] = useState('');
  const expanded = query ? hiddenSearch !== query : !collapsed;
  const [paths, setPaths] = useState<Array<string> | null>(null);
  const [error, setError] = useState('');
  const tree = folder.view === 'tree';
  useEffect(() => {
    if (!tree || !expanded) {
      return;
    }
    let revision = 0;
    function refresh(id: string) {
      if (id !== folder.id) {
        return;
      }
      const request = ++revision;
      void window.meetings!.listFolder!(id).then(
        (items) => {
          if (request === revision) {
            setPaths(items);
            setError('');
          }
        },
        () => {
          if (request === revision) {
            setError('Could not read this folder.');
          }
        },
      );
    }
    const unsubscribe = window.meetings!.onFolderIndex!(refresh);
    refresh(folder.id);
    return () => {
      revision++;
      unsubscribe();
    };
  }, [folder.id, expanded, tree]);
  const items = useMemo(
    () => (paths && expanded && tree && !query ? fileTree(base, paths) : []),
    [base, expanded, paths, query, tree],
  );
  const filtered = query || !tree;
  const rows = filtered
    ? rankedPaths(
        tree
          ? (paths ?? [])
          : nav.tabs.filter((path) => path.startsWith(base)).map((path) => path.slice(base.length)),
        query,
      )
    : [];
  const Icon = expanded ? FolderOpen : Folder;
  async function change(action: FolderAction) {
    setError('');
    try {
      if (action === 'close') {
        await closeFolder(folder);
      } else {
        if (action === 'tree' || action === 'open') {
          collapse(false);
          hideSearch('');
        }
        await window.meetings!.folderAction!(folder.id, action);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update this folder.');
    }
  }
  function preview(target: EventTarget) {
    const row = (target as Element).closest('button');
    preloadFile(
      row?.querySelector('[data-file-path]')?.getAttribute('data-file-path') ?? undefined,
      nav.active,
    );
  }
  return (
    <section
      aria-label={folder.name}
      data-attachment={folder.id}
      onFocus={(event) => preview(event.target)}
      onPointerOver={(event) => {
        if (event.pointerType !== 'touch') {
          preview(event.target);
        }
      }}
    >
      <div className="attachedHead">
        <button
          aria-expanded={expanded}
          className="openFilesHeading"
          onClick={() => (query ? hideSearch(expanded ? query : '') : collapse(!collapsed))}
          type="button"
        >
          <CaretRight size={13} />
          <Icon size={18} weight="duotone" />
          <span>{folder.name}</span>
        </button>
        <DropdownMenu
          action={change}
          align="end"
          items={
            [
              tree
                ? { label: 'Show open files', value: 'open' }
                : { label: 'Show file tree', value: 'tree' },
              folder.mode === 'Markdown'
                ? { label: 'Open Markdown as document', value: 'Document' }
                : { label: 'Open Markdown as source', value: 'Markdown' },
              { label: 'Open in new window', separatorBefore: true, value: 'window' },
              { label: 'Close folder', value: 'close' },
            ] as const
          }
          label={folder.name + ' options'}
          trigger={
            <Button
              aria-label={folder.name + ' options'}
              icon={<DotsThree weight="bold" />}
              iconOnly
              variant="quiet"
            />
          }
        />
      </div>
      {error && (
        <p className="empty-search" role="alert">
          {error}
        </p>
      )}
      {expanded &&
        (filtered ? (
          <>
            {rows.map((path) => (
              <button
                aria-current={nav.active === base + path ? 'page' : undefined}
                className="fileRow"
                key={path}
                onClick={() => nav.open(base + path)}
                type="button"
              >
                <FileIcon path={base + path} />
                <FilePath label path={path} />
              </button>
            ))}
            {!rows.length && !query && (
              <button className="openFilesHeading" onClick={quick} type="button">
                Quick open
              </button>
            )}
          </>
        ) : items.length ? (
          <Tree
            defaultExpanded={[]}
            items={items}
            label={folder.name + ' files'}
            onChange={nav.open}
            selectBranches={false}
            value={nav.active}
          />
        ) : (
          !error && <p className="empty-search">{paths ? 'No text files' : 'Looking for files…'}</p>
        ))}
    </section>
  );
}
export function AttachedFolders(props: Props) {
  return props.nav.folders.map((folder) => (
    <FolderSection folder={folder} key={folder.id} {...props} />
  ));
}
