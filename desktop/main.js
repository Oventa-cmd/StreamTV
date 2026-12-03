/* =====================================================================
   StreamTV – Windows-App (Electron-Hülle um die Web-Version)
   - Lädt die Web-App von GitHub Pages → jede neue Version ist sofort da, ohne neue .exe.
   - Im Gegensatz zu Chrome: http-Streams des Anbieters laufen ohne „Unsichere Inhalte zulassen“
     (kein Mixed-Content-/CORS-Block), Anbieter-Abfragen gehen direkt statt über den Proxy.
   - UHD (HEVC), das der PC im Browser-Player nicht kann: Übergabe an einen installierten VLC.
   ===================================================================== */
const { app, BrowserWindow, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const remux = require('./remux');

const START_URL = process.env.STREAMTV_URL || 'https://oventa-cmd.github.io/StreamTV/';

// HEVC über die Grafikkarte, sofern sie es kann (in neueren Chromium-Versionen ohnehin Standard)
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let win = null;

/* ---------- Fenstergröße merken ---------- */
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch (e) { return {}; }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    const s = { maximized: win.isMaximized(), full: win.isFullScreen() };
    if (!s.maximized && !s.full) s.bounds = win.getBounds();
    else s.bounds = (loadState().bounds || undefined);
    fs.writeFileSync(stateFile(), JSON.stringify(s));
  } catch (e) {}
}

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    width: 1400, height: 860, minWidth: 640, minHeight: 400,
    ...(st.bounds || {}),
    backgroundColor: '#000000',
    title: 'StreamTV',
    icon: path.join(__dirname, 'res', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Kein Mixed-Content-/CORS-Block: http-Streams und Anbieter-API direkt.
      // Geladen wird ausschließlich die eigene Web-App (siehe Navigation unten).
      webSecurity: false,
      allowRunningInsecureContent: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  });
  win.setMenu(null);
  if (st.maximized) win.maximize();
  if (st.full) win.setFullScreen(true);
  win.once('ready-to-show', () => win.show());
  win.on('close', saveState);

  // Nur die eigene Web-App im Fenster; alle anderen Links im Standard-Browser
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(START_URL) || url.startsWith('file:')) return;
    e.preventDefault();
    openOutside(url);
  });

  // Kein Internet / Seite nicht erreichbar → eigene Hinweisseite mit „Erneut versuchen“
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;   // -3 = abgebrochen (z. B. neue Navigation)
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { u: START_URL } });
  });

  // Tasten: F11 Vollbild, F5/Strg+R neu laden, Strg+Umschalt+I Entwicklertools
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (i.key === 'F5' || (i.control && i.key.toLowerCase() === 'r')) { win.webContents.reloadIgnoringCache(); e.preventDefault(); }
    else if (i.control && i.shift && i.key.toLowerCase() === 'i') { win.webContents.toggleDevTools(); e.preventDefault(); }
  });

  win.loadURL(START_URL);
}

function openOutside(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') shell.openExternal(u.href);
  } catch (e) {}
}

/* ---------- VLC (für UHD/HEVC und Formate, die der eingebaute Player nicht kann) ---------- */
function findVlc() {
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, 'VideoLAN', 'VLC', 'vlc.exe');
    try { if (fs.existsSync(p)) return Promise.resolve(p); } catch (e) {}
  }
  // Sonst über die Registry (Installationsort frei gewählt)
  return new Promise(res => {
    if (process.platform !== 'win32') return res(null);
    execFile('reg', ['query', 'HKLM\\SOFTWARE\\VideoLAN\\VLC', '/ve'], { windowsHide: true }, (err, out) => {
      const m = !err && /REG_SZ\s+(.+vlc\.exe)/i.exec(String(out));
      res(m && fs.existsSync(m[1].trim()) ? m[1].trim() : null);
    });
  });
}

// Serien & Filme über ffmpeg (siehe remux.js)
let rxReady = null;
ipcMain.handle('rx:base', async () => { if (rxReady) await rxReady; return remux.base(); });
ipcMain.handle('rx:probe', (e, url) => remux.probe(String(url || '')));
ipcMain.handle('rx:stop', () => remux.stop());

ipcMain.handle('vlc:available', async () => !!(await findVlc()));
ipcMain.handle('vlc:open', async (e, url, title) => {
  let u;
  try { u = new URL(String(url)); } catch (x) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const exe = await findVlc();
  if (!exe) return false;
  const args = ['--fullscreen', '--no-video-title-show'];
  if (title) args.push('--meta-title=' + String(title).slice(0, 200));
  args.push(u.href);
  try {
    const p = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    p.unref();
    return true;
  } catch (x) { return false; }
});

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

if (gotLock) app.whenReady().then(() => {
  // Nur Vollbild und Zwischenablage erlauben, sonst nichts (Kamera, Mikrofon, Standort …)
  const ok = new Set(['fullscreen', 'clipboard-sanitized-write', 'clipboard-read']);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ok.has(perm)));
  if (remux.available()) rxReady = remux.start();
  createWindow();
});

app.on('window-all-closed', () => { remux.stop(); app.quit(); });
