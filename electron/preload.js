const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vtmk', {
  isElectron: true,
  sources: () => ipcRenderer.invoke('vtmk:sources'),
  pickSource: (pick) => ipcRenderer.invoke('vtmk:pick-source', pick),
  flash: () => ipcRenderer.send('vtmk:flash'),
});
