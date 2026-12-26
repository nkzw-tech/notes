import { Button, FileUpload } from '@nkzw/design';
import { useEffect, useState } from 'react';
import { Landscape } from './Art.tsx';
import type { Preferences } from './Workspace.tsx';

// Numbers are illustrations explicitly chosen in earlier versions.
export type Cover = number | string;

export function coverFor(path: string, prefs: Preferences): Cover | null {
  const cover = prefs.covers[path];
  return typeof cover === 'string' || (Number.isInteger(cover) && cover >= 0 && cover < 6)
    ? cover
    : null;
}

// Keep the image out of both Markdown and the synchronous settings store.
async function imageStore(id: string, change?: Blob | null): Promise<Blob | undefined> {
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

export function discardCover(id: string) {
  return imageStore(id, null);
}

async function prepareImage(file: File) {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error('Choose a photo, such as a JPEG or PNG.');
  }
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('Could not open this image. Try a JPEG or PNG.');
  });
  const canvas = document.createElement('canvas');
  try {
    // Keep the central crop used by the widest and tallest cover layouts.
    const height = Math.min(image.height, image.width);
    const width = Math.min(image.width, height * 5);
    const scale = Math.min(1, 1920 / width, 1200 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not prepare the cover.');
    }
    context.drawImage(
      image,
      (image.width - width) / 2,
      (image.height - height) / 2,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  } finally {
    image.close();
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not prepare the cover.'))),
      'image/webp',
      0.9,
    );
  });
}

function Photo({ source }: { source: string | Blob }) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let disposed = false;
    let url: string | undefined;
    const load = async () => {
      const blob = typeof source === 'string' ? await imageStore(source) : source;
      if (!disposed) {
        url = blob && URL.createObjectURL(blob);
        setUrl(url ?? null);
      }
    };
    void load().catch(() => {
      if (!disposed) {
        setUrl(null);
      }
    });
    return () => {
      disposed = true;
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [source]);
  return url === null ? null : <img alt="" className="land" src={url} />;
}

export function CoverImage({ cover }: { cover: Cover }) {
  return typeof cover === 'number' ? (
    <Landscape index={cover} />
  ) : (
    <Photo key={cover} source={cover} />
  );
}

export function CoverPicker({
  cover,
  onChange,
}: {
  cover: Cover | null;
  onChange: (cover: string | null) => void;
}) {
  const [selection, setSelection] = useState<{ file: File; image: Blob } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (image: Blob | null) => {
    setBusy(true);
    try {
      const id = image && crypto.randomUUID();
      if (image && id) {
        await imageStore(id, image);
      }
      onChange(id);
    } catch {
      setError('Could not save this cover. Check the available storage on this device.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {(selection || cover !== null) && (
        <div className="coverPreview">
          {selection ? (
            <Photo source={selection.image} />
          ) : (
            cover !== null && <CoverImage cover={cover} />
          )}
        </div>
      )}
      <FileUpload
        accept="image/*"
        action={async (file) => {
          setError('');
          try {
            setSelection(file ? { file, image: await prepareImage(file) } : null);
          } catch (error) {
            setSelection(null);
            setError(error instanceof Error ? error.message : 'Could not open this image.');
          }
        }}
        chooseLabel="Choose image"
        disabled={busy}
        label="Drop an image here"
        value={selection?.file ?? null}
      />
      {error && <p role="alert">{error}</p>}
      {(cover !== null || selection) && (
        <div className="row between">
          {cover !== null && (
            <Button action={() => save(null)} disabled={busy} variant="quiet">
              Remove cover
            </Button>
          )}
          {selection && (
            <Button action={() => save(selection.image)} disabled={busy}>
              Use as cover
            </Button>
          )}
        </div>
      )}
    </>
  );
}
