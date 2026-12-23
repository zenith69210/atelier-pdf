const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("host", {
  api: (fn, args) => ipcRenderer.invoke("api", fn, args),
  call: (name, args) => ipcRenderer.invoke("host:" + name, args),
  on: (name, cb) => ipcRenderer.on(name, (_e, v) => cb(v)),
  pathOf: (file) => webUtils.getPathForFile(file),
  mac: process.platform === "darwin",
});
