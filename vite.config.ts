import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { relative, resolve } from 'node:path';
import nkzw from '@nkzw/oxlint-config';
import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import type { Plugin, ViteDevServer } from 'vite-plus';
import { defineConfig } from 'vite-plus';
import {
  createDocumentMiddleware,
  scanWorkspace,
  normalizeDocumentPath,
  readDocument,
  type StoredDocument,
} from './document-service.ts';
const appRoot = import.meta.dirname;
const workspaceRoot = resolve(
  process.env.NOTES_WORKSPACE ??
    process.env.MEETINGS_WORKSPACE ??
    resolve(appRoot, 'workspace-starter'),
);
const DOCUMENT_CHANGE_EVENT = 'meetings:document-change';
const WORKSPACE_METADATA_CHANGE_EVENT = 'meetings:workspace-metadata-change';

const documentServicePlugin = (): Plugin => {
  const expectedWriteHashes = new Map<string, string>();
  const expectedWriteTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const changeGenerations = new Map<string, number>();
  const knownDocumentHashes = new Map<string, string>();

  const rememberWriteHash = (path: string, hash: string) => {
    const previousTimer = expectedWriteTimers.get(path);
    if (previousTimer) {
      clearTimeout(previousTimer);
    }
    expectedWriteHashes.set(path, hash);
    expectedWriteTimers.set(
      path,
      setTimeout(() => {
        if (expectedWriteHashes.get(path) === hash) {
          expectedWriteHashes.delete(path);
        }
        expectedWriteTimers.delete(path);
      }, 2000),
    );
  };

  const consumeExpectedWrite = (path: string, hash: string) => {
    const expectedHash = expectedWriteHashes.get(path);
    if (expectedHash === undefined) {
      return false;
    }
    expectedWriteHashes.delete(path);
    const timer = expectedWriteTimers.get(path);
    if (timer) {
      clearTimeout(timer);
      expectedWriteTimers.delete(path);
    }
    return expectedHash === hash;
  };

  const rememberExpectedWrite = ({ content, path }: { content: string; path: string }) => {
    const normalizedPath = normalizeDocumentPath(path);
    if (!normalizedPath) {
      return;
    }
    rememberWriteHash(normalizedPath, createHash('sha256').update(content).digest('hex'));
  };

  const rememberWrite = (document: StoredDocument) => {
    rememberWriteHash(document.path, document.hash);
    knownDocumentHashes.set(document.path, document.hash);
  };

  const getDocumentPath = (absolutePath: string) =>
    normalizeDocumentPath(relative(workspaceRoot, absolutePath).replaceAll('\\', '/'));

  const attachWatcher = (server: ViteDevServer) => {
    server.watcher.add(workspaceRoot);

    let metadataGeneration = 0;

    const publishWorkspaceMetadata = async () => {
      const generation = ++metadataGeneration;
      let data;
      try {
        const { folders } = await scanWorkspace(workspaceRoot);
        data = { metadata: { folders } };
      } catch (error) {
        data = {
          error:
            'Failed to load folders: ' + (error instanceof Error ? error.message : String(error)),
        };
      }
      if (metadataGeneration !== generation) {
        return;
      }
      server.ws.send({
        data,
        event: WORKSPACE_METADATA_CHANGE_EVENT,
        type: 'custom',
      });
    };

    const publishDocument = async (absolutePath: string) => {
      const path = getDocumentPath(absolutePath);
      if (!path) {
        return;
      }
      const generation = (changeGenerations.get(path) ?? 0) + 1;
      changeGenerations.set(path, generation);

      try {
        const document = await readDocument(workspaceRoot, path);
        if (changeGenerations.get(path) !== generation) {
          return;
        }
        if (knownDocumentHashes.get(path) === document.hash) {
          consumeExpectedWrite(path, document.hash);
          return;
        }
        if (consumeExpectedWrite(path, document.hash)) {
          return;
        }

        knownDocumentHashes.set(path, document.hash);

        server.ws.send({
          data: {
            deleted: false,
            document,
            path,
          },
          event: DOCUMENT_CHANGE_EVENT,
          type: 'custom',
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          server.config.logger.error(
            `Failed to publish external Markdown change: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    };

    const publishFolders = (path: string) => {
      const directory = relative(workspaceRoot, path);
      if (directory && !directory.startsWith('..')) {
        void publishWorkspaceMetadata();
      }
    };
    server.watcher.on('addDir', publishFolders);
    server.watcher.on('unlinkDir', publishFolders);
    server.watcher.on('add', publishDocument);
    server.watcher.on('change', publishDocument);
    server.watcher.on('unlink', (absolutePath) => {
      const path = getDocumentPath(absolutePath);
      if (!path) {
        return;
      }
      changeGenerations.set(path, (changeGenerations.get(path) ?? 0) + 1);
      knownDocumentHashes.delete(path);
      server.ws.send({
        data: {
          deleted: true,
          path,
        },
        event: DOCUMENT_CHANGE_EVENT,
        type: 'custom',
      });
    });
  };

  return {
    configurePreviewServer(server) {
      server.middlewares.use(
        createDocumentMiddleware({
          root: workspaceRoot,
        }),
      );
    },
    configureServer(server) {
      server.middlewares.use(
        createDocumentMiddleware({
          onDocumentWriteStarted: rememberExpectedWrite,
          onDocumentWritten: rememberWrite,
          root: workspaceRoot,
        }),
      );
      attachWatcher(server);
    },
    name: 'meetings-document-service',
  };
};

export default defineConfig({
  base: './',
  fmt: {
    experimentalSortImports: { newlinesBetween: false },
    experimentalSortPackageJson: { sortScripts: true },
    ignorePatterns: [
      'coverage/',
      'dist/',
      'out/',
      '.cache/',
      '.vite-hooks/',
      'index.html',
      'pnpm-lock.yaml',
    ],
    singleQuote: true,
  },
  lint: {
    extends: [nkzw],
    ignorePatterns: [
      'dist/',
      'out/',
      '.cache/',
      '.vite-hooks/',
      'electron/',
      'scripts/',
      'vite.config.ts.timestamp-*',
    ],
    options: { typeAware: true, typeCheck: true },
    overrides: [{ env: { node: true }, files: ['forge.config.cjs', 'editor/capture.cjs'] }],
  },
  // Keep Apollo’s conditional stylesheet imports in Vite and prebundle the editor
  // dependencies together so every extension sees one ProseMirror instance.
  optimizeDeps: {
    exclude: ['@nkzw/design', '@nkzw/design-editor'],
    include: [
      '@tiptap/react',
      '@tiptap/core',
      '@tiptap/extension-code-block',
      '@tiptap/extension-image',
      '@tiptap/extension-list',
      '@tiptap/extension-table',
      '@tiptap/pm/model',
      '@tiptap/pm/state',
      '@tiptap/pm/view',
      '@tiptap/starter-kit',
      'debug',
      'format',
      'mdast-util-from-markdown',
      'mdast-util-to-markdown',
      'mdast-util-gfm',
      '@base-ui/react/*',
      'use-sync-external-store/shim',
      'use-sync-external-store/shim/with-selector',
    ],
  },
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), documentServicePlugin()],
  run: {
    tasks: {
      'test:all': { command: 'vp check && vp test' },
    },
  },
  staged: { '*': 'vp check --fix' },
  test: {
    include: [
      'document-service.test.ts',
      'packaging.test.ts',
      'electron/**/*.test.ts',
      'src/**/*.test.{ts,tsx}',
    ],
    maxWorkers: Math.max(1, Math.min(4, Math.floor(availableParallelism() / 6))),
    setupFiles: ['./src/testSetup.ts'],
  },
});
