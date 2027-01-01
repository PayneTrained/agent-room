// Takes a picture of a web page an agent made, in a hidden window that's cut off from the app.
'use strict';
const { BrowserWindow, session } = require('electron');
const { pathToFileURL } = require('node:url');
const WIDTH = 1280, HEIGHT = 800, SETTLE_MS = 1200, LIMIT_MS = 12000;

let line = Promise.resolve(); // one at a time
module.exports = (file) => { const mine = line.then(() => take(file)); line = mine.catch(() => {}); return mine; };

async function take(file) {
  const own = session.fromPartition('file-pictures'); // nothing in it is saved, and it has no key to the app
  own.setPermissionRequestHandler((_w, _p, done) => done(false));
  own.setPermissionCheckHandler(() => false);
  own.removeAllListeners('will-download');
  own.on('will-download', (e) => e.preventDefault());
  const w = new BrowserWindow({ show: false, width: WIDTH, height: HEIGHT, webPreferences: { session: own, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true } });
  let timer;
  try {
    const wc = w.webContents;
    wc.setAudioMuted(true); wc.setFrameRate(10);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    let last = null;
    wc.on('paint', (_e, _area, image) => { last = image; });
    const late = new Promise((r) => { timer = setTimeout(r, LIMIT_MS); });
    await Promise.race([late, wc.loadURL(pathToFileURL(file).href).then(() => new Promise((r) => setTimeout(r, SETTLE_MS)))]);
    if (!last || last.isEmpty()) throw new Error('No picture.');
    return last.resize({ width: 960, quality: 'best' }).toDataURL();
  } finally { clearTimeout(timer); w.destroy(); }
}
