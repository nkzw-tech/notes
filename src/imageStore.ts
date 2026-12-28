// Keep the image out of both Markdown and the synchronous settings store.
export async function imageStore(id: string, change?: Blob | null): Promise<Blob | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('notes.covers', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('images');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('images', change === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('images');
      const read = change === undefined ? store.get(id) : null;
      if (change === null) {
        store.delete(id);
      } else if (change) {
        store.put(change, id);
      }
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
