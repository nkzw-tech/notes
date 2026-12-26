import { useCallback, type PointerEvent as ReactPointerEvent } from 'react';
import { clampSidebarWidth } from './sidebarWidth.ts';

export function useResizableSidebar(setSidebarWidth: (width: number) => void) {
  return useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return;
      }

      event.preventDefault();

      const handle = event.currentTarget;
      const shell = handle.parentElement;
      if (!shell) {
        return;
      }

      const shellRect = shell.getBoundingClientRect();
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('dragging');
      document.body.style.cursor = 'col-resize';

      const cleanup = () => {
        if (handle.hasPointerCapture(event.pointerId)) {
          handle.releasePointerCapture(event.pointerId);
        }
        handle.removeEventListener('pointermove', handleMove);
        handle.removeEventListener('pointerup', cleanup);
        handle.removeEventListener('pointercancel', cleanup);
        handle.classList.remove('dragging');
        document.body.style.cursor = '';
      };

      const handleMove = (moveEvent: PointerEvent) => {
        setSidebarWidth(clampSidebarWidth(moveEvent.clientX - shellRect.left));
      };

      handle.addEventListener('pointermove', handleMove);
      handle.addEventListener('pointerup', cleanup);
      handle.addEventListener('pointercancel', cleanup);
    },
    [setSidebarWidth],
  );
}
