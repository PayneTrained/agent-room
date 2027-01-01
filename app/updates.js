// Checks the download page for a newer version, downloads it quietly, and installs it when the app closes.
'use strict';
const HOURS = 60 * 60 * 1000;
module.exports = function createUpdates({ app, busy, changed }) {
  const status = { version: app.getVersion(), state: 'off' };
  const set = (v) => { delete status.next; delete status.percent; delete status.error; Object.assign(status, v); changed(status); };
  if (!app.isPackaged || process.platform !== 'win32') return { status, check() {}, install() {}, shutdown() {} };
  const updater = require('./updater-lib.js');
  updater.logger = null;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowDowngrade = false;
  set({ state: 'current' });
  let next = '', asked = false;
  updater.on('checking-for-update', () => set({ state: 'checking' }));
  updater.on('update-not-available', () => set({ state: 'current' }));
  updater.on('update-available', (i) => { next = i.version; set({ state: 'downloading', next, percent: 0 }); });
  updater.on('download-progress', (p) => { const percent = Math.floor(p.percent); if (percent !== status.percent) set({ state: 'downloading', next, percent }); });
  updater.on('update-downloaded', (i) => set({ state: 'ready', next: i.version }));
  // A failed check never gets in the way. It only shows in Settings, and only if you asked for the check.
  updater.on('error', () => { if (status.state !== 'ready') set({ state: 'current', ...(asked && { error: "Couldn't check for updates. Try again later." }) }); });
  const check = (byHand) => {
    if (['checking', 'downloading', 'ready'].includes(status.state)) return;
    asked = !!byHand;
    updater.checkForUpdates().then((r) => r?.downloadPromise).catch(() => {}); // the error event above reports it
  };
  setTimeout(check, 5000).unref();
  setInterval(check, 4 * HOURS).unref();
  return {
    status, check,
    install() {
      if (status.state !== 'ready') return;
      if (busy()) throw new Error("They're still working. The update installs when you close the app.");
      updater.quitAndInstall(true, true);
    },
    shutdown() { updater.autoInstallOnAppQuit = false; }, // Windows would cut the install off halfway
  };
};
