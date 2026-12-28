import { Button } from '@nkzw/design';
import { Scrubber } from '@nkzw/design/scrubber';
import { textSizeRange } from './windowLayout.ts';

export function TextSize({
  offset,
  onChange,
}: {
  offset: number;
  onChange: (offset: number) => void;
}) {
  const { base } = textSizeRange;
  return (
    <div className="row between editorSetting">
      <strong>Document text size</strong>
      <div className="row">
        <Button disabled={!offset} onClick={() => onChange(0)} variant="quiet">
          Reset
        </Button>
        <Scrubber
          label="Document text size"
          max={base + textSizeRange.max}
          min={base + textSizeRange.min}
          onChange={(size) => onChange(size - base)}
          unit="px"
          value={base + offset}
          variant="stepper"
        />
      </div>
    </div>
  );
}
