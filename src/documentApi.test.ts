// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import {
  createPreviewWorkspacePoller,
  diffWorkspaceSnapshots,
  loadWorkspace,
  type WorkspaceSnapshot,
} from './documentApi.ts';

const workspace = (overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot => ({
  documents: [],
  folders: [],
  workspacePath: '/tmp/example-notes',
  ...overrides,
});

describe('preview workspace reconciliation', () => {
  test('coalesces concurrent full-workspace reads', async () => {
    const snapshot = workspace();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify(snapshot)));

    await expect(Promise.all([loadWorkspace(), loadWorkspace()])).resolves.toEqual([
      snapshot,
      snapshot,
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test('finds changed, added, and deleted documents plus metadata changes', () => {
    const oldDocument = {
      content: 'Old\n',
      hash: 'old',
      mtimeMs: 1,
      path: 'docs/todo.md',
    };
    const deletedDocument = {
      ...oldDocument,
      path: 'people/deleted.md',
    };
    const nextDocument = {
      ...oldDocument,
      content: 'New\n',
      hash: 'new',
      mtimeMs: 2,
    };
    const addedDocument = {
      ...nextDocument,
      path: 'people/added.md',
    };

    expect(
      diffWorkspaceSnapshots(
        workspace({ documents: [oldDocument, deletedDocument] }),
        workspace({
          documents: [nextDocument, addedDocument],
          folders: ['people'],
        }),
      ),
    ).toEqual({
      documentChanges: [
        { deleted: false, document: nextDocument, path: nextDocument.path },
        { deleted: false, document: addedDocument, path: addedDocument.path },
        { deleted: true, path: deletedDocument.path },
      ],
      metadataChanged: true,
    });
  });

  test('polls once for all subscribers and publishes later disk changes', async () => {
    vi.useFakeTimers();
    const original = workspace({
      documents: [
        {
          content: 'Original\n',
          hash: 'original',
          mtimeMs: 1,
          path: 'docs/todo.md',
        },
      ],
    });
    const changed = workspace({
      documents: [
        {
          content: 'Changed\n',
          hash: 'changed',
          mtimeMs: 2,
          path: 'docs/todo.md',
        },
      ],
      folders: ['docs'],
    });
    const load = vi
      .fn<() => Promise<WorkspaceSnapshot>>()
      .mockResolvedValueOnce(original)
      .mockResolvedValueOnce(changed);
    const poller = createPreviewWorkspacePoller(load);
    const documentListener = vi.fn();
    const metadataListener = vi.fn();
    const unsubscribeDocument = poller.subscribeToDocumentChanges(documentListener);
    const unsubscribeMetadata = poller.subscribeToWorkspaceMetadataChanges(metadataListener);

    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    expect(documentListener).toHaveBeenCalledWith({
      deleted: false,
      document: changed.documents[0],
      path: 'docs/todo.md',
    });
    expect(metadataListener).toHaveBeenCalledWith({
      metadata: { folders: ['docs'] },
    });

    unsubscribeDocument();
    unsubscribeMetadata();
  });

  test('surfaces workspace read errors without clearing the folder list', async () => {
    vi.useFakeTimers();
    const load = vi
      .fn<() => Promise<WorkspaceSnapshot>>()
      .mockResolvedValueOnce(workspace({ folders: ['people'] }))
      .mockRejectedValueOnce(new Error('Folder unavailable'));
    const poller = createPreviewWorkspacePoller(load);
    const listener = vi.fn();
    const unsubscribe = poller.subscribeToWorkspaceMetadataChanges(listener);

    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    expect(listener).toHaveBeenCalledWith({
      error: 'Folder unavailable',
    });
    unsubscribe();
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('the first mobile refresh reconciles against what the editor opened', async () => {
  const note = { content: 'Before', hash: 'original', mtimeMs: 1, path: 'Example.md' };
  const updated = { ...note, content: 'After', hash: 'short' };
  const monitor = createPreviewWorkspacePoller(async () => workspace({ documents: [updated] }));
  const listener = vi.fn();
  monitor.seed(workspace({ documents: [note] }));
  const stop = monitor.subscribeToDocumentChanges(listener);
  await vi.waitFor(() =>
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      deleted: false,
      document: updated,
      path: note.path,
    }),
  );
  await monitor.poll();
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
});

test('a slow scan never overwrites a newer targeted read or acknowledged edit', async () => {
  const note = { content: 'Before', hash: 'original', mtimeMs: 1, path: 'Example.md' };
  const updated = { ...note, content: 'After', hash: 'short' };
  const load = Promise.withResolvers<WorkspaceSnapshot>();
  const monitor = createPreviewWorkspacePoller(() => load.promise);
  monitor.seed(workspace({ documents: [note] }));
  const listener = vi.fn();
  const stop = monitor.subscribeToDocumentChanges(listener);
  monitor.observe(updated, true);
  const latest = { ...updated, content: 'One more edit', hash: 'more' };
  monitor.observe(latest, false);
  load.resolve(workspace({ documents: [note] }));
  await load.promise;
  monitor.observe(latest, true);
  expect(listener).toHaveBeenCalledExactlyOnceWith({
    deleted: false,
    document: updated,
    path: note.path,
  });
  stop();
});
