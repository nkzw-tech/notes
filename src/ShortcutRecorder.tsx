import { Button } from '@nkzw/design';
import { BackspaceIcon } from '@phosphor-icons/react/Backspace';
import { CheckIcon } from '@phosphor-icons/react/Check';
import { PencilSimpleIcon } from '@phosphor-icons/react/PencilSimple';
import { XIcon } from '@phosphor-icons/react/X';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import './shortcut.css';

const isMac = () => navigator.platform.includes('Mac');
const macLabels: Record<string, string> = {
  Alt: '⌥',
  Command: '⌘',
  Ctrl: '⌃',
  Enter: '↩',
  Shift: '⇧',
  Super: '⌘',
};
const keyLabels: Record<string, string> = {
  Down: '↓',
  Escape: 'Esc',
  Left: '←',
  Plus: '+',
  Right: '→',
  Up: '↑',
};
type Keys = Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'key' | 'code' | 'metaKey' | 'shiftKey'>;
function formatActiveModifiers(event: Keys) {
  return [
    event.metaKey && (isMac() ? 'Command' : 'Super'),
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
  ]
    .filter(Boolean)
    .join('+');
}

const punctuation: Record<string, string> = {
  Backquote: '`',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Equal: '=',
  Minus: '-',
  Period: '.',
  Quote: "'",
  Semicolon: ';',
  Slash: '/',
};
function recordKeyCombo(event: Keys) {
  if (
    !event.key ||
    ['Alt', 'AltGraph', 'Control', 'Shift', 'Meta', 'CapsLock', 'Fn'].includes(event.key)
  ) {
    return null;
  }
  // Option can produce a dead key on macOS. Electron needs the original key.
  const code = event.code;
  const part =
    event.key === ' '
      ? 'Space'
      : /^Digit\d$/.test(code)
        ? code.slice(5)
        : /^Key[A-Z]$/.test(code) && (!/^[a-z]$/i.test(event.key) || event.altKey)
          ? code.slice(3)
          : (punctuation[code] ?? event.key.replace(/^Arrow/, ''));
  if (part === 'Dead') {
    return null;
  }
  return [formatActiveModifiers(event), part.length === 1 ? part.toUpperCase() : part]
    .filter(Boolean)
    .join('+');
}

function Keycaps({ value }: { value: string }) {
  if (!value) {
    return <span className="shortcut-empty">Unassigned</span>;
  }
  return (
    <span className="key-combo">
      {value.split('+').map((part, index) => (
        <kbd key={index}>{(isMac() && macLabels[part]) || keyLabels[part] || part}</kbd>
      ))}
    </span>
  );
}

export function ShortcutRecorder({
  label,
  onCommit,
  value,
}: {
  label: string;
  onCommit: (value: string) => void;
  value: string;
}) {
  const id = useId();
  const [mode, setMode] = useState<'record' | 'type' | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [modifiers, setModifiers] = useState('');
  const previewValue = modifiers || draft;
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLSpanElement>(null);
  const lastShift = useRef(-Infinity);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (mode === 'record') {
      return window.meetings?.recordingShortcut?.(() => {
        setDraft(value);
        setModifiers('');
      });
    }
  }, [mode, value]);
  useLayoutEffect(() => {
    if (mode === 'record') {
      preview.current?.focus();
    } else if (mode === 'type') {
      input.current?.focus();
      input.current?.select();
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [mode]);

  const start = (next: 'record' | 'type') => {
    lastShift.current = -Infinity;
    setDraft(next === 'type' ? value : null);
    setModifiers('');
    setMode(next);
  };

  const finish = (apply: boolean) => {
    restoreFocus.current = true;
    setMode(null);
    if (apply && draft != null) {
      onCommit(draft);
    }
  };

  return (
    <div className="row between shortcut-row">
      <label htmlFor={id}>{label}</label>
      {mode ? (
        <div
          className="shortcut-field"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setMode(null);
            }
          }}
          onKeyDown={(event) => {
            const unmodified = !event.altKey && !event.ctrlKey && !event.metaKey;
            if (unmodified && !event.shiftKey && event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              finish(false);
              return;
            }
            if (
              event.target === input.current &&
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              finish(true);
              return;
            }
            if (
              event.target === preview.current &&
              unmodified &&
              !event.shiftKey &&
              event.key === 'Enter' &&
              draft !== null
            ) {
              event.preventDefault();
              event.stopPropagation();
              finish(true);
              return;
            }
            if (event.target !== preview.current || (unmodified && event.key === 'Tab')) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
              const shift = isMac() && unmodified && event.key === 'Shift';
              const double = shift && event.timeStamp - lastShift.current <= 500;
              lastShift.current = shift && !double ? event.timeStamp : -Infinity;
              const combo = double ? 'Shift+Shift' : recordKeyCombo(event);
              if (combo) {
                setDraft(combo);
              }
              setModifiers(combo ? '' : formatActiveModifiers(event));
            }
          }}
        >
          {mode === 'type' ? (
            <input
              id={id}
              onChange={(event) => setDraft(event.target.value)}
              ref={input}
              spellCheck={false}
              value={draft ?? ''}
            />
          ) : (
            <span
              aria-label={`Recording shortcut for ${label}`}
              aria-live="polite"
              className="shortcut-preview"
              id={id}
              onBlur={() => setModifiers('')}
              onKeyUp={(event) => {
                // Once a chord is complete, releasing its keys must not restart the preview.
                if (modifiers) {
                  setModifiers(formatActiveModifiers(event));
                }
              }}
              ref={preview}
              role="status"
              tabIndex={0}
            >
              {previewValue == null ? 'Press keys…' : <Keycaps value={previewValue} />}
            </span>
          )}
          <span className="shortcut-actions" onMouseDown={(event) => event.preventDefault()}>
            <Button
              aria-label="Clear shortcut"
              icon={<BackspaceIcon size={15} weight="bold" />}
              iconOnly
              onClick={() => {
                setDraft('');
                setModifiers('');
                (preview.current ?? input.current)?.focus();
              }}
              title="Clear shortcut"
              variant="quiet"
            />
            <Button
              aria-label="Cancel recording"
              icon={<XIcon size={15} weight="bold" />}
              iconOnly
              onClick={() => finish(false)}
              title="Cancel"
              variant="quiet"
            />
            <Button
              aria-label="Confirm shortcut"
              className="shortcut-apply"
              disabled={draft == null}
              icon={<CheckIcon size={15} weight="bold" />}
              iconOnly
              onClick={() => finish(true)}
              title="Apply"
              variant="quiet"
            />
          </span>
        </div>
      ) : (
        <div className="shortcut-display">
          <Button
            aria-label={`Type shortcut for ${label}`}
            className="shortcut-type"
            icon={<PencilSimpleIcon size={15} weight="bold" />}
            iconOnly
            onClick={() => start('type')}
            title="Type shortcut"
            variant="quiet"
          />
          <button
            aria-describedby={id + '-keys'}
            aria-label={`Record shortcut for ${label}`}
            className="shortcut-binding"
            id={id}
            onClick={() => start('record')}
            ref={trigger}
            title="Record shortcut"
            type="button"
          >
            <span id={id + '-keys'}>
              <Keycaps value={value} />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
