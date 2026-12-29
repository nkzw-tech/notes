import { useLayoutEffect, useRef, useState } from 'react';

export function fileError(error: unknown) {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    : 'Could not change this file.';
}

export function invalid(name: string, folder: boolean) {
  if (
    !name ||
    name.startsWith('.') ||
    name.endsWith('.') ||
    name !== name.trim() ||
    /[\\/:]|\p{Cc}/u.test(name)
  ) {
    return 'Choose a visible name without slashes, colons or surrounding spaces.';
  }
  if (folder) {
    return name === 'node_modules' ? 'Choose another folder name.' : null;
  }
  return name.startsWith('_') || !/\.(md|markdown)$/i.test(name)
    ? 'Use a visible filename ending in .md or .markdown.'
    : null;
}

export function FileNameEditor({
  folder,
  name,
  onCancel,
  onCommit,
  onError,
}: {
  folder: boolean;
  name: string;
  onCancel: () => void;
  onCommit: (name: string, restoreFocus: boolean) => Promise<void>;
  onError: (error: string | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [invalidName, setInvalid] = useState(false);
  useLayoutEffect(() => {
    const input = ref.current!;
    input.scrollIntoView?.({ block: 'nearest' });
    input.focus({ preventScroll: true });
    input.setSelectionRange(0, folder ? name.length : name.lastIndexOf('.'));
  }, [folder, name]);
  const commit = async (blur: boolean) => {
    const input = ref.current;
    if (!input || done.current) {
      return;
    }
    const value = input.value;
    done.current = true;
    if (!folder && value === name) {
      onCancel();
      return;
    }
    const problem = invalid(value, folder);
    try {
      if (problem) {
        throw new Error(problem);
      }
      input.readOnly = true;
      await onCommit(value, !blur);
    } catch (error) {
      if (!input.isConnected) {
        return;
      }
      input.readOnly = false;
      if (blur) {
        onCancel();
      } else {
        done.current = false;
        setInvalid(true);
        input.focus();
      }
      onError(fileError(error));
    }
  };
  return (
    <input
      aria-invalid={invalidName || undefined}
      aria-label={folder ? 'Folder name' : 'File name'}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      className="fileNameEdit"
      defaultValue={name}
      enterKeyHint="done"
      onBlur={() => void commit(true)}
      onChange={() => {
        setInvalid(false);
        onError(null);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || done.current) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          done.current = true;
          onCancel();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          void commit(false);
        }
      }}
      ref={ref}
      spellCheck={false}
    />
  );
}
