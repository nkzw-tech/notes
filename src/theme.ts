export const themeKey = 'notes.theme';
export type Theme = 'dark' | 'light' | 'system';

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(themeKey);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

// Apollo reads the attribute. The native shell also needs the choice for its
// window material, menus and dialogs.
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.nkzw = theme === 'system' ? 'auto' : theme;
  window.meetings?.setTheme?.(theme);
}
