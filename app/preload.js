'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  openFile: (id, file) => ipcRenderer.invoke('open-file', String(id), String(file)),
  showFolder: (id, file) => ipcRenderer.invoke('show-folder', String(id), file === undefined ? null : String(file)),
});
