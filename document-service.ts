import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import {
  readWorkspaceMetadataOrDefault,
  reconcileWorkspaceMetadataPaths,
} from './workspace-metadata.ts';

const require = createRequire(import.meta.url);

export const WORKSPACE_ENDPOINT = '/__meetings/workspace';
const FILES_ENDPOINT = '/__meetings/files';
export const CREATE_ENDPOINT = '/__meetings/create';
export const DELETE_INTERVIEW_ENDPOINT = '/__meetings/interview';
export const DOCUMENT_ENDPOINT = '/__meetings/document';
export const FORMAT_ENDPOINT = '/__meetings/format';
export const RESTORE_ENDPOINT = '/__meetings/restore';

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
export type StoredDocument = {
  content: string;
  hash: string;
  mtimeMs: number;
  path: string;
};

export type CreateDocumentKind = 'doc' | 'meeting' | 'interview' | 'person' | 'report';

const creationService = require('./electron/document-creation.cjs') as {
  createWorkspaceDocument: (request: {
    kind: CreateDocumentKind;
    person?: string;
    root: string;
    title: string;
    when?: string;
  }) => Promise<StoredDocument>;
};

export const createWorkspaceDocument = (request: {
  kind: CreateDocumentKind;
  person?: string;
  root: string;
  title: string;
  when?: string;
}) => creationService.createWorkspaceDocument(request);

export type DocumentChangeEvent =
  | {
      deleted: true;
      path: string;
    }
  | {
      deleted: false;
      document: StoredDocument;
      path: string;
    };

// Both desktop and local preview use the same path policy and atomic writer.
export const {
  deleteDocument,
  deleteInterview,
  DocumentConflictError,
  formatDocumentContent,
  listDocuments,
  manageFile,
  normalizeDocumentPath,
  readDocument,
  readWorkspaceFiles,
  resolveDocumentPath,
  restoreDocument,
  writeDocument,
} = require('./electron/document-service.cjs') as typeof import('./electron/document-service.cjs');

export type DocumentConflictError = InstanceType<typeof DocumentConflictError>;

export const loadWorkspace = async (root: string) => {
  const [{ documents, folders }, metadata] = await Promise.all([
    readWorkspaceFiles(root),
    readWorkspaceMetadataOrDefault(root),
  ]);
  return {
    documents,
    folders,
    ...reconcileWorkspaceMetadataPaths(metadata, new Set(documents.map(({ path }) => path))),
  };
};

const sendJson = (response: ServerResponse, statusCode: number, value: unknown) => {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(value));
};

const requestIsSameOrigin = (request: IncomingMessage) => {
  const fetchSite = request.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin') {
    return false;
  }

  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host) {
    return true;
  }

  try {
    const originUrl = new URL(origin);
    return (
      originUrl.protocol === 'http:' &&
      originUrl.host === host &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(originUrl.hostname)
    );
  } catch {
    return false;
  }
};

const readJsonBody = async (request: IncomingMessage) => {
  let size = 0;
  const chunks: Array<Buffer> = [];

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_DOCUMENT_BYTES + 64 * 1024) {
      throw new Error('Request body is too large.');
    }
    chunks.push(buffer);
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
};

