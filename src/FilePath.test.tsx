// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vite-plus/test';
import { FilePath } from './FilePath.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

test.each([
  [
    '/Users/Example/Library/Mobile Documents/fictional~journal/Documents',
    'iCloud Drive/Field journal',
    'Field journal',
  ],
  ['/Users/Example/Projects/Notes/Plan.md', '~/Projects/Notes/Plan.md'],
  [
    '/Users/Example/Library/Mobile Documents/com~apple~CloudDocs/Plans/Trip.md',
    'iCloud Drive/Plans/Trip.md',
  ],
  ['/Volumes/Notebook/Plans/Trip.md', '/Volumes/Notebook/Plans/Trip.md'],
])(
  'shows a readable location and copies the original path for %s',
  async (path, display, displayName?: string) => {
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      await act(async () => root.render(<FilePath displayName={displayName} path={path} />));
      const location = container.querySelector('[role=group]')!;
      expect(location.textContent).toBe(display);
      const setData = vi.fn();
      const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
        clipboardData: { setData },
      });
      location.dispatchEvent(event);
      expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', path);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
