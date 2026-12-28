import { createRequire } from 'node:module';
import { expect, test, vi } from 'vite-plus/test';

const { captureShortcut, normalizeShortcut } = createRequire(import.meta.url)(
  './capture-shortcut.cjs',
);

const defaultShortcut = process.platform === 'darwin' ? 'Ctrl+Shift+N' : 'Ctrl+Shift+Space';
function harness() {
  let preferences = { root: null as string | null };
  const configure = vi.fn((next) => {
    preferences = next;
  });
  const active = new Map<string, () => void>();
  const register = vi.fn((combo: string, action: () => void) => {
    if (active.has(combo)) return false;
    active.set(combo, action);
    return true;
  });
  const unregister = vi.fn((combo: string) => active.delete(combo));
  const open = vi.fn();
  const create = () =>
    captureShortcut({
      app: { getPath: () => '/fictional' },
      globalShortcut: { register, unregister },
      open,
      setDoubleShift: (callback?: () => void) =>
        callback ? active.set('Shift+Shift', callback) : active.delete('Shift+Shift'),
      service: { configure, preferences: () => preferences },
    });
  return { active, configure, create, open, register };
}

test('the panel shortcut is opt-in, survives restart and releases its keys on clear', () => {
  const { active, create, open } = harness();
  const panel = create();
  expect(panel.update()).toMatchObject({ enabled: false, shortcut: defaultShortcut });
  panel.update({ root: '/garden' });
  expect(active.size).toBe(0);
  panel.update({ enabled: true });
  active.get(defaultShortcut)!();
  expect(open).toHaveBeenCalledOnce();
  panel.update({ shortcut: 'Ctrl+Shift+K' });
  expect([...active.keys()]).toEqual(['Ctrl+Shift+K']);
  active.clear();
  const restarted = create();
  restarted.restore();
  expect([...active.keys()]).toEqual(['Ctrl+Shift+K']);
  expect(restarted.update({ shortcut: '' })).toMatchObject({ enabled: false, shortcut: '' });
  expect(active.size).toBe(0);
});

test('a taken shortcut or failed preference write keeps the last working combination', () => {
  const { active, create, configure, register } = harness();
  const { update } = create();
  update({ enabled: true, root: '/garden' });
  register.mockReturnValueOnce(false);
  expect(() => update({ shortcut: 'Alt+Space' })).toThrow(/unavailable/);
  configure.mockImplementationOnce(() => {
    throw Error('Disk full');
  });
  expect(() => update({ shortcut: 'Alt+J' })).toThrow('Disk full');
  expect([...active.keys()]).toEqual([defaultShortcut]);
  expect(update()).toMatchObject({ enabled: true, shortcut: defaultShortcut });
  update({ root: null });
  expect(active.size).toBe(0);
});

test('manual input accepts Option and rejects ambiguous or unmodified global keys', () => {
  expect(normalizeShortcut(' shift + option + n ')).toBe('Alt+Shift+N');
  for (const key of ['A', 'Shift+T', 'Alt+Ctrl', 'Alt+Option+A', 'Ctrl+A+B', 'Alt+']) {
    expect(() => normalizeShortcut(key)).toThrow();
  }
});

test.each(['Alt+N', 'Shift+Shift'])(
  'migrates automatic %s but keeps explicitly recorded shortcuts',
  (shortcut) => {
    const { configure, create } = harness();
    configure({ root: '/garden', shortcut, enabled: true });
    const panel = create();
    expect(panel.update().shortcut).toBe(defaultShortcut);
    panel.restore();
    expect(panel.update().enabled).toBe(true);
    if (process.platform === 'darwin' || shortcut !== 'Shift+Shift') {
      panel.update({ customShortcut: true, shortcut });
      expect(create().update().shortcut).toBe(shortcut);
    }
  },
);

test('the nine capture positions follow the work area even on a display left of the main screen', () => {
  const { captureBounds } = createRequire(import.meta.url)('./capture-panel.cjs');
  const area = { x: -1200, y: 30, width: 1200, height: 800 };
  expect(captureBounds(area)).toEqual({ x: -510, y: 594, width: 490, height: 216 });
  for (const wide of [false, true]) {
    for (let i = 0; i < 9; i++) {
      const { x, y, width, height } = captureBounds(area, i, wide);
      expect(x).toBe([-1180, -600 - width / 2, -20 - width][i % 3]);
      expect(y).toBe([50, 430 - height / 2, 810 - height][Math.floor(i / 3)]);
    }
  }
  const small = { x: 0, y: 0, width: 450, height: 310 };
  expect(captureBounds(small, 8, true)).toEqual(small);
});
