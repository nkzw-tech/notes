import type { EditorMode } from './PersistentMarkdownEditor.tsx';
import { readSidebarCollapsed, writeSidebarCollapsed } from './sidebarVisibility.ts';
import { readSidebarWidth, writeSidebarWidth } from './sidebarWidth.ts';

export const collapsibleGroups = [
  'Reports',
  'Interviews',
  'Meetings Overview',
  'Upcoming Meetings',
  'People',
  'Archive',
] as const;

export type CollapsibleGroup = (typeof collapsibleGroups)[number];
export type WindowLayout = {
  editorMode?: EditorMode;
  sectionExpanded: Partial<Record<CollapsibleGroup, boolean>>;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  textSizeOffset?: number;
};

export const textSizeRange = { base: 15, max: 20, min: -5 };

const sectionStorageKey = (group: CollapsibleGroup) =>
  `notes.sidebar.${group.toLocaleLowerCase().replaceAll(' ', '-')}.expanded`;

const modeKey = 'notes.editorMode';

const lastNoteKey = (root: string) => 'notes.lastNote:' + root;

export function readLastNote(root: string) {
  try {
    return localStorage.getItem(lastNoteKey(root));
  } catch {
    return null;
  }
}

export function rememberLastNote(root: string, path: string | null) {
  try {
    if (path) {
      localStorage.setItem(lastNoteKey(root), path);
    } else {
      localStorage.removeItem(lastNoteKey(root));
    }
  } catch {
    // A storage failure must never prevent opening or editing a note.
  }
}

function initialEditorMode(root?: string): EditorMode | undefined {
  try {
    // Desktop windows inherit their layout through Electron. Browser tabs and
    // iOS keep their own session and use the device default only at startup.
    const mode =
      (!window.meetings?.updateWindowState
        ? (sessionStorage.getItem(modeKey) ?? localStorage.getItem(modeKey))
        : null) ??
      (root && JSON.parse(localStorage.getItem('notes.settings:' + root) ?? 'null')?.mode);
    return mode === 'Document' || mode === 'Markdown' || mode === 'Split' ? mode : undefined;
  } catch {
    return undefined;
  }
}

export const readWindowLayout = (root?: string): WindowLayout => {
  const saved = window.meetings?.initialWindowLayout;
  const editorMode = saved?.editorMode ?? initialEditorMode(root);
  if (saved) {
    return { ...saved, editorMode, sectionExpanded: { ...saved.sectionExpanded } };
  }
  // Migrate existing global preferences the first time a desktop window is opened.
  const sectionExpanded: WindowLayout['sectionExpanded'] = {};
  for (const group of collapsibleGroups) {
    try {
      const value = window.localStorage.getItem(sectionStorageKey(group));
      if (value !== null) {
        sectionExpanded[group] = value === 'true';
      }
    } catch {
      // Fall back to the default section state when local storage is unavailable.
    }
  }
  let sidebarWidth = 310;
  let sidebarCollapsed = false;
  try {
    sidebarWidth = readSidebarWidth();
    sidebarCollapsed = readSidebarCollapsed();
  } catch {
    // Keep default sidebar preferences when local storage is unavailable.
  }
  return { editorMode, sectionExpanded, sidebarCollapsed, sidebarWidth };
};

export const persistWindowLayout = (
  layout: WindowLayout,
  activePath?: string | null,
  files?: { tabs: Array<string>; textPath: string | null },
) => {
  if (window.meetings?.updateWindowState) {
    window.meetings.updateWindowState({ activePath, layout, ...files });
    return;
  }
  // Browser previews keep their existing local preferences.
  try {
    if (layout.editorMode) {
      sessionStorage.setItem(modeKey, layout.editorMode);
      localStorage.setItem(modeKey, layout.editorMode);
    }
    writeSidebarCollapsed(layout.sidebarCollapsed);
    writeSidebarWidth(layout.sidebarWidth);
    for (const group of collapsibleGroups) {
      if (layout.sectionExpanded[group] !== undefined) {
        window.localStorage.setItem(
          sectionStorageKey(group),
          String(layout.sectionExpanded[group]),
        );
      }
    }
  } catch {
    // Browser layout persistence is best effort when storage is unavailable or full.
  }
};
