export type SavedVersion = { content: string; time: number };

const limit = 20;
const maxBytes = 32 * 1024 * 1024;
let pending = Promise.resolve();
let unavailable = false;

function openHistory() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('idee.history', 1);
    request.onupgradeneeded = () => {
      const versions = request.result.createObjectStore('versions', {
        autoIncrement: true,
        keyPath: 'id',
      });
      versions.createIndex('note', 'note');
      versions.createIndex('retention', ['id', 'note', 'bytes']);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Keep history in this installation's private database. Only keys are read
// for eviction, even when a note contains several megabytes of text.
async function store(note: string, version: SavedVersion) {
  const db = await openHistory();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('versions', 'readwrite');
      const versions = tx.objectStore('versions');
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve();
      const latest = versions.index('note').openCursor(note, 'prev');
      latest.onsuccess = () => {
        if (latest.result?.value.content === version.content) {
          return;
        }
        const bytes = version.content.length * 2;
        versions.add({ ...version, bytes, note });
        const entries = versions.index('retention').openKeyCursor(null, 'prev');
        let count = 0;
        let total = 0;
        let size = 0;
        entries.onsuccess = () => {
          const entry = entries.result;
          if (!entry) {
            return;
          }
          const [, path, length] = entry.key as [number, string, number];
          if ((path === note && ++count > limit) || total >= 300 || size + length > maxBytes) {
            versions.delete(entry.primaryKey);
          } else {
            total++;
            size += length;
          }
          entry.continue();
        };
      };
    });
  } finally {
    db.close();
  }
}

export function checkpoint(root: string, path: string, content: string) {
  if (!root || !path || !content || typeof indexedDB === 'undefined') {
    return;
  }
  const note = JSON.stringify([root, path]);
  const time = Date.now();
  // Never block typing, save acknowledgements or closing on history maintenance.
  pending = pending
    .then(() => store(note, { content, time }))
    .catch(() => {
      unavailable = true;
    });
}

export async function versionsFor(root: string, path: string) {
  await pending;
  if (unavailable) {
    unavailable = false;
    throw Error('History storage failed.');
  }
  const db = await openHistory();
  try {
    return await new Promise<Array<SavedVersion>>((resolve, reject) => {
      const versions = db.transaction('versions').objectStore('versions');
      const request = versions.index('note').getAll(JSON.stringify([root, path]));
      request.onsuccess = () => resolve(request.result.reverse());
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
