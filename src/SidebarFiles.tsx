import {
  accents,
  type Accent,
  Button,
  Dialog,
  Disclosure,
  DropdownMenu,
  Select,
  type TreeItem,
} from '@nkzw/design';
import { useEffect, useRef, useState, type KeyboardEvent, type DragEvent } from 'react';
import { AppleSurface } from './AppleSurface.tsx';
import { getGroup, type MeetingDocument } from './content.ts';
import type { FolderDeletion } from './documentApi.ts';
import { FileNameEditor, fileError, invalid } from './FileNameEditor.tsx';
import { fileManagerLabel } from './FilePath.tsx';
import { preloadFile } from './ProjectFiles.tsx';
import {
  CaretRight,
  Check,
  DotsThree,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  NotePencil,
  PushPin,
} from './symbols.ts';
import { collapsibleGroups, type CollapsibleGroup, type WindowLayout } from './windowLayout.ts';
import type { Preferences } from './Workspace.tsx';

type FileRow = TreeItem & { empty: boolean; mtimeMs: number };
type Navigation = {
  current: string;
  onNavigate: (path: string) => void;
};
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function fileRow(doc: MeetingDocument): FileRow {
  return {
    detail: doc.heading,
    empty: !/\S/.test(doc.content),
    id: doc.path,
    label: doc.path.slice(doc.path.lastIndexOf('/') + 1),
    mtimeMs: doc.mtimeMs,
  };
}

type Edit = { folder: string } | { path: string };
type Menu = { anchor: DOMRect; id: string };
type Entry = { item: TreeItem; level: number; position: number; size: number };
const parent = (id: string) => id.slice(0, Math.max(0, id.lastIndexOf('/')));
const leaf = (id: string) => id.slice(id.lastIndexOf('/') + 1);
const newFolderKey = (folder: string) => (folder ? folder + '/' : '') + '.new/';

function folderDescription({ documents, extras, folders }: FolderDeletion) {
  const items: Array<string> = [];
  const add = (count: number, label: string) => {
    if (count) {
      items.push(count + ' ' + label + (count === 1 ? '' : 's'));
    }
  };
  add(documents.length, 'note');
  if (extras) {
    add(extras.images, 'image');
    add(extras.pdfs, 'PDF');
    add(extras.files, items.length ? 'other file' : 'file');
  }
  add(folders.length - 1, 'subfolder');
  const folder = items.length
    ? 'the folder and its ' + new Intl.ListFormat('en').format(items)
    : 'this folder';
  return window.meetings
    ? 'This moves ' + folder + ' to the Trash.'
    : 'This permanently deletes ' + folder + '.';
}

function folderTree(
  files: Array<FileRow>,
  directories: ReadonlyArray<string>,
  pins: ReadonlySet<string>,
  draft: string | null,
  isOpen: (id: string) => boolean,
) {
  const roots: Array<TreeItem> = [];
  const folders = new Map<string, Array<TreeItem>>();
  function branch(directory: string) {
    let items = roots;
    let path = '';
    if (directory) {
      for (const label of directory.split('/')) {
        path += label + '/';
        let children = folders.get(path);
        if (!children) {
          children = [];
          folders.set(path, children);
          items.push({ children, id: path, label });
        }
        if (!isOpen(path)) {
          return;
        }
        items = children;
      }
    }
    return items;
  }
  for (const folder of directories) {
    branch(folder);
  }
  if (draft !== null) {
    branch(draft)?.push({ children: [], id: newFolderKey(draft), label: 'untitled folder' });
  }
  for (const file of files) {
    branch(parent(file.id))?.push(file);
  }
  const entries: Array<Entry> = [];
  function visit(items: ReadonlyArray<TreeItem>, level: number) {
    const sorted = [...items].sort(
      (a, b) =>
        Number(!!b.children) - Number(!!a.children) ||
        Number(pins.has(b.id)) - Number(pins.has(a.id)) ||
        names.compare(a.label, b.label),
    );
    sorted.forEach((item, index) => {
      entries.push({ item, level, position: index + 1, size: items.length });
      if (item.children?.length) {
        visit(item.children, level + 1);
      }
    });
  }
  visit(roots, 1);
  return entries;
}

