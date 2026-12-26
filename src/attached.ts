export type AttachedFolder = {
  id: string;
  mode: 'Markdown' | 'Document';
  name: string;
  view: 'open' | 'tree';
};
export type FolderAction = AttachedFolder['mode'] | AttachedFolder['view'] | 'close' | 'window';
export const prefix = (folder: AttachedFolder) => ':' + folder.id + '/';
export const isAttached = (path: string) => path.startsWith(':');
export const folderFor = (path: string, folders: Array<AttachedFolder>) =>
  isAttached(path) ? folders.find((folder) => path.startsWith(prefix(folder))) : undefined;
export function displayPath(path: string, folders: Array<AttachedFolder>) {
  const folder = folderFor(path, folders);
  return folder
    ? folder.name + '/' + path.slice(prefix(folder).length)
    : isAttached(path)
      ? path.slice(path.indexOf('/') + 1)
      : path;
}
