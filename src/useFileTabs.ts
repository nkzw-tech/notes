import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { isAttached, folderFor, prefix, type AttachedFolder } from './attached.ts';
import type { MeetingDocument, StoredDocument } from './content.ts';
import { readRecoveryDraft, textDraftStorage } from './draftRecovery.ts';
import type { EditableMarkdownHandle } from './EditableMarkdown.tsx';
import { isMarkdown, groupFileTabs, needsTextRead, type Navigation } from './ProjectFiles.tsx';
import { useNotesWindow } from './state.ts';

type Editor = RefObject<EditableMarkdownHandle | null>;
export function useFileTabs(
  documents: Array<MeetingDocument>,
  note: string,
  pins: ReadonlyArray<string>,
  markdown: Editor,
  navigate: (path: string | null) => void,
) {
  const { actions, state } = useNotesWindow();
  const { openFile, setCompanion, setLoadError, setTabs, setTextPath } = actions;
  const [openedFile, setOpenedFile] = useState<StoredDocument>();
  const { attachments, tabs, textPath } = state;
  const text = useRef<EditableMarkdownHandle>(null);
  const active = textPath || note;
  const { pinnedCount, tabs: visible } = useMemo(() => {
    const names = new Set(documents.map((d) => d.path));
    const remaining = tabs.filter((p) =>
      isAttached(p) ? !!folderFor(p, attachments) : !isMarkdown(p) || names.has(p),
    );
    if (
      active &&
      (window.meetings?.project || remaining.length || textPath) &&
      !remaining.includes(active)
    ) {
      remaining.push(active);
    }
    return groupFileTabs(remaining, pins);
  }, [active, attachments, tabs, textPath, documents, pins]);
  const flushText = useCallback(async () => {
    if (!textPath) {
      return true;
    }
    if (!text.current) {
      return !readRecoveryDraft(textDraftStorage);
    }
    return (await text.current.flush()) && !text.current?.hasUnsavedChanges();
  }, [textPath]);
  const pending = useRef(0);
  const recordTab = useCallback(
    (path: string | null, closing?: string) => {
      setTabs((previous) => {
        // Flushing a blank editor may have added its first tab while we waited.
        const files = new Set(active ? visible : previous);
        if (active) {
          files.add(active);
        }
        if (path) {
          files.add(path);
        }
        if (closing) {
          files.delete(closing);
        }
        return [...files];
      });
    },
    [active, setTabs, visible],
  );
  const switchFile = useCallback(
    async (path: string | null, closing?: string) => {
      const id = ++pending.current;
      if (textPath && !(await flushText())) {
        return;
      }
      if (
        markdown.current &&
        (!(await markdown.current.flush()) || markdown.current?.hasUnsavedChanges())
      ) {
        return;
      }
      if (id !== pending.current) {
        return;
      }
      // Keep the previous editor mounted while the next file is being read.
      // A later click or an edit during the read takes precedence.
      const read = !!path && needsTextRead(path);
      if (read && path !== textPath) {
        let next: StoredDocument;
        try {
          next = await window.meetings!.readText!(path);
        } catch (error) {
          if (id === pending.current) {
            setLoadError(error instanceof Error ? error.message : 'Could not open the file.');
          }
          return;
        }
        if (
          id !== pending.current ||
          text.current?.hasUnsavedChanges() ||
          markdown.current?.hasUnsavedChanges()
        ) {
          return;
        }
        setOpenedFile(next);
      } else if (!read) {
        setOpenedFile(undefined);
      }
      recordTab(path, closing);
      openFile(path, read);
      if (!read && path !== note) {
        navigate(path);
      }
    },
    [flushText, markdown, navigate, note, openFile, recordTab, setLoadError, textPath],
  );

  async function closeFolder(folder: AttachedFolder) {
    const belongs = (path: string) => path.startsWith(prefix(folder));
    const id = ++pending.current;
    const current = belongs(active);
    if (current && !(await flushText())) {
      throw Error('Resolve unsaved changes before closing the folder.');
    }
    if (id !== pending.current) {
      return;
    }
    setTabs((prev) => prev.filter((path) => !belongs(path)));
    if (current) {
      setOpenedFile(undefined);
      const file = window.meetings?.fileName;
      setTextPath(file && !isMarkdown(file) ? file : null);
      setCompanion(false);
    }
    await window.meetings?.folderAction?.(folder.id, 'close');
  }

  const close = useCallback(
    (path: string) => {
      if (path !== active) {
        setTabs(visible.filter((p) => p !== path));
        return;
      }
      const index = visible.indexOf(path);
      const next = visible[index + 1] ?? visible[index - 1] ?? window.meetings?.fileName ?? null;
      void switchFile(next, path);
    },
    [active, setTabs, switchFile, visible],
  );

  useEffect(() => {
    const unsubscribe = window.meetings?.onCloseTab?.(() => close(active));
    function cycle(event: KeyboardEvent) {
      if (document.querySelector('[role=dialog]')) {
        return;
      }
      if (
        (!window.meetings?.fileName || attachments.length > 0) &&
        visible.length > 0 &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'w'
      ) {
        event.preventDefault();
        close(active);
        return;
      }
      if (visible.length < 2) {
        return;
      }
      const delta =
        event.ctrlKey && event.key === 'Tab'
          ? event.shiftKey
            ? -1
            : 1
          : (event.metaKey || event.ctrlKey) && event.shiftKey
            ? event.code === 'BracketLeft'
              ? -1
              : event.code === 'BracketRight'
                ? 1
                : 0
            : 0;
      if (!delta) {
        return;
      }
      event.preventDefault();
      void switchFile(visible[(visible.indexOf(active) + visible.length + delta) % visible.length]);
    }
    window.addEventListener('keydown', cycle, true);
    return () => {
      unsubscribe?.();
      window.removeEventListener('keydown', cycle, true);
    };
  }, [visible, close, active, switchFile, attachments]);

  const nav: Navigation = {
    active,
    close,
    folders: attachments,
    open: (path) => void switchFile(path),
    pinnedCount,
    reorder: setTabs,
    tabs: visible,
  };
  return { closeFolder, flushText, nav, openedFile, recordTab, switchFile, text };
}
