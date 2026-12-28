import { createRoot, type Root } from 'react-dom/client';
import { loadCapture, message, type CaptureAPI, type Workspace } from './captureDraft.ts';
import { applyTheme, readTheme } from './theme.ts';

export function startCapture(api: CaptureAPI) {
  // Warm the module graph without reading any workspace or draft while idle.
  void import('./Capture.tsx').catch(() => {});
  let view: Root | undefined;
  api.onSession(async (workspace) => {
    if (workspace) {
      applyTheme(readTheme());
      view = await mountCapture(api, workspace);
    } else {
      view?.unmount();
      view = undefined;
    }
  });
}

async function mountCapture(api: CaptureAPI, workspace: Workspace) {
  const root = document.getElementById('root')!;
  const view = createRoot(root);
  // Tiptap mounts its editable surface after the first React commit.
  const observer = new MutationObserver(() => {
    if (!root.querySelector('[contenteditable="true"], :scope > [role="alert"]')) {
      return;
    }
    observer.disconnect();
    requestAnimationFrame(async () => {
      await document.fonts.ready;
      requestAnimationFrame(() => {
        if (root.isConnected && root.hasChildNodes()) {
          api.ready();
        }
      });
    });
  });
  observer.observe(root, { childList: true, subtree: true });
  try {
    const [{ Capture }, props] = await Promise.all([
      import('./Capture.tsx'),
      loadCapture(api, workspace),
    ]);
    view.render(<Capture api={api} {...props} />);
  } catch (error) {
    view.render(<div role="alert">{message(error)}</div>);
  }
  return view;
}
