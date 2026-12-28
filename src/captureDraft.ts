import { imageStore } from './imageStore.ts';

export type Mode = 'Document' | 'Markdown';
export type Note = { ending: string; hash: string; heading?: string; path: string };
export type Draft = {
  attachment?: string;
  baseHash?: string;
  id: string;
  path?: string;
  text: string;
  useDefault?: boolean;
};
export type Workspace = {
  name: string;
  path?: string;
  placement?: 'append' | 'prepend';
  root: string;
};
export type CaptureAPI = {
  close: () => void;
  destination: (path: string) => Promise<Pick<Draft, 'path' | 'baseHash'>>;
  list: () => Promise<Array<Note>>;
  mode: (path?: string) => Promise<Mode>;
  onDismiss: (close: () => void) => () => void;
  onSession: (callback: (workspace: Workspace | null) => Promise<void>) => void;
  open: (path?: string) => Promise<void>;
  ready: () => void;
  resize: (wide: boolean) => void;
  save: (
    draft: Draft & { image?: { data: string; name: string }; placement?: 'append' | 'prepend' },
    expand: boolean,
  ) => Promise<string>;
};

export const message = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^.*?Error: /, '') : 'Couldn’t save the capture.';
export const draftKey = (root: string) => 'idee.capture.' + root;
export function dataURL(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export async function loadCapture(api: CaptureAPI, workspace: Workspace) {
  const stored = localStorage.getItem(draftKey(workspace.root));
  const recovered: (Draft & { source?: string }) | null = stored ? JSON.parse(stored) : null;
  // Bring drafts from the former separate link field into the editable text.
  if (recovered?.source) {
    recovered.text = [recovered.text, '<' + recovered.source.trim() + '>']
      .filter(Boolean)
      .join('\n\n');
    delete recovered.source;
  }
  const initial: Draft =
    recovered && (recovered.text || recovered.attachment)
      ? recovered
      : { id: crypto.randomUUID(), path: workspace.path, text: '', useDefault: true };
  if (initial.path && (initial.useDefault ?? initial.path === workspace.path)) {
    const target = await api.destination(initial.path);
    initial.useDefault = true;
    initial.path = target.path;
    // A recovered preview must still reject changes made since it was opened.
    initial.baseHash = target.baseHash ? (initial.baseHash ?? target.baseHash) : undefined;
  }
  const initialMode = await api.mode(initial.path);
  const file = initial.attachment
    ? await imageStore(initial.attachment).catch(() => undefined)
    : undefined;
  return {
    initial,
    initialMode,
    thumbnail: file ? await dataURL(file).catch(() => undefined) : undefined,
    workspace,
  };
}
