import { Button, DropdownMenu } from '@nkzw/design';
import { CaretRightIcon as CaretRight } from '@phosphor-icons/react/CaretRight';
import { PushPinIcon as PushPin } from '@phosphor-icons/react/PushPin';
import { PushPinSlashIcon as PushPinSlash } from '@phosphor-icons/react/PushPinSlash';
import { XIcon as X } from '@phosphor-icons/react/X';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './fileTabs.css';

const basename = (path: string) => path.split(/[\\/]/).at(-1)!;
const parent = (path: string) =>
  path.slice(0, Math.max(0, path.lastIndexOf('/'), path.lastIndexOf('\\')));

export type FileNavigation = {
  active: string;
  close: (path: string) => void;
  formatPath?: (path: string) => string;
  open: (path: string) => void;
  pinLabels?: { pin: string; unpin: string };
  pinnedCount?: number;
  pins?: ReadonlyArray<string>;
  preload?: (path: string, active: string) => void;
  renderIcon?: (path: string) => ReactNode;
  reorder: (paths: Array<string>) => void;
  tabs: Array<string>;
  togglePin?: (path: string) => void;
};

export function groupFileTabs(paths: Array<string>, pins: ReadonlyArray<string>) {
  if (!pins.length) {
    return { pinnedCount: 0, tabs: paths };
  }
  const pinned = new Set(pins);
  const left = paths.filter((path) => pinned.has(path));
  return {
    pinnedCount: left.length,
    tabs: [...left, ...paths.filter((path) => !pinned.has(path))],
  };
}

export function FileStrip({
  formatLabel = basename,
  nav,
  sidebar = false,
}: {
  formatLabel?: (path: string) => string;
  nav: FileNavigation;
  sidebar?: boolean;
}) {
  const [folded, fold] = useState(false);
  const [menu, setMenu] = useState<{ anchor: DOMRectReadOnly; path: string } | null>(null);
  const items = nav.tabs;
  const pinned = sidebar || nav.pins ? [] : items.slice(0, nav.pinnedCount ?? 0);
  const regular = items.slice(pinned.length);
  if (!items.length) {
    return null;
  }
  const openMenu =
    !sidebar && nav.togglePin
      ? (path: string, anchor: DOMRectReadOnly) => setMenu({ anchor, path })
      : undefined;
  const isPinned = menu && (nav.pins ?? pinned).includes(menu.path);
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
      {!folded && (
        <>
          {pinned.length > 0 && (
            <TabGroup
              formatLabel={formatLabel}
              nav={nav}
              onContextMenu={openMenu}
              paths={pinned}
              pinned
            />
          )}
          {regular.length > 0 && (
            <TabGroup
              formatLabel={formatLabel}
              nav={nav}
              onContextMenu={openMenu}
              paths={regular}
              sidebar={sidebar}
            />
          )}
        </>
      )}
      {menu && items.includes(menu.path) && (
        <DropdownMenu
          anchor={menu.anchor}
          className="noteTabMenu"
          label={formatLabel(menu.path)}
          onClose={() => setMenu(null)}
        >
          <DropdownMenu.Item
            onClick={() => {
              setMenu(null);
              nav.togglePin?.(menu.path);
            }}
          >
            {isPinned ? <PushPinSlash /> : <PushPin />}
            {isPinned ? (nav.pinLabels?.unpin ?? 'Unpin tab') : (nav.pinLabels?.pin ?? 'Pin tab')}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onClick={() => {
              setMenu(null);
              nav.close(menu.path);
            }}
          >
            <X />
            Close tab
          </DropdownMenu.Item>
        </DropdownMenu>
      )}
    </nav>
  );
}

