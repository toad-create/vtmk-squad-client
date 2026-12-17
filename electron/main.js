const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell, Menu } = require('electron');
const path = require('node:path');

let win = null;
let pickedSource = null; // {id, audio}: chosen in the in-app picker just before getDisplayMedia

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 940, minHeight: 600, backgroundColor: '#0b0f16', title: 'VTMK SQUAD',
    icon: path.join(__dirname, '..', 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  // Links open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
  win.on('closed', () => { win = null; });
  win.on('focus', () => win && win.flashFrame(false));
}

app.whenReady().then(() => {
  const allowed = new Set(['media', 'display-capture', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  // getDisplayMedia() is answered with the source chosen in the app's own picker (optionally with system audio).
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const source = pickedSource && sources.find((s) => s.id === pickedSource.id);
      if (!source) return callback({});
      callback(pickedSource.audio && process.platform === 'win32' ? { video: source, audio: 'loopback' } : { video: source });
    } catch { callback({}); }
  }, { useSystemPicker: false });

  ipcMain.handle('vtmk:sources', async () => {
    const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
    return list.map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL(), isScreen: s.id.startsWith('screen:') }));
  });
  ipcMain.handle('vtmk:pick-source', (_e, pick) => { pickedSource = pick && typeof pick.id === 'string' ? { id: pick.id, audio: !!pick.audio } : null; return true; });
  ipcMain.on('vtmk:flash', () => { if (win && !win.isFocused()) win.flashFrame(true); });
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
