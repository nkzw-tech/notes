import { Button } from '@nkzw/design';
import { Scrubber } from '@nkzw/design/scrubber';
import { useSyncExternalStore } from 'react';
import { textSizeRange } from './windowLayout.ts';

// Notes start at 17px, or 16px in narrow windows. Keep this in step with
// `--nkzw-editor-size` in styles.css.
const narrow = '(max-width: 780px)';
const defaultSize = () => (window.matchMedia(narrow).matches ? 16 : 17);
function subscribe(callback: () => void) {
  const media = window.matchMedia(narrow);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

export function TextSize({
  offset,
  onChange,
}: {
  offset: number;
  onChange: (offset: number) => void;
}) {
  const base = useSyncExternalStore(subscribe, defaultSize);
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
