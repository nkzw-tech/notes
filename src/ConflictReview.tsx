import { Button, Disclosure } from '@nkzw/design';
import '@nkzw/design/layout.css';
import { diff3Merge } from 'node-diff3';
import { useState } from 'react';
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
  const [choices, set] = useState<Record<number, 'a' | 'b'>>({});
  const [error, fail] = useState(false);
  const blocks = diff3Merge(mine.split('\n'), base.split('\n'), disk.split('\n'));
  return (
    <Disclosure title="Compare changes">
      {blocks.map(({ conflict, ok }, index) =>
        conflict ? (
          <div className="compare" key={index}>
            {(['a', 'b'] as const).map((side) => (
              <button
                aria-pressed={choices[index] === side}
                key={side}
                onClick={() => set({ ...choices, [index]: side })}
                type="button"
              >
                <strong>{side === 'a' ? 'Mine' : 'On disk'}</strong>
                <pre>{conflict[side].join('\n') || 'Remove lines'}</pre>
              </button>
            ))}
          </div>
        ) : (
          <pre key={index}>{ok.join('\n')}</pre>
        ),
      )}
      <div className="nkzw-row">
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
            action={async () => {
              try {
                await saveCopy(mine);
                onResolve(disk);
              } catch {
                fail(true);
              }
            }}
          >
            Keep both copies
          </Button>
        )}
      </div>
      {error && <p role="alert">Could not create a copy.</p>}
    </Disclosure>
  );
}