function enabled(group: CollapsibleGroup, tools: Preferences['tools']) {
  return tools.includes(
    group === 'Reports' ? 'Direct reports' : group === 'Interviews' ? 'Interviews' : 'Meetings',
  );
}

export function SidebarFiles({
  attached,
  children,
  current,
  documents,
  edit,
  folders,
  hasOfflineNotes,
  onCreate,
  onCreateFolder,
  onDelete,
  onDeleteFolder,
  onEdit,
  onFolder,
  onFolderColor,
  onNavigate,
  onRelocate,
  onRenameFolder,
  onToggle,
  prefs,
  prepareDeleteFolder,
  search,
  sectionExpanded,
  textPaths,
}: Navigation & {
  attached?: React.ReactNode;
  children: React.ReactNode;
  documents: ReadonlyArray<MeetingDocument>;
  edit: Edit | null;
  folders: ReadonlyArray<string>;
  hasOfflineNotes: boolean;
  onCreate: (folder: string) => Promise<void>;
  onCreateFolder: (folder: string) => void;
  onDelete: (document: MeetingDocument) => Promise<void>;
  onDeleteFolder: (plan: FolderDeletion) => Promise<void>;
  onEdit: (edit: Edit | null) => void;
  onFolder: (folder: string, name: string) => Promise<void>;
  onFolderColor: (folder: string, color: Accent | null) => void;
  onRelocate: (path: string, destination: { folder: string } | { name: string }) => Promise<void>;
  onRenameFolder: (folder: string, name: string) => Promise<void>;
  onToggle: (group: CollapsibleGroup, expanded: boolean) => void;
  prefs: Preferences;
  prepareDeleteFolder: (folder: string) => Promise<FolderDeletion>;
  search: string;
  sectionExpanded: WindowLayout['sectionExpanded'];
  textPaths: ReadonlySet<string>;
}) {
  const files: Array<FileRow> = [];
  const sections = new Map<CollapsibleGroup, Array<FileRow>>();
  const pins = new Set(prefs.pins);
  for (const doc of documents) {
    const { group } = doc;
    const row = fileRow(doc);
    if (prefs.organized && group !== 'Docs' && enabled(group, prefs.tools)) {
      const section = sections.get(group) ?? [];
      section.push(row);
      sections.set(group, section);
      continue;
    }
    files.push(row);
  }
  const recent = prefs.browseBy === 'recent';
  // Plain text is indexed by path only. Keep Recents ordered by known note
  // timestamps without reading every text file just to populate the tree.
  if (!recent || search) {
    const filter = search.toLocaleLowerCase();
    for (const path of textPaths) {
      if (!filter || path.toLocaleLowerCase().includes(filter)) {
        files.push({ empty: false, id: path, label: leaf(path), mtimeMs: 0 });
      }
    }
  }
  if (recent) {
    files.sort(
      (a, b) =>
        Number(pins.has(b.id)) - Number(pins.has(a.id)) ||
        b.mtimeMs - a.mtimeMs ||
        names.compare(a.id, b.id),
    );
  }
  const [openFolders, setOpenFolders] = useState(new Set<string>());
  const [searchFold, foldSearch] = useState({ closed: new Set<string>(), query: '' });
  const [menu, setMenu] = useState<Menu | null>(null);
  const [confirmation, confirm] = useState<
    | { folder: string; path: string }
    | { document: MeetingDocument; folder?: never; path: string }
    | { folder?: never; path: string; plan: FolderDeletion }
    | { folder?: never; issue: string; path: string }
    | null
  >(null);
  const [retry, setRetry] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const closeDialog = (open: boolean) => {
    if (!open) {
      confirm(null);
      setProblem(null);
    }
  };
  const deleting = confirmation && 'document' in confirmation ? confirmation.document : null;
  const needsDownload = deleting?.hash === 'cloud-only';
  const [drop, setDrop] = useState<string | null>(null);
  const [dragging, startDrag] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const touch = !!window.meetings?.isIOS;
  // One listener for the whole tree, including rows added as folders expand.
  useEffect(() => {
    const list = nav.current;
    if (!touch || !list || edit) {
      return;
    }
    let timer: number | undefined;
    let held = false;
    let x = 0;
    let y = 0;
    const cancel = () => {
      window.clearTimeout(timer);
    };
    const start = (event: TouchEvent) => {
      cancel();
      held = false;
      const row = (event.target as Element).closest<HTMLButtonElement>('button[data-entry]');
      const id = row?.dataset.entry;
      if (!row || !id || event.touches.length !== 1) {
        return;
      }
      x = event.touches[0].clientX;
      y = event.touches[0].clientY;
      timer = window.setTimeout(() => {
        if (row.isConnected && row.getClientRects().length) {
          held = true;
          setMenu({ anchor: row.getBoundingClientRect(), id });
        }
      }, 380);
    };
    const move = (event: TouchEvent) => {
      const finger = event.touches[0];
      if (event.touches.length !== 1 || Math.hypot(finger.clientX - x, finger.clientY - y) > 10) {
        cancel();
      }
    };
    const end = (event: TouchEvent) => {
      cancel();
      // Suppress WebKit’s synthetic click, which would open the note and close the drawer.
      if (held && event.cancelable) {
        event.preventDefault();
      }
      held = false;
    };
    const controller = new AbortController();
    const { signal } = controller;
    list.addEventListener('touchstart', start, { passive: true, signal });
    list.addEventListener('touchmove', move, { passive: true, signal });
    list.addEventListener('touchend', end, { passive: false, signal });
    list.addEventListener('touchcancel', cancel, { signal });
    list.addEventListener('scroll', cancel, { signal });
    window.addEventListener('blur', cancel, { signal });
    return () => {
      cancel();
      controller.abort();
    };
  }, [edit, touch]);
  const draft = edit && 'folder' in edit ? edit.folder : null;
  const editing = edit && 'path' in edit ? edit.path : draft !== null ? newFolderKey(draft) : null;
  const directories = prefs.organized
    ? folders.filter((path) => {
        const group = getGroup(path + '/');
        return group === 'Docs' || !enabled(group, prefs.tools);
      })
    : folders;
  const destinations = (path: string) => ['', ...directories].filter((dir) => dir !== parent(path));
  const isOpen = (id: string) =>
    search
      ? searchFold.query !== search || !searchFold.closed.has(id)
      : openFolders.has(id) || (editing !== id && !!editing?.startsWith(id));
  const tree = recent ? [] : folderTree(files, search ? [] : directories, pins, draft, isOpen);
  const entry = tree.find((row) => row.item.id === current)?.item.id ?? tree[0]?.item.id;
  function reveal(path: string) {
    setOpenFolders((previous) => {
      const next = new Set(previous);
      for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) {
        next.add(path.slice(0, i + 1));
      }
      return next;
    });
  }
  const createNote = (folder: string) => {
    if (folder) {
      reveal(folder + '/');
    }
    run(onCreate(folder));
  };
  const beginRename = (id: string) => {
    setMenu(null);
    setProblem(null);
    onEdit({ path: id });
  };
  const focusRow = (id: string) => {
    requestAnimationFrame(() => {
      const row = Array.from(
        nav.current?.querySelectorAll<HTMLButtonElement>('[data-entry]') ?? [],
      ).find((row) => row.dataset.entry === id);
      row?.focus();
    });
  };
  const toggle = (id: string) => {
    const next = new Set(
      search ? (searchFold.query === search ? searchFold.closed : []) : openFolders,
    );
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    if (search) {
      foldSearch({ closed: next, query: search });
    } else {
      setOpenFolders(next);
    }
  };
  function keydown(e: KeyboardEvent<HTMLButtonElement>, id: string, index: number) {
    const folder = id.endsWith('/');
    if (!textPaths.has(id) && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault();
      beginRename(id);
      return;
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      setMenu({ anchor: e.currentTarget.getBoundingClientRect(), id });
      return;
    }
    if (index < 0) {
      return;
    }
    let target = index;
    switch (e.key) {
      case 'ArrowDown':
        target++;
        break;
      case 'ArrowUp':
        target--;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = tree.length - 1;
        break;
      case 'ArrowLeft':
        if (folder && isOpen(id)) {
          toggle(id);
        } else {
          target = tree.findIndex(
            ({ item }) => item.id === parent(folder ? id.slice(0, -1) : id) + '/',
          );
        }
        break;
      case 'ArrowRight':
        if (folder && !isOpen(id)) {
          toggle(id);
        } else if (tree[index].item.children?.length) {
          target++;
        }
        break;
      default:
        return;
    }
    e.preventDefault();
    if (target !== index && tree[target]) {
      const next = tree[target].item;
      if (!next.children) {
        onNavigate(next.id);
      }
      nav.current?.querySelectorAll<HTMLButtonElement>('.treeEntry[role=treeitem]')[target].focus();
    }
  }
  function destination(event: DragEvent) {
    const origin = dragging;
    if (!origin || (event.target as Element).closest('[data-attachment]')) {
      return null;
    }
    const node = (event.target as Element).closest<HTMLElement>('[data-folder]');
    const folder = node?.dataset.folder ?? '';
    const entry = (event.target as Element).closest<HTMLElement>('[data-entry]')?.dataset.entry;
    if (!node && entry && parent(entry)) {
      return null;
    }
    return folder === parent(origin) ? null : folder;
  }
  const run = (action: Promise<unknown>) => {
    setProblem(null);
    void action.catch((error) => setProblem(fileError(error)));
  };
  const endDrag = () => {
    startDrag(null);
    setDrop(null);
  };
  async function commitName(id: string, label: string, name: string) {
    const branch = id.endsWith('/');
    const folder = id.slice(0, -1);
    const prefix = draft ?? parent(branch ? folder : id);
    const next = (prefix ? prefix + '/' : '') + name + (branch ? '/' : '');
    if (draft !== null) {
      await onFolder(draft, name);
    } else if (branch) {
      if (name !== label) {
        await onRenameFolder(folder, name);
        setOpenFolders(
          (previous) =>
            new Set(
              [...previous].map((path) =>
                path.startsWith(id) ? next + path.slice(id.length) : path,
              ),
            ),
        );
      }
    } else {
      await onRelocate(id, { name });
    }
    reveal(branch ? next.slice(0, -1) : next);
    onEdit(null);
    return next;
  }
  function requestDelete(id: string) {
    setMenu(null);
    setProblem(null);
    if (id.endsWith('/')) {
      const path = id.slice(0, -1);
      void prepareDeleteFolder(path).then(
        (plan) => confirm({ path, plan }),
        (error) => confirm({ issue: fileError(error), path }),
      );
    } else {
      const doc = documents.find((doc) => doc.path === id);
      if (doc) {
        confirm({ document: doc, path: id });
      }
    }
  }
  function requestMove(id: string) {
    setMenu(null);
    setProblem(null);
    const folder = destinations(id)[0];
    if (folder !== undefined) {
      confirm({ folder, path: id });
    }
  }
  function nativeFiles() {
    const empty = new Set(files.filter((file) => file.empty).map((file) => file.id));
    const describe = ({ children, detail, id, label }: TreeItem, level = 1) => ({
      color: children ? prefs.folderColors[id.slice(0, -1)] : undefined,
      detail:
        !children && prefs.fileDetails === 'title'
          ? detail || (empty.has(id) ? 'Draft' : 'No title')
          : undefined,
      id,
      label,
      level,
      movable: !children && directories.length > 0,
      open: children ? isOpen(id) : undefined,
      pinned: pins.has(id),
    });
    const rows: Array<object> = recent
      ? files.map((item) => describe(item))
      : tree.map(({ item, level }) => describe(item, level));
    for (const group of collapsibleGroups) {
      const items = sections.get(group);
      if (!items) {
        continue;
      }
      const expanded =
        !!search || (sectionExpanded[group] ?? items.some((item) => item.id === current));
      rows.push({ count: items.length, group: true, id: group, label: group, open: expanded });
      if (expanded) {
        rows.push(...items.map((item) => describe(item)));
      }
    }
    return (
      <AppleSurface
        dispatch={(action, id, value) => {
          const folder = id.slice(0, -1);
          switch (action) {
            case 'select':
              if (id.endsWith('/')) {
                toggle(id);
              } else {
                onNavigate(id);
              }
              break;
            case 'group': {
              const group = collapsibleGroups.find((g) => g === id);
              if (group && !search) {
                onToggle(group, value === 'open');
              }
              break;
            }
            case 'note':
              createNote(folder);
              break;
            case 'folder':
              onCreateFolder(folder);
              break;
            case 'color':
              onFolderColor(folder, accents.find((c) => c === value) ?? null);
              break;
            case 'rename':
              beginRename(id);
              break;
            case 'cancel':
              onEdit(null);
              setProblem(null);
              break;
            case 'commit': {
              if (editing !== id) {
                return;
              }
              const branch = id.endsWith('/');
              const error = invalid(value, branch);
              if (error) {
                setRetry((n) => n + 1);
                setProblem(error);
                return;
              }
              const label = leaf(branch ? folder : id);
              if (!branch && value === label) {
                onEdit(null);
              } else {
                run(commitName(id, label, value));
              }
              break;
            }
            case 'move':
              requestMove(id);
              break;
            case 'delete':
              requestDelete(id);
              break;
          }
        }}
        name="files"
        state={{ colors: accents, current, editing, modal: !!confirmation, problem, retry, rows }}
      />
    );
  }
  function row({ children, detail, empty, id, label }: TreeItem & { empty?: boolean }, index = -1) {
    const branch = !!children;
    const plain = textPaths.has(id);
    const showTitle = !branch && !plain && prefs.fileDetails === 'title';
    const folder = id.slice(0, -1);
    const open = branch && isOpen(id);
    const FolderIcon = open ? FolderOpen : Folder;
    const selected = current === id;
    const nested = index >= 0;
    const rename = editing === id;
    const indent = nested ? 4 + 16 * (tree[index].level - 1) : 8;
    const closeEdit = () => {
      reveal(branch ? folder : id);
      onEdit(null);
      setProblem(null);
      if (document.activeElement?.classList.contains('fileNameEdit')) {
        focusRow(id);
      }
    };
    return (
      <div
        className="fileEntry"
        data-details={showTitle || undefined}
        data-drop={(branch && drop === folder) || undefined}
        data-folder={branch ? folder : undefined}
        data-menu={menu?.id === id || undefined}
        key={id}
        style={{ '--entry-indent': indent + 'px' } as React.CSSProperties}
      >
        <button
          aria-current={!nested && selected ? 'page' : undefined}
          aria-expanded={branch ? open : undefined}
          aria-level={nested ? tree[index].level : undefined}
          aria-posinset={nested ? tree[index].position : undefined}
          aria-selected={nested && !branch ? selected : undefined}
          aria-setsize={nested ? tree[index].size : undefined}
          className={nested ? 'treeEntry' : 'fileRow'}
          data-entry={id}
          disabled={touch && rename}
          draggable={!touch && !branch && !plain && !rename}
          onClick={(event) => {
            event.currentTarget.focus();
            if (branch) {
              toggle(id);
            } else {
              onNavigate(id);
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            if (!rename) {
              setMenu({ anchor: new DOMRect(event.clientX, event.clientY, 0, 0), id });
            }
          }}
          onDragEnd={endDrag}
          onDragStart={(event) => {
            if (branch || plain || rename) {
              event.preventDefault();
              return;
            }
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-notes-file', id);
            startDrag(id);
          }}
          onFocus={plain ? () => preloadFile(id, current) : undefined}
          onKeyDown={(event) => keydown(event, id, index)}
          onPointerEnter={
            plain
              ? (event) => {
                  if (event.pointerType !== 'touch') {
                    preloadFile(id, current);
                  }
                }
              : undefined
          }
          role={nested ? 'treeitem' : undefined}
          tabIndex={(nested && entry !== id) || rename ? -1 : 0}
          title={id}
          type="button"
        >
          {nested && (
            <span className="nkzw-caret">
              {branch && <CaretRight aria-hidden size={12} weight="bold" />}
            </span>
          )}
          {branch ? (
            <FolderIcon
              aria-hidden
              className="folderIcon"
              data-nkzw-accent={prefs.folderColors[folder]}
              size={19}
              weight="duotone"
            />
          ) : pins.has(id) ? (
            <PushPin
              aria-label="Pinned"
              size="var(--entry-icon)"
              weight={showTitle ? 'duotone' : 'fill'}
            />
          ) : (
            <FileText
              aria-hidden
              size="var(--entry-icon)"
              weight={showTitle ? 'light' : 'regular'}
            />
          )}
          <span>{label}</span>
          {showTitle && (
            <small
              aria-hidden={!detail || undefined}
              className={detail ? undefined : 'filePlaceholder'}
            >
              {detail ?? (empty ? 'Draft' : 'No title')}
            </small>
          )}
        </button>
        {touch && !rename && (
          <button
            aria-expanded={menu?.id === id}
            aria-haspopup="menu"
            aria-label={'Actions for ' + label}
            className="entryActions"
            onClick={(event) =>
              setMenu({ anchor: event.currentTarget.getBoundingClientRect(), id })
            }
            type="button"
          >
            <DotsThree aria-hidden size={22} weight="bold" />
          </button>
        )}
        {!touch && branch && !rename && (
          <div className="folderActions">
            <button
              aria-label={'New folder in ' + folder}
              onClick={() => onCreateFolder(folder)}
              tabIndex={entry === id ? 0 : -1}
              title="New folder"
              type="button"
            >
              <FolderPlus aria-hidden size={16} />
            </button>
            <button
              aria-label={'New note in ' + folder}
              onClick={() => createNote(folder)}
              tabIndex={entry === id ? 0 : -1}
              title="New note"
              type="button"
            >
              <NotePencil aria-hidden size={16} />
            </button>
          </div>
        )}
        {rename && (
          <FileNameEditor
            folder={branch}
            name={label}
            onCancel={closeEdit}
            onCommit={async (name, restoreFocus) => {
              const next = await commitName(id, label, name);
              if (restoreFocus) {
                focusRow(next);
              }
            }}
            onError={setProblem}
          />
        )}
      </div>
    );
  }
  const browser = () => (
    <>
      <div
        className="fileBrowser"
        data-drop={drop === '' || undefined}
        data-root-target={(!!dragging && !!parent(dragging)) || undefined}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDrop(null);
          }
        }}
        onDragOver={(event) => {
          const folder = destination(event);
          setDrop(folder);
          if (folder !== null) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={(event) => {
          const path = dragging;
          const folder = destination(event);
          endDrag();
          if (!path || folder === null) {
            return;
          }
          event.preventDefault();
          run(onRelocate(path, { folder }).then(() => reveal(folder + '/')));
        }}
      >
        <div className="browserTop">
          {children}
          {dragging && parent(dragging) && (
            <div className="rootDrop">
              <FolderOpen aria-hidden size={17} weight="duotone" />
              Move to workspace root
            </div>
          )}
        </div>
        <nav
          aria-label="Notes"
          className="navigation"
          onContextMenu={(event) => {
            if (
              event.defaultPrevented ||
              (event.target as Element).closest('input,summary,button,[data-attachment]')
            ) {
              return;
            }
            event.preventDefault();
            setMenu({ anchor: new DOMRect(event.clientX, event.clientY, 0, 0), id: '/' });
          }}
          ref={nav}
        >
          {attached}
          {recent
            ? files.map((item) => row(item))
            : tree.length > 0 && (
                <div aria-label="Files" className="nkzw-tree" role="tree">
                  {tree.map(({ item }, index) => row(item, index))}
                </div>
              )}
          {collapsibleGroups.map((group) => {
            const rows = sections.get(group);
            if (!rows) {
              return null;
            }
            const expanded = sectionExpanded[group] ?? rows.some((item) => item.id === current);
            return (
              <Disclosure
                className="collapsible-section"
                detail={rows.length}
                key={group}
                onToggle={(event) => {
                  if (!search) {
                    onToggle(group, event.currentTarget.open);
                  }
                }}
                open={!!search || rows.some((item) => item.id === editing) || expanded || undefined}
                title={group}
              >
                {rows.map((item) => row(item))}
              </Disclosure>
            );
          })}
          {!attached && !files.length && !tree.length && !sections.size && (
            <p className="empty-search">{search ? 'No matching notes.' : 'No notes yet.'}</p>
          )}
        </nav>
      </div>
      {problem && !confirmation && (
        <div className="fileError" role="alert">
          {problem}
          <button aria-label="Dismiss" onClick={() => setProblem(null)} type="button">
            ×
          </button>
        </div>
      )}
      {menu && (
        <DropdownMenu
          anchor={menu.anchor}
          label="File actions"
          onClose={() => setMenu(null)}
          side={!touch && menu.id.endsWith('/') && menu.id !== '/' ? 'right' : 'bottom'}
        >
          {menu.id.endsWith('/') ? (
            <>
              <DropdownMenu.Item
                onClick={() => {
                  setMenu(null);
                  createNote(menu.id.slice(0, -1));
                }}
              >
                New note
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onClick={() => {
                  setMenu(null);
                  onCreateFolder(menu.id.slice(0, -1));
                }}
              >
                New folder
              </DropdownMenu.Item>
              {menu.id !== '/' && (
                <>
                  <DropdownMenu.Item onClick={() => beginRename(menu.id)}>Rename</DropdownMenu.Item>
                  <div className="nkzw-menu-separator" role="separator" />
                  <div aria-label="Folder color" className="folderColors" role="group">
                    {[null, ...accents].map((color) => {
                      const folder = menu.id.slice(0, -1);
                      const label = color ? color[0].toUpperCase() + color.slice(1) : 'None';
                      const selected = (prefs.folderColors[folder] ?? null) === color;
                      return (
                        <DropdownMenu.Item
                          key={color ?? 'none'}
                          onClick={() => {
                            setMenu(null);
                            onFolderColor(folder, color);
                          }}
                        >
                          <span
                            aria-label={selected ? `${label}, selected` : label}
                            data-nkzw-accent={color ?? undefined}
                            data-selected={selected || undefined}
                            role="img"
                            title={label}
                          >
                            {selected && <Check aria-hidden size={16} weight="bold" />}
                          </span>
                        </DropdownMenu.Item>
                      );
                    })}
                  </div>
                  <div className="nkzw-menu-separator" role="separator" />
                  <DropdownMenu.Item className="deleteFile" onClick={() => requestDelete(menu.id)}>
                    Delete folder…
                  </DropdownMenu.Item>
                </>
              )}
            </>
          ) : (
            <>
              {textPaths.has(menu.id) ? (
                <DropdownMenu.Item
                  onClick={() => {
                    setMenu(null);
                    onNavigate(menu.id);
                  }}
                >
                  Open
                </DropdownMenu.Item>
              ) : (
                <DropdownMenu.Item onClick={() => beginRename(menu.id)}>Rename</DropdownMenu.Item>
              )}
              {!textPaths.has(menu.id) && destinations(menu.id).length > 0 && (
                <DropdownMenu.Item onClick={() => requestMove(menu.id)}>Move to…</DropdownMenu.Item>
              )}
              {window.meetings?.share && !window.meetings.isIOS && (
                <DropdownMenu.Item
                  onClick={() => {
                    setMenu(null);
                    run(window.meetings!.share!(menu.id, true));
                  }}
                >
                  {fileManagerLabel()}
                </DropdownMenu.Item>
              )}
              {!textPaths.has(menu.id) && (
                <DropdownMenu.Item className="deleteFile" onClick={() => requestDelete(menu.id)}>
                  Delete…
                </DropdownMenu.Item>
              )}
            </>
          )}
        </DropdownMenu>
      )}
    </>
  );
  return (
    <>
      {window.meetings?.surface ? nativeFiles() : browser()}
      {confirmation && 'issue' in confirmation && (
        <Dialog
          className="noteDialog"
          description={confirmation.issue}
          footer={
            <>
              <Button onClick={() => closeDialog(false)}>Close</Button>
              {window.meetings?.share && !touch && (
                <Button
                  action={async () => {
                    try {
                      await window.meetings!.share!(confirmation.path + '/', true);
                      closeDialog(false);
                    } catch (error) {
                      setProblem(fileError(error));
                    }
                  }}
                  variant="primary"
                >
                  {fileManagerLabel()}
                </Button>
              )}
            </>
          }
          onOpenChange={closeDialog}
          open
          size="small"
          title={'Can’t delete folder “' + leaf(confirmation.path) + '”'}
        >
          {problem && <div role="alert">{problem}</div>}
        </Dialog>
      )}
      {confirmation && !('issue' in confirmation) && (
        <Dialog
          action={async () => {
            try {
              const { path } = confirmation;
              if ('plan' in confirmation) {
                await onDeleteFolder(confirmation.plan);
              } else if ('document' in confirmation) {
                if (needsDownload) {
                  const state = await window.meetings?.cloud?.(path, 'download');
                  if (!state || state.error) {
                    throw new Error(state?.error || 'Could not start the download.');
                  }
                  onNavigate(path);
                } else {
                  await onDelete(confirmation.document);
                }
              } else {
                await onRelocate(path, { folder: confirmation.folder });
                reveal(confirmation.folder + '/');
              }
            } catch (error) {
              if ('plan' in confirmation) {
                confirm({ issue: fileError(error), path: confirmation.path });
              } else {
                setProblem(fileError(error));
              }
              return false;
            }
          }}
          className="noteDialog"
          confirmLabel={
            needsDownload ? 'Download' : confirmation.folder === undefined ? 'Delete' : 'Move'
          }
          description={
            deleting ? (
              <span className="deleteMessage">
                <span hidden={!!problem}>
                  {needsDownload
                    ? 'Download this note to review it before deleting it.'
                    : window.meetings && !window.meetings.isIOS
                      ? 'This moves the file to the Trash.'
                      : 'This permanently deletes the file.'}
                  {!needsDownload &&
                    hasOfflineNotes &&
                    ' Only downloaded notes can be checked for links.'}
                </span>
                {problem && (
                  <span className="fileError" role="alert">
                    {problem}
                  </span>
                )}
                <span role="status">{needsDownload ? 'Starting download…' : 'Deleting…'}</span>
              </span>
            ) : 'plan' in confirmation ? (
              <span className="deleteMessage">
                <span>{folderDescription(confirmation.plan)}</span>
                <span role="status">Deleting…</span>
              </span>
            ) : undefined
          }
          onOpenChange={closeDialog}
          open
          size="small"
          title={
            confirmation.folder === undefined
              ? (needsDownload
                  ? 'Download “'
                  : 'plan' in confirmation
                    ? 'Delete folder “'
                    : 'Delete “') +
                leaf(confirmation.path) +
                '”?'
              : 'Move “' + leaf(confirmation.path) + '”'
          }
          tone={!needsDownload && confirmation.folder === undefined ? 'danger' : 'neutral'}
        >
          {confirmation.folder !== undefined && (
            <Select
              aria-label="Destination folder"
              onChange={(folder) => confirm({ ...confirmation, folder })}
              value={confirmation.folder}
            >
              {destinations(confirmation.path).map((folder) => (
                <option key={folder} value={folder}>
                  {folder.replaceAll('/', ' › ') || 'Workspace root'}
                </option>
              ))}
            </Select>
          )}
          {!deleting && problem && <div role="alert">{problem}</div>}
        </Dialog>
      )}
    </>
  );
}
