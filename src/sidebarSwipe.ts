const slop = 6;

// Only track a possible horizontal swipe. The editor keeps ordinary touches,
// selection and scrolling. Commit to Fate once, when the finger lifts.
export function bindSidebarSwipe(
  shell: HTMLElement,
  open: boolean,
  setOpen: (value: boolean) => void,
  blocked = false,
) {
  const sidebar = shell.querySelector<HTMLElement>('#sidebar')!;
  const backdrop = shell.querySelector<HTMLElement>('.sidebar-backdrop')!;
  let width = 0;
  let origin = 0;

  function resetDrag() {
    width = 0;
    delete shell.dataset.sidebarDrag;
    sidebar.style.removeProperty('transform');
    backdrop.style.removeProperty('opacity');
  }

  // React reattaches the shell ref after both the drawer and backdrop have
  // their new classes. Only then can the transition take over from the drag.
  if (shell.hasAttribute('data-sidebar-drag')) {
    resetDrag();
  }
  if (blocked) {
    return;
  }

  // UIKit supplies points and points per second. Keep the drawer in the same
  // composited layers as the menu button transition, including on interruption.
  const pan: NonNullable<Window['ideeSidebarPan']> = (phase, distance, velocity) => {
    if (phase === 'cancel') {
      resetDrag();
      return;
    }
    if (phase === 'start') {
      const bounds = sidebar.getBoundingClientRect();
      width = bounds.width;
      if (
        !width ||
        !window.matchMedia('(max-width: 780px)').matches ||
        document.querySelector('[aria-modal="true"]')
      ) {
        width = 0;
        return;
      }
      origin = bounds.right / width;
      shell.dataset.sidebarDrag = '';
    }
    if (!width) {
      return;
    }
    const progress = Math.max(0, Math.min(1, origin + distance / width));
    sidebar.style.transform = 'translateX(' + (progress - 1) * 100 + '%)';
    backdrop.style.opacity = String(progress);
    if (phase === 'end') {
      // Commit the final touch sample even if the last move and lift share a frame.
      sidebar.getBoundingClientRect();
      // Project a short distance ahead so a deliberate flick can finish a short pull.
      const next = progress * width + velocity * 0.16 >= width / 2;
      if (next !== open) {
        width = 0;
        setOpen(next);
      } else {
        resetDrag();
      }
    }
  };

  if (window.meetings?.onSidebarPan) {
    const unsubscribe = window.meetings.onSidebarPan(open, pan);
    window.addEventListener('resize', resetDrag);
    return () => {
      unsubscribe();
      window.removeEventListener('resize', resetDrag);
      if (width) {
        resetDrag();
      }
    };
  }

  // Touch fallback for the browser preview.
  let cancel: (() => void) | undefined;

  function start(event: TouchEvent) {
    cancel?.();
    const touch = event.touches[0];
    const target = event.target as Element;
    if (
      event.touches.length !== 1 ||
      !window.matchMedia('(max-width: 780px)').matches ||
      (!open && touch.clientX > Math.min(112, window.innerWidth / 4)) ||
      (!open && document.getSelection()?.isCollapsed === false) ||
      (open && !target.closest('#sidebar, .sidebar-backdrop')) ||
      target.closest('input, textarea, select, [role="slider"], [role="dialog"]')
    ) {
      return;
    }

    const { clientX: x, clientY: y } = touch;
    let lastX = x;
    let lastTime = event.timeStamp;
    let velocity = 0;

    function reset() {
      shell.removeEventListener('touchmove', move, true);
      shell.removeEventListener('touchend', end, true);
      shell.removeEventListener('touchcancel', reset, true);
      window.removeEventListener('resize', reset);
      window.removeEventListener('blur', reset);
      if (width) {
        resetDrag();
      }
      cancel = undefined;
    }

    function move(e: TouchEvent) {
      if (e.touches.length !== 1 || !e.cancelable) {
        reset();
        return;
      }
      const { clientX, clientY } = e.touches[0];
      const dx = clientX - x;
      const dy = clientY - y;
      const starting = !width;
      if (starting) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < slop) {
          return;
        }
        if (
          (open ? dx >= 0 : dx <= 0) ||
          Math.abs(dx) < Math.abs(dy) ||
          e.timeStamp - lastTime > 350
        ) {
          reset();
          return;
        }
      }

      e.preventDefault();
      const elapsed = e.timeStamp - lastTime;
      if (elapsed > 0) {
        const speed = (clientX - lastX) / elapsed;
        velocity =
          lastTime === event.timeStamp || elapsed > 80 ? speed : velocity * 0.4 + speed * 0.6;
        lastX = clientX;
        lastTime = e.timeStamp;
      }
      pan(starting ? 'start' : 'move', dx, 0);
    }

    function end(e: TouchEvent) {
      if (width) {
        e.preventDefault();
        pan('end', lastX - x, e.timeStamp - lastTime < 80 ? velocity * 1000 : 0);
      }
      reset();
    }

    cancel = reset;
    shell.addEventListener('touchmove', move, { capture: true, passive: false });
    shell.addEventListener('touchend', end, { capture: true, passive: false });
    shell.addEventListener('touchcancel', reset, true);
    window.addEventListener('resize', reset);
    window.addEventListener('blur', reset);
  }

  shell.addEventListener('touchstart', start, { capture: true, passive: true });
  return () => {
    cancel?.();
    shell.removeEventListener('touchstart', start, true);
  };
}
