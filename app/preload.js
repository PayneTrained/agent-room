'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  openFile: (id, file) => ipcRenderer.invoke('open-file', String(id), String(file)),
  runFile: (id, file) => ipcRenderer.invoke('run-file', String(id), String(file)),
  openPane: (id, file) => ipcRenderer.invoke('pane-open', String(id), String(file)),
  placePane: (at) => ipcRenderer.invoke('pane-place', at && at.map(Number)),
  closePane: () => ipcRenderer.invoke('pane-close'),
  showFolder: (id, file) => ipcRenderer.invoke('show-folder', String(id), file === undefined ? null : String(file)),
});
