const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ideeCapture', {
  close: () => ipcRenderer.send('idee:capture-close'),
  destination: (path) => ipcRenderer.invoke('idee:capture-destination', path),
  onSession: (callback) => {
    ipcRenderer.on('idee:capture-session', (_, workspace) => callback(workspace));
    ipcRenderer.send('idee:capture-listening');
  },
  list: () => ipcRenderer.invoke('idee:capture-list'),
  mode: (path) => ipcRenderer.invoke('idee:capture-mode', path),
  onDismiss: (callback) => {
    const dismiss = () => callback();
    ipcRenderer.on('idee:capture-dismiss', dismiss);
    return () => ipcRenderer.removeListener('idee:capture-dismiss', dismiss);
  },
  open: (path) => ipcRenderer.invoke('idee:capture-open', path),
  ready: () => ipcRenderer.send('idee:capture-ready'),
  resize: (wide) => ipcRenderer.send('idee:capture-resize', wide),
  save: (draft, expand) => ipcRenderer.invoke('idee:capture-save', draft, expand),
});
