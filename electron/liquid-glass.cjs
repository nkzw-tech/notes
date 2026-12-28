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
  checkCloudWrite,
  folderDisplayName,
  isClearGlassAvailable,
  setClearGlass,
};
