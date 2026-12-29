import { Dialog, Select } from '@nkzw/design';
import { diffLines } from 'diff';
import { useEffect, useState } from 'react';
import { versionsFor, type SavedVersion } from './noteHistory.ts';
import './versionHistory.css';

export default function VersionHistory({
  current,
  onClose,
  onRestore,
  path,
  root,
}: {
  current: string;
  onClose: () => void;
  onRestore: (content: string) => Promise<boolean>;
  path: string;
  root: string;
}) {
  const [versions, setVersions] = useState<Array<SavedVersion>>();
  const [index, select] = useState(0);
  const [error, fail] = useState('');
  useEffect(() => {
    let cancelled = false;
    void versionsFor(root, path).then(
      (items) => {
        if (!cancelled) {
          setVersions(items.filter(({ content }) => content !== current));
        }
      },
      () => fail('Couldn’t load version history on this device.'),
    );
    return () => {
      cancelled = true;
    };
  }, [root, path, current]);

  const selected = versions?.[index];
  const changes =
    selected && diffLines(current, selected.content, { maxEditLength: 800, timeout: 40 });
  return (
    <Dialog
      className="noteDialog"
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      size="wide"
      title="Version history"
      {...(selected
        ? {
            action: async () => {
              try {
                if (await onRestore(selected.content)) {
                  return true;
                }
              } catch {
                // The editor retains the current draft and reports any write failure.
              }
              fail('Review the current note before restoring this version.');
              return false;
            },
            confirmLabel: 'Restore version',
          }
        : { footer: null })}
    >
      {selected && versions ? (
        <div className="versionHistory">
          <Select
            aria-label="Version on this device"
            onChange={(value) => {
              select(Number(value));
              fail('');
            }}
            value={String(index)}
          >
            {versions.map(({ time }, i) => (
              <option key={i} value={String(i)}>
                {new Date(time).toLocaleString()}
              </option>
            ))}
          </Select>
          <pre aria-label="Changes if restored" key={index} tabIndex={0}>
            {changes
              ? changes.map(({ added, removed, value }, i) =>
                  added ? (
                    <ins key={i}>{value}</ins>
                  ) : removed ? (
                    <del key={i}>{value.endsWith('\n') ? value : value + '\n'}</del>
                  ) : (
                    value
                  ),
                )
              : selected.content}
          </pre>
        </div>
      ) : (
        !error && <p>{versions ? 'No earlier versions on this device.' : 'Loading versions…'}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
