// @ts-check

const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { isAbsolute, join } = require('node:path');
const { normalizeWindowLayout } = require('./window-layout.cjs');
const { normalizeWindowState } = require('./window-state.cjs');
const { normalizeDocumentPath } = require('./document-service.cjs');

const { restoreFolders, attachedTarget } = require('./attached-folders.cjs');
const { normalizeTabs, validTextPath } = require('./text-files.cjs');

// Retain stable identities and view state for relaunch and crash recovery.
const readOpenWindows = (configDir) => {
  try {
    const sessions = JSON.parse(readFileSync(join(configDir, 'open-windows.json'), 'utf8'));
    if (!Array.isArray(sessions)) {
      return [];
    }
    const seen = new Set();
    return sessions
      .filter((session) => {
        if (
          !session ||
          (session.fileName !== undefined &&
            (!session.workspaceRoot ||
              !session.fileName ||
              (normalizeDocumentPath(session.fileName) !== session.fileName &&
                !validTextPath(session.fileName, true)) ||
              session.fileName.includes('/'))) ||
          typeof session.recoveryId !== 'string' ||
          !/^(primary|[0-9a-f-]{36})$/.test(session.recoveryId) ||
          seen.has(session.recoveryId) ||
          typeof session.workspaceRoot !== 'string' ||
          (session.workspaceRoot !== '' && !isAbsolute(session.workspaceRoot))
        ) {
          return false;
        }
        seen.add(session.recoveryId);
        return true;
      })
      .map((session) => {
        const attachments = restoreFolders(
          session.attachments,
          session.fileName ? null : session.workspaceRoot,
        );
        const attached = (path) => !!attachedTarget(attachments, path);
        const layout = normalizeWindowLayout(session.layout);
        const bounds = normalizeWindowState(session.bounds);
        const activePath =
          typeof session.activePath === 'string' ? normalizeDocumentPath(session.activePath) : null;
        return {
          recoveryId: session.recoveryId,
          ...(attachments.length ? { attachments } : {}),
          ...(session.tabs && (!session.fileName || attachments.length)
            ? { tabs: normalizeTabs(session.tabs, (p) => attached(p) || p === session.fileName) }
            : {}),
          ...(attached(session.textPath)
            ? { textPath: session.textPath }
            : validTextPath(session.fileName, true)
              ? { textPath: session.fileName }
              : !session.fileName && validTextPath(session.textPath)
                ? { textPath: session.textPath }
                : {}),
          ...(session.fileName ? { fileName: session.fileName } : {}),
          ...(session.project === true && !session.fileName && session.workspaceRoot
            ? { project: true }
            : {}),
          workspaceRoot: session.workspaceRoot,
          ...(layout ? { layout } : {}),
          ...(bounds ? { bounds } : {}),
          ...(session.activePath === null
            ? { activePath: null }
            : activePath
              ? { activePath }
              : {}),
        };
      });
  } catch {
    return [];
  }
};

const writeOpenWindows = (sessions, configDir) => {
  mkdirSync(configDir, { recursive: true });
  const target = join(configDir, 'open-windows.json');
  const temporaryPath = `${target}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(sessions)}\n`, { mode: 0o600 });
  renameSync(temporaryPath, target);
};

module.exports = { readOpenWindows, writeOpenWindows };
