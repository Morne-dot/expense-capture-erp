const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("erpDesktop", {
  isDesktop: true,
  getSettings: () => ipcRenderer.invoke("erp:get-settings"),
  setWatchDir: (dir) => ipcRenderer.invoke("erp:set-watch-dir", dir),
  setArchiveDir: (dir) => ipcRenderer.invoke("erp:set-archive-dir", dir),
  chooseFolder: (kind) => ipcRenderer.invoke("erp:choose-folder", kind),
  watchStart: () => ipcRenderer.invoke("erp:watch-start"),
  saveFiled: (name, bytes) => ipcRenderer.invoke("erp:save-filed", name, bytes),
  saveExport: (name, bytes) => ipcRenderer.invoke("erp:save-export", name, bytes),
  openExport: (target) => ipcRenderer.invoke("erp:open-export", target),
  showExport: (target) => ipcRenderer.invoke("erp:show-export", target),
  ackProcessed: (sourcePath) => ipcRenderer.invoke("erp:ack-processed", sourcePath),
  getLocalIp: () => ipcRenderer.invoke("erp:get-local-ip"),
  syncStart: () => ipcRenderer.invoke("erp:sync-start"),
  syncStop: () => ipcRenderer.invoke("erp:sync-stop"),
  syncStatus: () => ipcRenderer.invoke("erp:sync-status"),
  onWatchedFile: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on("erp:watched-file", listener);
    return () => ipcRenderer.removeListener("erp:watched-file", listener);
  },
  onOpenFile: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on("erp:open-file", listener);
    return () => ipcRenderer.removeListener("erp:open-file", listener);
  },
});
