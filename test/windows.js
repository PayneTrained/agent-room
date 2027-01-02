// On real Windows: installs the app, checks voice, then lets it update itself from a local test page.
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const asar = import('@electron/asar');
const attach = require('./attach.js');
const root = path.join(__dirname, '..');
const dir = path.join(process.env.LOCALAPPDATA, 'Programs', 'agent-room'), exe = path.join(dir, 'Agent Room.exe');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const version = async () => { try { const a = await asar; const f = path.join(dir, 'resources', 'app.asar'); a.uncache?.(f); return JSON.parse(a.extractFile(f, 'package.json')).version; } catch { return null; } };
async function until(what, test, seconds) { const end = Date.now() + seconds * 1000; for (;;) { const v = await test(); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await wait(300); } }
(async () => {
  const now = JSON.parse(fs.readFileSync(path.join(root, 'app', 'package.json'))).version;
  execFileSync(path.join(root, 'out', 'Agent-Room-Setup.exe'), ['/S'], { stdio: 'inherit' });
  await until('install', async () => (await version()) === now, 60); console.log('PASS installed', now);
  spawnSync('taskkill', ['/IM', 'Agent Room.exe', '/F']);
  execFileSync(process.execPath, [path.join(__dirname, 'app.js'), exe], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(__dirname, 'room.js'), exe], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(__dirname, 'phone.js'), exe], { stdio: 'inherit' });

  const next = path.join(root, 'out-next');
  const feed = http.createServer((q, s) => { const f = path.join(next, path.basename(new URL(q.url, 'http://x').pathname)); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(s); });
  await new Promise((r) => feed.listen(8099, '127.0.0.1', r));
  const yml = path.join(dir, 'resources', 'app-update.yml'), real = fs.readFileSync(yml, 'utf8');
  if (!/owner: PayneTrained/.test(real)) throw new Error('app-update.yml does not point at the download page');
  fs.writeFileSync(yml, 'provider: generic\nurl: http://127.0.0.1:8099/\nupdaterCacheDirName: agent-room-updater\n');
  // The first copy can take a moment to let go of its port, so make sure it's gone and use another one.
  const running = () => /Agent Room\.exe/.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Agent Room.exe']).stdout.toString());
  spawnSync('taskkill', ['/IM', 'Agent Room.exe', '/F', '/T']);
  await until('first copy to close', () => !running(), 30);
  const log = path.join(root, 'shots', 'update.log');
  const child = spawn(exe, ['--remote-debugging-port=9334', '--enable-logging=stderr'], { env: { ...process.env, ROOM_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'ar-')) }, stdio: ['ignore', 'ignore', fs.openSync(log, 'w')] });
  child.on('exit', (code) => console.log('app closed, code', code));
  const pg = await attach(9334).catch((e) => { console.log(fs.readFileSync(log, 'utf8').slice(-3000)); throw e; });
  await pg.waitForSelector('#updateBar:not([hidden])', { timeout: 120000 }); console.log('PASS update offered:', await pg.textContent('#updateText'));
  await pg.screenshot({ path: path.join(root, 'shots', 'update.png') });
  await pg.click('#updateNow');
  const want = /version: (.+)/.exec(fs.readFileSync(path.join(next, 'latest.yml'), 'utf8'))[1].trim();
  await until('update', async () => (await version()) === want, 120); console.log('PASS updated itself to', want);
  await until('reopen', () => /Agent Room\.exe/.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Agent Room.exe']).stdout.toString()), 60); console.log('PASS reopened after updating');
  spawnSync('taskkill', ['/IM', 'Agent Room.exe', '/F', '/T']);
  feed.close(); process.exit();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
