// jsdom has no layout engine. Exercise path fitting at real widths in Electron.
if (typeof window !== 'undefined' && !window.ResizeObserver) {
  globalThis.ResizeObserver = class {
    disconnect() {}
    observe() {}
    unobserve() {}
  };
}
