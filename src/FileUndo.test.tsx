// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vite-plus/test';
import { useFileUndo } from './FileUndo.tsx';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const undo = async (target: Element) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', metaKey: true }),
    );
  });

test('file undo follows the workspace and leaves editable fields and conflicts alone', async ({
  onTestFinished,
}) => {
  const move = vi.fn(async () => {});
  const container = document.createElement('div');
  document.body.append(container);
  const view = createRoot(container);
  onTestFinished(async () => {
    await act(async () => view.unmount());
    container.remove();
  });
  function Files({ workspace }: { workspace: string }) {
    const { notice, record } = useFileUndo(workspace, move);
    return (
      <>
        {notice}
        <input />
        <button onClick={() => record('Lilac.md', 'Garden/Lilac.md', 'v1', true)} type="button">
          Move
        </button>
      </>
    );
  }
  await act(async () => view.render(<Files workspace="one" />));
  await act(async () => container.querySelector('button')?.click());
  expect(container.textContent).toContain('Moved Lilac.md to Garden');
  await undo(container.querySelector('input')!);
  await act(async () => view.render(<Files workspace="two" />));
  await undo(container);
  expect(move).not.toHaveBeenCalled();
  await act(async () => view.render(<Files workspace="one" />));
  move.mockRejectedValueOnce(Error('Destination occupied.'));
  await undo(container);
  expect(container.textContent).toContain('Destination occupied.');
  await undo(container);
  expect(move).toHaveBeenCalledWith('Garden/Lilac.md', { folder: '' }, 'v1');
  expect(container.querySelector('.fileChangeNotice')).toBeNull();
  await undo(container);
  expect(move).toHaveBeenCalledTimes(2);
});
