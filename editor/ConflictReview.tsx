import { Button, Card, Dialog } from '@nkzw/design';
import { GitMergeIcon } from '@phosphor-icons/react/GitMerge';
import { diff3Merge } from 'node-diff3';
import { useState } from 'react';
import { EditorNotice } from './EditorNotice.tsx';

export function ConflictReview({
  base,
  disk,
  mine,
  onResolve,
  saveCopy,
}: {
  base: string;
  disk: string;
  mine: string;
  onResolve: (text: string) => void;
  saveCopy?: (text: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [choices, set] = useState<Record<number, 'a' | 'b'>>({});
  const [error, fail] = useState(false);
  const [copying, setCopying] = useState(false);
  const blocks = open ? diff3Merge(mine.split('\n'), base.split('\n'), disk.split('\n')) : [];
  return (
    <>
      <EditorNotice
        actions={<Button onClick={() => setOpen(true)}>Compare changes</Button>}
        icon={<GitMergeIcon />}
        kind="conflict"
        title="This file changed on disk"
      >
        Your edits haven’t been saved.
      </EditorNotice>
      <Dialog
        busy={copying}
        className="conflictReview"
        onOpenChange={setOpen}
        open={open}
        size="wide"
        title="Compare changes"
      >
        {blocks.map(({ conflict, ok }, index) =>
          conflict ? (
            <div className="compare" key={index}>
              {(['a', 'b'] as const).map((side) => (
                <Card
                  action={() => set({ ...choices, [index]: side })}
                  aria-pressed={choices[index] === side}
                  key={side}
                >
                  <strong>{side === 'a' ? 'Mine' : 'On disk'}</strong>
                  <span>{conflict[side].join('\n') || 'Remove lines'}</span>
                </Card>
              ))}
            </div>
          ) : (
            <pre key={index}>{ok.join('\n')}</pre>
          ),
        )}
        {error && <p role="alert">Could not create a copy.</p>}
        <div className="noticeActions">
          <Button
            disabled={blocks.some((block, i) => block.conflict && !choices[i])}
            onClick={() =>
              onResolve(blocks.flatMap((b, i) => b.ok ?? b.conflict[choices[i]]).join('\n'))
            }
          >
            Save merged note
          </Button>
          {saveCopy && (
            <Button
              aria-busy={copying}
              disabled={copying}
              onClick={async () => {
                setCopying(true);
                try {
                  await saveCopy(mine);
                  onResolve(disk);
                } catch {
                  fail(true);
                } finally {
                  setCopying(false);
                }
              }}
              shimmer
            >
              Keep both copies
            </Button>
          )}
        </div>
        <div className="noticeActions">
          <Button onClick={() => onResolve(disk)} variant="quiet">
            Use disk version
          </Button>
          <Button onClick={() => onResolve(mine)} variant="quiet">
            Keep my version
          </Button>
        </div>
      </Dialog>
    </>
  );
}
