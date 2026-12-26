// @ts-check

const { randomUUID } = require('node:crypto');
const { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { isAbsolute, join, resolve } = require('node:path');

const WORKSPACE_CONFIG_DIRECTORY = 'nkzw-notes';
const WORKSPACE_CONFIG_FILENAME = 'config.json';
/** @param {string} [homeDirectory] */
const getWorkspaceConfigPath = (homeDirectory = homedir()) =>
  join(homeDirectory, '.config', WORKSPACE_CONFIG_DIRECTORY, WORKSPACE_CONFIG_FILENAME);

/** @param {string} path */
const folderIdentity = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
const readWorkspacePaths = (homeDirectory = homedir()) => {
  try {
    const { workspacePath, workspaces } = JSON.parse(
      readFileSync(getWorkspaceConfigPath(homeDirectory), 'utf8'),
    );
    if (typeof workspacePath !== 'string' || !isAbsolute(workspacePath)) return [];
    const rest = Array.isArray(workspaces)
      ? workspaces.filter((path) => typeof path === 'string' && isAbsolute(path))
      : [];
    return [...new Set([workspacePath, ...rest].map(folderIdentity))];
  } catch {
    return [];
  }
};
const readWorkspacePath = (homeDirectory = homedir()) =>
  readWorkspacePaths(homeDirectory)[0] ?? null;
/** @param {string} workspacePath @param {string} [homeDirectory] */
const writeWorkspacePath = (workspacePath, homeDirectory = homedir()) => {
  if (!isAbsolute(workspacePath)) {
    throw new Error('The workspace path must be absolute.');
  }
  const configPath = getWorkspaceConfigPath(homeDirectory);
  const configDirectory = join(homeDirectory, '.config', WORKSPACE_CONFIG_DIRECTORY);
  mkdirSync(configDirectory, { recursive: true });
  const temporaryPath = `${configPath}.${process.pid}.${randomUUID()}.tmp`;
  const workspaces = [
    ...new Set([folderIdentity(workspacePath), ...readWorkspacePaths(homeDirectory)]),
  ];
  writeFileSync(
    temporaryPath,
    `${JSON.stringify({ workspacePath: workspaces[0], workspaces: workspaces.length > 1 ? workspaces : undefined }, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  );
  renameSync(temporaryPath, configPath);
};

module.exports = {
  getWorkspaceConfigPath,
  readWorkspacePath,
  readWorkspacePaths,
  writeWorkspacePath,
};