export const createDocumentMiddleware = ({
  onDocumentWriteStarted,
  onDocumentWritten,
  root,
}: {
  onDocumentWriteStarted?: (write: { content: string; path: string }) => void;
  onDocumentWritten?: (document: StoredDocument) => void;
  root: string;
}) => {
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    next: (error?: unknown) => void,
  ) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;

    if (pathname === WORKSPACE_ENDPOINT && request.method === 'GET') {
      try {
        sendJson(response, 200, await loadWorkspace(root));
      } catch (error) {
        sendJson(response, 500, {
          error: error instanceof Error ? error.message : 'Failed to load documents.',
        });
      }
      return;
    }

    if (
      pathname !== FILES_ENDPOINT &&
      pathname !== CREATE_ENDPOINT &&
      pathname !== DELETE_INTERVIEW_ENDPOINT &&
      pathname !== DOCUMENT_ENDPOINT &&
      pathname !== FORMAT_ENDPOINT &&
      pathname !== RESTORE_ENDPOINT
    ) {
      next();
      return;
    }

    const expectedMethods =
      pathname === DOCUMENT_ENDPOINT
        ? ['DELETE', 'PUT']
        : pathname === DELETE_INTERVIEW_ENDPOINT
          ? ['DELETE']
          : ['POST'];
    if (!request.method || !expectedMethods.includes(request.method)) {
      response.setHeader('Allow', expectedMethods.join(', '));
      sendJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    if (
      !requestIsSameOrigin(request) ||
      !request.headers['content-type']?.startsWith('application/json')
    ) {
      sendJson(response, 403, {
        error: 'Document writes require a same-origin JSON request.',
      });
      return;
    }

    try {
      const body = await readJsonBody(request);
      if (pathname === FILES_ENDPOINT) {
        sendJson(
          response,
          200,
          await manageFile(root, body as import('./electron/document-service.cjs').FileRequest),
        );
        return;
      }
      if (pathname === DELETE_INTERVIEW_ENDPOINT) {
        if (
          typeof body !== 'object' ||
          body === null ||
          !('path' in body) ||
          typeof body.path !== 'string'
        ) {
          sendJson(response, 400, { error: 'Invalid interview completion payload.' });
          return;
        }
        sendJson(response, 200, await deleteInterview({ path: body.path, root }));
        return;
      }
      if (pathname === DOCUMENT_ENDPOINT && request.method === 'DELETE') {
        if (
          typeof body !== 'object' ||
          body === null ||
          !('path' in body) ||
          typeof body.path !== 'string'
        ) {
          sendJson(response, 400, { error: 'Invalid document deletion payload.' });
          return;
        }
        sendJson(
          response,
          200,
          await deleteDocument({
            baseHash:
              'baseHash' in body && typeof body.baseHash === 'string' ? body.baseHash : undefined,
            path: body.path,
            root,
          }),
        );
        return;
      }
      if (pathname === CREATE_ENDPOINT) {
        if (
          typeof body !== 'object' ||
          body === null ||
          !('kind' in body) ||
          !('title' in body) ||
          typeof body.kind !== 'string' ||
          !(['doc', 'meeting', 'interview', 'person', 'report'] as const).includes(
            body.kind as CreateDocumentKind,
          ) ||
          typeof body.title !== 'string'
        ) {
          sendJson(response, 400, { error: 'Invalid create payload.' });
          return;
        }
        const document = await createWorkspaceDocument({
          kind: body.kind as CreateDocumentKind,
          person: 'person' in body && typeof body.person === 'string' ? body.person : undefined,
          root,
          title: body.title,
          when: 'when' in body && typeof body.when === 'string' ? body.when : undefined,
        });
        onDocumentWritten?.(document);
        sendJson(response, 201, { document });
        return;
      }
      if (pathname === RESTORE_ENDPOINT) {
        if (
          typeof body !== 'object' ||
          body === null ||
          !('path' in body) ||
          !('content' in body) ||
          typeof body.path !== 'string' ||
          typeof body.content !== 'string'
        ) {
          sendJson(response, 400, { error: 'Invalid restore payload.' });
          return;
        }
        sendJson(response, 200, {
          document: await restoreDocument({
            content: body.content,
            path: body.path,
            root,
          }),
        });
        return;
      }
      if (pathname === FORMAT_ENDPOINT) {
        if (
          typeof body !== 'object' ||
          body === null ||
          !('path' in body) ||
          !('content' in body) ||
          typeof body.path !== 'string' ||
          typeof body.content !== 'string'
        ) {
          sendJson(response, 400, { error: 'Invalid format payload.' });
          return;
        }

        sendJson(response, 200, {
          content: await formatDocumentContent({
            content: body.content,
            path: body.path,
            root,
          }),
        });
        return;
      }

      if (
        typeof body !== 'object' ||
        body === null ||
        !('path' in body) ||
        !('content' in body) ||
        !('baseHash' in body) ||
        typeof body.path !== 'string' ||
        typeof body.content !== 'string' ||
        typeof body.baseHash !== 'string'
      ) {
        sendJson(response, 400, { error: 'Invalid document payload.' });
        return;
      }

      onDocumentWriteStarted?.({
        content: body.content,
        path: body.path,
      });
      const document = await writeDocument({
        baseHash: body.baseHash,
        content: body.content,
        path: body.path,
        root,
      });
      onDocumentWritten?.(document);
      sendJson(response, 200, { document });
    } catch (error) {
      if (error instanceof DocumentConflictError) {
        sendJson(response, 409, {
          document: error.document,
          error: error.message,
        });
        return;
      }

      const code = (error as NodeJS.ErrnoException).code;
      sendJson(response, code === 'ENOENT' ? 404 : code === 'EEXIST' ? 409 : 400, {
        error: error instanceof Error ? error.message : 'Failed to save document.',
      });
    }
  };
};
