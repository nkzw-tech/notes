import { Button, FileUpload, SegmentedControl } from '@nkzw/design';
import { MarkdownSource } from '@nkzw/design-editor/source';
import { useEffect, useState } from 'react';
import { FilePdf } from './symbols.ts';

async function files(key: string, file?: File): Promise<Array<File>> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('notes.attachments', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('ink');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<Array<File>>((resolve, reject) => {
      const tx = db.transaction('ink', file ? 'readwrite' : 'readonly');
      const store = tx.objectStore('ink');
      const request = store.get(key);
      let result: Array<File> = [];
      request.onsuccess = () => {
        result = request.result ?? [];
        if (file) {
          result.push(file);
          store.put(result, key);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function exportPDF(blob: Blob, name: string) {
  if (window.meetings?.sendPDF) {
    const reader = new FileReader();
    const data = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    await window.meetings.sendPDF(name, data);
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20_000);
  }
}
export function Annotations({
  append,
  close,
  id,
}: {
  append: (text: string) => Promise<boolean>;
  close: () => void;
  id: string;
}) {
  const [file, select] = useState<File | null>(null);
  const [method, set] = useState('Keep the ink');
  const [text, edit] = useState('');
  const [saved, show] = useState<Array<File>>([]);
  const [error, fail] = useState('');
  useEffect(() => {
    void files(id).then(show, () => fail('This device cannot store attachments.'));
  }, [id]);
  return (
    <div className="col">
      <SegmentedControl
        label="Import"
        onChange={set}
        options={['Keep the ink', 'Converted text'].map((value) => ({ label: value, value }))}
        value={method}
      />
      {method === 'Keep the ink' ? (
        <>
          <p>Export the annotated PDF from reMarkable and attach it on this device.</p>
          <FileUpload
            accept="application/pdf,.pdf"
            label="Annotated PDF"
            onChange={select}
            value={file}
          />
          <Button
            action={async () => {
              if (!file) {
                return;
              }
              try {
                if ((await file.slice(0, 5).text()) !== '%PDF-') {
                  throw new Error();
                }
                show(await files(id, file));
                select(null);
                fail('');
              } catch {
                fail('Could not keep this PDF. Check the format and available space.');
              }
            }}
            disabled={!file}
          >
            Attach PDF
          </Button>
          {saved.map((f, i) => (
            <Button action={() => exportPDF(f, f.name)} icon={<FilePdf />} key={i}>
              {f.name}
            </Button>
          ))}
        </>
      ) : (
        <>
          <p>Convert handwriting to text on your tablet, then paste and review it here.</p>
          <MarkdownSource ariaLabel="Converted handwriting" onChange={edit} value={text} />
          <Button
            action={async () => {
              if (await append(text.trim())) {
                close();
              } else {
                fail('Check the note for a save conflict.');
              }
            }}
            disabled={!text.trim()}
          >
            Append to note
          </Button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
