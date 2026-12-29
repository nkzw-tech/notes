// @ts-check

const { basename } = require('node:path');

let binding;
let loadError;

const getBinding = () => {
  if (process.platform !== 'darwin') {
    return null;
  }
  if (binding === undefined) {
    try {
      binding = require('./native/liquid-glass.node');
    } catch (error) {
      loadError = error;
      binding = null;
    }
  }
  return binding;
};

const folderDisplayName = (path) => getBinding()?.folderDisplayName?.(path) || basename(path);

const isClearGlassAvailable = () => Boolean(getBinding()?.isSupported());

const setClearGlass = (window, enabled) => {
  const native = getBinding();
  if (!native?.isSupported()) {
    if (enabled) {
      throw new Error(
        loadError
          ? 'Clear Liquid Glass could not load. Rebuild the Idee app to enable it.'
          : 'Clear Liquid Glass requires macOS 26 or later.',
      );
    }
    return;
  }
  native.setEnabled(window.getNativeWindowHandle(), enabled);
};

async function cloudRequest(path, action = 'status') {
  const native = getBinding();
  if (!native?.cloudRequest) {
    if (action !== 'status') throw Error('iCloud is unavailable on this device.');
    return {};
  }
  return JSON.parse(await native.cloudRequest(path, action));
}
const inCloudDrive = (file) =>
  process.platform === 'darwin' &&
  (file.includes('/Library/Mobile Documents/') || file.includes('/Library/CloudStorage/'));

// This worker-only operation is never exposed as a renderer cloud action.
async function cloudDocument(path, baseHash, content) {
  const native = getBinding();
  if (!native?.cloudRequest) throw Error('Reopen Idee to access iCloud documents.');
  const value = JSON.parse(
    await (baseHash === undefined
      ? native.cloudRequest(path, 'document')
      : native.cloudRequest(path, 'document', baseHash, content)),
  );
  if (value.error) {
    const error = new Error(value.error);
    if (value.deleted) Object.assign(error, { code: 'ENOENT' });
    throw error;
  }
  if (!value.missing && typeof value.content !== 'string')
    throw Error('Reopen Idee to access iCloud documents.');
  return value;
}

const checkCloudWrite = (path) => getBinding()?.checkCloudWrite?.(path);
function setDoubleShift(callback) {
  const native = getBinding();
  if (!native?.setDoubleShift)
    throw Error('Double Shift is unavailable. Choose a different shortcut.');
  if (callback) native.setDoubleShift(callback);
  else native.setDoubleShift();
}
function capturePanel(window, action) {
  return getBinding()?.capturePanel?.(window.getNativeWindowHandle(), action);
}
module.exports = {
  capturePanel,
  setDoubleShift,
  cloudRequest,
  cloudDocument,
  inCloudDrive,
  checkCloudWrite,
  folderDisplayName,
  isClearGlassAvailable,
  setClearGlass,
};
