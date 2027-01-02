// The Agent Room window.
'use strict';
const { app, powerSaveBlocker, BrowserWindow, WebContentsView, Menu, dialog, ipcMain, net, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pathToFileURL, fileURLToPath } = require('node:url');
const createServer = require('./server.js');
const createUpdates = require('./updates.js');
const snap = require('./snap.js');

app.setName('Agent Room');
if (process.env.ROOM_HOME) app.setPath('userData', process.env.ROOM_HOME);
app.setAppUserModelId('app.agentroom.desktop');

let blocker = null, win = null, room = null, updates = null, quitting = false;

async function start() {
  const user = app.getPath('userData');
  const local = process.env.ROOM_HOME || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Agent Room') : user);
  const key = crypto.randomBytes(24).toString('hex');
  updates = createUpdates({ app, busy: () => room.busy(), changed: (s) => room?.announce({ type: 'update', update: s }) });
  room = createServer({
    updates, snap,
    awake: (on) => { if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension'); else if (!on && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; } },
    icon: async (file) => { const i = await app.getFileIcon(file, { size: 'large' }); return i.isEmpty() ? null : i.toDataURL(); },
    data: path.join(user, 'projects'),
    agentsDir: path.join(local, 'agents'),
    projectsDir: path.join(app.getPath('documents'), 'Agent Room Projects'),
    fetch: (url) => net.fetch(url),
    key,
    onIdle: () => { if (win && !win.isFocused()) win.flashFrame(true); },
  });
  const port = await room.listen(0);
  const home = `http://127.0.0.1:${port}/`;

  // Only this window knows the key, so no other program or website can use the app.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [home + '*'] }, (d, done) => done({ requestHeaders: { ...d.requestHeaders, 'x-room-key': key } }));
  // The page may use the microphone. Cameras and everything else stay off.
  const micOnly = (wc, permission, types) => !!win && wc === win.webContents && permission === 'media' && types.length > 0 && types.every((t) => t === 'audio');
  session.defaultSession.setPermissionRequestHandler((wc, p, done, d) => done(micOnly(wc, p, d.mediaTypes || [])));
  session.defaultSession.setPermissionCheckHandler((wc, p, _origin, d) => micOnly(wc, p, [d.mediaType]));

  const sizeFile = path.join(user, 'window.json');
  let size = {};
  try { size = JSON.parse(fs.readFileSync(sizeFile, 'utf8')); } catch { /* first run */ }
  win = new BrowserWindow({
    width: Math.max(760, Number(size.width) || 1280), height: Math.max(560, Number(size.height) || 820),
    minWidth: 480, minHeight: 520, show: false, title: 'Agent Room',
    backgroundColor: room.settings.look.theme === 'dark' ? '#211f1c' : '#faf9f5',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  if (size.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  setTimeout(() => { if (win && !win.isVisible()) win.show(); }, 5000); // never stay hidden
  win.on('focus', () => win.flashFrame(false));

  // Links open in the normal browser. The app window never leaves the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url !== home) e.preventDefault(); });
  win.webContents.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.on('close', (e) => {
    if (!quitting && !process.env.ROOM_NO_ASK && room.busy()) {
      const pick = dialog.showMessageBoxSync(win, { type: 'question', title: 'Agent Room', message: "They're still working", detail: 'Closing the app stops them. Files already changed stay changed.', buttons: ['Keep working', 'Stop and close'], defaultId: 0, cancelId: 0 });
      if (pick === 0) return e.preventDefault();
    }
    quitting = true;
    try { fs.writeFileSync(sizeFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* not important */ }
  });
  win.on('query-session-end', () => { quitting = true; updates.shutdown(); }); // don't hold up a Windows shutdown
  win.on('session-end', () => room.stopAll());
  win.on('closed', () => { win = null; });

  const mine = (e) => win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
  ipcMain.handle('pick-folder', async (e) => {
    if (!mine(e)) return null;
    const r = await dialog.showOpenDialog(win, { title: 'Choose a project folder', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('show-folder', (e, id, file) => {
    const f = mine(e) && file && room.fileOf(id, file);
    if (f) return shell.showItemInFolder(f.path);
    const folder = mine(e) && room.folderOf(id);
    if (folder && fs.existsSync(folder)) shell.openPath(folder);
  });
  // Opens documents in the program they belong to. Anything that could run is only shown in its folder.
  ipcMain.handle('open-file', async (e, id, file) => {
    const f = mine(e) && room.fileOf(id, file);
    if (!f) return 'gone';
    if (f.open && !(await shell.openPath(f.path))) return 'opened';
    shell.showItemInFolder(f.path);
    return 'shown';
  });
  // Starts a program in the project, only after you say yes here. The agents can't reach this.
  ipcMain.handle('run-file', async (e, id, file) => {
    const f = mine(e) && room.fileOf(id, file);
    if (!f || !f.program) return 'gone';
    if (!process.env.ROOM_NO_ASK) {
      const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Agent Room', message: `Run ${path.basename(f.path)}?`, detail: "It's a program in your project folder. Once it's running, it can do anything you can do on this PC, so only run it if you trust it.", buttons: ['Run it', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true });
      if (r.response !== 0) return 'no';
    }
    return await shell.openPath(f.path) ? 'failed' : 'started';
  });
  // Web pages the agents make open beside the chat, cut off from the app: no key, no preload, nothing kept.
  let pane = null;
  const closePane = () => { if (!pane) return; const { view } = pane; pane = null; win?.contentView.removeChildView(view); view.webContents.close(); };
  ipcMain.handle('pane-open', async (e, id, file) => {
    const f = mine(e) && room.fileOf(id, file);
    if (!f || !/\.html?$/i.test(f.path)) { if (mine(e)) closePane(); return 'gone'; }
    if (!pane) {
      const own = session.fromPartition('file-pane');
      own.setPermissionRequestHandler((_w, _p, done) => done(false));
      own.setPermissionCheckHandler(() => false);
      own.removeAllListeners('will-download'); own.on('will-download', (x) => x.preventDefault());
      const view = new WebContentsView({ webPreferences: { session: own, sandbox: true, contextIsolation: true, nodeIntegration: false, safeDialogs: true } });
      pane = { view };
      view.setVisible(false); view.setBackgroundColor('#ffffff');
      view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      // Links between the project's own pages work. Everything else stays put.
      view.webContents.on('will-navigate', (x, url) => { try { const root = fs.realpathSync(room.folderOf(pane.id)), r = path.relative(root, fs.realpathSync(fileURLToPath(url))); if (r && !r.startsWith('..') && !path.isAbsolute(r) && /\.html?$/i.test(r)) return; } catch { /* not one of its files */ } x.preventDefault(); });
      win.contentView.addChildView(view);
    }
    pane.id = id;
    pane.view.webContents.loadURL(pathToFileURL(f.path).href).catch(() => {});
    return 'shown';
  });
  ipcMain.handle('pane-place', (e, at) => {
    if (!mine(e) || !pane) return;
    if (at) { const z = win.webContents.getZoomFactor(), [x, y, width, height] = at.map((n) => Math.round(n * z)); pane.view.setBounds({ x, y, width, height }); }
    pane.view.setVisible(!!at);
  });
  ipcMain.handle('pane-close', (e) => { if (mine(e)) closePane(); });
  win.webContents.on('did-navigate', closePane);
  await win.loadURL(home);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  // Keeps text shortcuts (copy, paste, undo, zoom) working without showing a menu bar.
  Menu.setApplicationMenu(process.platform === 'darwin' ? undefined : Menu.buildFromTemplate([{ role: 'editMenu' }, { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] }]));
  app.on('browser-window-created', (_e, w) => w.setMenuBarVisibility(false));
  app.whenReady().then(start).catch((e) => { dialog.showErrorBox("Agent Room couldn't start", e.message); app.exit(1); });
  app.on('window-all-closed', () => app.quit());
  let stopped = false;
  app.on('will-quit', (e) => {
    if (stopped || !room) return;
    e.preventDefault();
    stopped = true;
    room.stopAll();
    setTimeout(() => app.exit(0), 600);
  });
}