function TabGroup({
  formatLabel,
  nav,
  onContextMenu,
  paths,
  pinned: grouped = false,
  sidebar = false,
}: {
  formatLabel: (path: string) => string;
  nav: FileNavigation;
  onContextMenu?: (path: string, anchor: DOMRectReadOnly) => void;
  paths: Array<string>;
  pinned?: boolean;
  sidebar?: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const movable = !sidebar && paths.length > 1;
  const activeIndex = paths.indexOf(nav.active);
  useLayoutEffect(() => {
    if (!sidebar) {
      active.current?.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }, [activeIndex, nav.active, sidebar]);

  const move = useCallback(
    (from: string, to: string) => {
      if (from === to || !paths.includes(from) || !paths.includes(to)) {
        return;
      }
      const next = [...nav.tabs];
      const position = next.indexOf(to);
      next.splice(next.indexOf(from), 1);
      next.splice(position, 0, from);
      nav.reorder(next);
    },
    [nav, paths],
  );

  // Keep a drop target in the gaps, the unused strip and just beyond its ends.
  // Never intercept external files or a drag from another tab group.
  useEffect(() => {
    const row = group.current;
    if (!dragged || !row) {
      return;
    }
    const accept = (event: DragEvent) => {
      const element = event.target as Element | null;
      const targetGroup = element?.closest?.('.fileTabGroup');
      if (targetGroup && targetGroup !== row) {
        return;
      }
      const bounds = row.getBoundingClientRect();
      const x = event.clientX;
      if (
        !targetGroup &&
        (event.clientY < bounds.top - 8 ||
          event.clientY > bounds.bottom + 8 ||
          x < bounds.left - 48 ||
          x > bounds.right + 64)
      ) {
        return;
      }
      const item = element?.closest?.('.projectItem');
      const items = Array.from(row.children);
      const index =
        item && targetGroup === row
          ? items.indexOf(item)
          : items.findIndex((node) => x < node.getBoundingClientRect().right);
      const to = paths[index < 0 || (bounds.width && x >= bounds.right) ? paths.length - 1 : index];
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move';
      }
      if (event.type === 'drop') {
        move(dragged, to);
        setDragged(null);
        setOver(null);
      } else {
        setOver(to);
        if (x >= bounds.right - 16) {
          row.scrollLeft += 28;
        } else if (x <= bounds.left + 16) {
          row.scrollLeft -= 28;
        }
      }
    };
    document.addEventListener('dragover', accept);
    document.addEventListener('drop', accept);
    return () => {
      document.removeEventListener('dragover', accept);
      document.removeEventListener('drop', accept);
    };
  }, [dragged, move, paths]);

  const tabs = paths.map((path, index) => {
    const current = path === nav.active;
    const pinned = grouped || (!sidebar && !!nav.pins?.includes(path));
    const label = nav.formatPath?.(path) ?? path;
    const duplicate = nav.tabs.some((p) => p !== path && basename(path) === basename(p));
    return (
      <div
        className="projectItem"
        data-current={current}
        data-dragging={dragged === path || undefined}
        data-insert={
          dragged && dragged !== path && over === path
            ? paths.indexOf(dragged) < index
              ? 'after'
              : 'before'
            : undefined
        }
        key={path}
        onContextMenu={
          onContextMenu
            ? (event) => {
                event.preventDefault();
                onContextMenu?.(
                  path,
                  event.clientX || event.clientY
                    ? new DOMRect(event.clientX, event.clientY, 0, 0)
                    : event.currentTarget.getBoundingClientRect(),
                );
              }
            : undefined
        }
      >
        <button
          aria-current={current ? 'page' : undefined}
          aria-haspopup={onContextMenu ? 'menu' : undefined}
          aria-keyshortcuts={
            [
              ...(movable ? ['Alt+Shift+ArrowLeft', 'Alt+Shift+ArrowRight'] : []),
              ...(onContextMenu ? ['Shift+F10'] : []),
            ].join(' ') || undefined
          }
          aria-label={label}
          draggable={movable}
          onClick={() => nav.open(path)}
          onDragEnd={() => {
            setDragged(null);
            setOver(null);
          }}
          onDragStart={(event) => {
            if (!movable) {
              event.preventDefault();
              return;
            }
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-idee-tab', 'move');
            setDragged(path);
          }}
          onFocus={() => nav.preload?.(path, nav.active)}
          onKeyDown={(event) => {
            if (
              onContextMenu &&
              (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
            ) {
              event.preventDefault();
              onContextMenu(path, event.currentTarget.getBoundingClientRect());
              return;
            }
            if (!movable || !event.altKey || !event.shiftKey) {
              return;
            }
            const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (delta && paths[index + delta]) {
              event.preventDefault();
              move(path, paths[index + delta]);
            }
          }}
          onPointerEnter={(event) => {
            if (event.pointerType !== 'touch' && !dragged) {
              nav.preload?.(path, nav.active);
            }
          }}
          ref={current ? active : undefined}
          title={label}
          type="button"
        >
          {pinned ? (
            nav.togglePin ? null : (
              <PushPin aria-hidden className="projectIcon" size={16} weight="fill" />
            )
          ) : (
            nav.renderIcon?.(path)
          )}
          <span>{formatLabel(path)}</span>
          {duplicate && <small>{parent(label)}</small>}
        </button>
        {nav.togglePin && pinned && (
          <Button
            aria-label={'Unpin ' + label}
            aria-pressed={pinned}
            className="tabPin"
            icon={<PushPin weight="fill" />}
            iconOnly
            onClick={() => nav.togglePin?.(path)}
            title={nav.pinLabels?.unpin ?? 'Unpin tab'}
            variant="quiet"
          />
        )}
        <Button
          aria-label={'Close ' + label}
          icon={<X />}
          iconOnly
          onClick={() => nav.close(path)}
          variant="quiet"
        />
      </div>
    );
  });
  return sidebar ? (
    tabs
  ) : (
    <div
      aria-label={grouped ? 'Pinned tabs' : nav.pinnedCount ? 'Other tabs' : 'Tabs'}
      className="fileTabGroup"
      data-pinned={grouped}
      ref={group}
      role="group"
    >
      {tabs}
    </div>
  );
}
