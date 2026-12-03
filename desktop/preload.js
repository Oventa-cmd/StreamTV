/* Schmale Brücke für die Web-App: woran sie die Windows-App erkennt und wie sie VLC startet. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('StreamTVDesktop', {
  platform: process.platform,
  vlcAvailable: () => ipcRenderer.invoke('vlc:available'),
  openVlc: (url, title) => ipcRenderer.invoke('vlc:open', String(url || ''), String(title || ''))
});
