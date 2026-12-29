import { useLayoutEffect, useRef } from 'react';

type Action = (action: string, id: string, value: string) => void;
type Surface = 'toolbar' | 'files';
export const appleActions: Partial<Record<Surface, Action>> = {};

// Send only changed presentation metadata. All mutations still go through the
// same Fate actions and editor flushes as the desktop app.
export function AppleSurface({
  dispatch,
  name,
  state,
}: {
  dispatch: Action;
  name: Surface;
  state: object;
}) {
  const previous = useRef('');
  useLayoutEffect(() => {
    appleActions[name] = dispatch;
    const snapshot = JSON.stringify(state);
    if (previous.current !== snapshot) {
      previous.current = snapshot;
      window.meetings?.surface?.(name, state);
    }
  });
  useLayoutEffect(
    () => () => {
      previous.current = '';
      delete appleActions[name];
      window.meetings?.surface?.(name, null);
    },
    [name],
  );
  return null;
}
