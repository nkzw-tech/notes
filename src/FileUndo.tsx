import { Notification } from '@nkzw/design';
import { useEffect, useEffectEvent, useState } from 'react';

type Destination = { folder: string } | { name: string };
type Change = { hash: string; path: string; previous: string; reverse: Destination; root: string };

export function useFileUndo(
  root: string,
  relocate: (path: string, destination: Destination, expectedHash?: string) => Promise<void>,
) {
  const [history, setHistory] = useState<Array<Change>>([]);
  const [visible, show] = useState(false);
  const [error, warn] = useState('');
  const current = history.at(-1);
  const available = current?.root === root;
  const record = (previous: string, path: string, hash: string, moved: boolean) => {
    if (path === previous) {
      return;
    }
    const reverse = moved
      ? { folder: previous.split('/').slice(0, -1).join('/') }
      : { name: previous.split('/').at(-1)! };
    setHistory((list) => [
      ...list.filter((change) => change.root === root).slice(-29),
      { hash, path, previous, reverse, root },
    ]);
    warn('');
    show(true);
  };
  const undo = async () => {
    if (!current || !available) {
      return;
    }
    try {
      await relocate(current.path, current.reverse, current.hash);
      setHistory((list) => list.filter((change) => change !== current));
      warn('');
      show(false);
    } catch (error) {
      warn(error instanceof Error ? error.message : 'Couldn’t undo the file change.');
      show(true);
    }
  };
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (
      !available ||
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      event.key.toLowerCase() !== 'z' ||
      !(event.metaKey || event.ctrlKey) ||
      event.shiftKey ||
      event.altKey ||
      document.querySelector('[role="dialog"]')
    ) {
      return;
    }
    const target = event.target;
    if (
      (target as Element | null)?.closest?.('input,textarea,[contenteditable],[role="textbox"]')
    ) {
      return;
    }
    event.preventDefault();
    void undo();
  });
  useEffect(() => {
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  useEffect(() => {
    if (!visible || error) {
      return;
    }
    const timer = setTimeout(() => show(false), 7000);
    return () => clearTimeout(timer);
  }, [current, visible, error]);
  const notice =
    visible && available && current ? (
      <Notification
        action={undo}
        actionLabel="Undo"
        className="fileChangeNotice"
        onDismiss={() => show(false)}
        tone={error ? 'danger' : 'neutral'}
      >
        {error ||
          ('folder' in current.reverse
            ? 'Moved ' +
              current.path.split('/').at(-1) +
              ' to ' +
              (current.path.split('/').at(-2) ?? 'the workspace')
            : 'Renamed ' +
              current.previous.split('/').at(-1) +
              ' to ' +
              current.path.split('/').at(-1))}
      </Notification>
    ) : null;
  return { notice, record };
}
