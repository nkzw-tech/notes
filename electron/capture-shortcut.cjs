const { existsSync } = require('node:fs');
const { join } = require('node:path');

const defaultShortcut = process.platform === 'darwin' ? 'Ctrl+Shift+N' : 'Ctrl+Shift+Space';
const names = [
  'Space',
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Insert',
  'Plus',
];
const modifiers = ['Command', 'Ctrl', 'Alt', 'Shift', 'Super'];
const aliases = {
  cmd: 'Command',
  command: 'Command',
  ctrl: 'Ctrl',
  control: 'Ctrl',
  option: 'Alt',
  alt: 'Alt',
  shift: 'Shift',
  mod: process.platform === 'darwin' ? 'Command' : 'Ctrl',
  meta: process.platform === 'darwin' ? 'Command' : 'Super',
  super: 'Super',
  win: 'Super',
};

function normalizeShortcut(value) {
  if (typeof value !== 'string') throw Error('Use a keyboard shortcut.');
  if (!value.trim()) return '';
  if (/^shift\s*\+\s*shift$/i.test(value.trim())) {
    if (process.platform !== 'darwin') throw Error('Double Shift is available on Mac only.');
    return 'Shift+Shift';
  }
  const parts = value.split('+').map((part) => part.trim().toLowerCase());
  const raw = parts.pop();
  const keys = parts.map((part) => (Object.hasOwn(aliases, part) ? aliases[part] : null));
  if (
    keys.includes(null) ||
    new Set(keys).size !== keys.length ||
    (process.platform !== 'darwin' && keys.includes('Command'))
  )
    throw Error('Use one combination, such as Ctrl+Shift+Space.');
  const fn = /^f(?:[1-9]|1\d|2[0-4])$/.test(raw);
  if (!fn && !keys.some((key) => key !== 'Shift'))
    throw Error('Add a modifier such as Alt or Ctrl.');
  const key =
    fn || /^[a-z0-9,./;'=\x60\\\[\]-]$/.test(raw)
      ? raw.toUpperCase()
      : names.find((name) => name.toLowerCase() === raw);
  if (!key) throw Error('Choose a letter, number, function key or navigation key.');
  return [...modifiers.filter((m) => keys.includes(m)), key].join('+');
}

function captureShortcut({
  app,
  service,
  globalShortcut,
  open,
  setDoubleShift = require('./liquid-glass.cjs').setDoubleShift,
}) {
  let active = '';
  let problem = '';
  const settings = () => {
    const {
      root,
      shortcut,
      customShortcut,
      enabled,
      position = 8,
      path = null,
      placement = 'append',
    } = service.preferences();
    // Earlier builds persisted automatic bindings even when never edited.
    const binding =
      shortcut === undefined || (!customShortcut && ['Alt+N', 'Shift+Shift'].includes(shortcut))
        ? defaultShortcut
        : shortcut;
    return {
      root,
      position,
      path,
      placement,
      shortcut: binding,
      customShortcut,
      enabled: !!(
        root &&
        binding &&
        (enabled ?? existsSync(join(app.getPath('userData'), 'quick-capture.enabled')))
      ),
    };
  };
  function unregister(key) {
    if (key === 'Shift+Shift') setDoubleShift();
    else globalShortcut.unregister(key);
  }
  function apply(next, persist) {
    const shortcut = normalizeShortcut(next.shortcut);
    const enabled = !!(next.enabled && next.root && shortcut);
    const desired = enabled ? shortcut : '';
    // Keep the old binding until both registration and the settings write succeed.
    if (desired && desired !== active) {
      if (desired === 'Shift+Shift') setDoubleShift(open);
      else if (!globalShortcut.register(desired, () => open()))
        throw Error('Shortcut unavailable. Choose a different combination.');
    }
    try {
      if (persist) service.configure({ ...next, shortcut, enabled });
    } catch (error) {
      if (desired && desired !== active) unregister(desired);
      throw error;
    }
    if (active && active !== desired) unregister(active);
    active = desired;
    problem = '';
  }
  return {
    restore() {
      if (!globalShortcut) return false;
      try {
        apply(settings(), false);
      } catch (error) {
        problem = error.message;
      }
      return !!active;
    },
    update(change) {
      const state = settings();
      if (change) {
        const next = { ...state, ...change };
        if (!next.root || !next.shortcut) next.enabled = false;
        apply(next, true);
      }
      return { ...settings(), enabled: !!active, error: problem };
    },
  };
}

module.exports = { captureShortcut, normalizeShortcut };
