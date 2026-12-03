/* Schmale Brücke für die Web-App: woran sie die Windows-App erkennt und wie sie VLC startet. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('StreamTVDesktop', {
  platform: process.platform,
  remuxBase: () => ipcRenderer.invoke('rx:base'),
  remuxProbe: url => ipcRenderer.invoke('rx:probe', String(url || '')),
  remuxStop: () => ipcRenderer.invoke('rx:stop'),
  vlcAvailable: () => ipcRenderer.invoke('vlc:available'),
  openVlc: (url, title) => ipcRenderer.invoke('vlc:open', String(url || ''), String(title || ''))
});
