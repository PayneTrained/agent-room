// The phone page, opened in a phone-sized browser through an encrypted link like the one Tailscale makes.
const { spawn, execFileSync } = require('node:child_process');
const { chromium, devices } = require('playwright-core');
const attach = require('./attach.js');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), http = require('http'), https = require('https');
const installed = process.argv[2], win = process.platform === 'win32';
const shots = path.join(__dirname, '..', 'shots'); fs.mkdirSync(shots, { recursive: true });
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, x); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const T = fs.mkdtempSync(os.tmpdir() + '/ar-'), F = T + '/f', put = (f) => fs.writeFileSync(path.join(F, f), ''); fs.mkdirSync(F);
const fake = path.join(__dirname, 'fake.js'), HOST = 'my-pc.tail-test.ts.net:8443';
let pg, ph, child, browser; const errs = [];
const until = async (p, x, ms = 15000) => { const end = Date.now() + ms; while (!(await p.evaluate(x).catch(() => false))) { if (Date.now() > end) throw new Error('timed out: ' + x); await wait(50); } };
(async () => {
  // Where alerts go in this check, unlocked with the phone's own key.
  const mine = crypto.createECDH('prime256v1'); mine.generateKeys(); const auth = crypto.randomBytes(16), got = [];
  const mail = http.createServer(async (q, r) => {
    const parts = []; for await (const c of q) parts.push(c); const b = Buffer.concat(parts), h = (k, ...v) => { const m = crypto.createHmac('sha256', k); v.forEach((x) => m.update(x)); return m.digest(); }, one = Buffer.from([1]);
    const theirs = b.subarray(21, 86), key = h(b.subarray(0, 16), h(h(auth, mine.computeSecret(theirs)), 'WebPush: info\0', mine.getPublicKey(), theirs, one));
    const d = crypto.createDecipheriv('aes-128-gcm', h(key, 'Content-Encoding: aes128gcm\0', one).subarray(0, 16), h(key, 'Content-Encoding: nonce\0', one).subarray(0, 12)); d.setAuthTag(b.subarray(-16));
    const words = Buffer.concat([d.update(b.subarray(86, -16)), d.final()]); got.push({ ...JSON.parse(words.subarray(0, -1)), signed: /^vapid t=.+\..+\..+, k=.+/.test(q.headers.authorization) }); r.writeHead(201); r.end();
  });
  await new Promise((r) => mail.listen(0, '127.0.0.1', r)); const MAIL = `http://127.0.0.1:${mail.address().port}/`;
  child = spawn(installed || require('electron'), [...(installed ? [] : ['--no-sandbox', path.join(__dirname, '..', 'app')]), '--remote-debugging-port=9337', '--enable-logging=stderr'],
    { env: { ...process.env, ROOM_HOME: T, FAKE: F, CLAUDE_SCRIPT: fake, CODEX_SCRIPT: fake, TAILSCALE_SCRIPT: path.join(__dirname, 'faketail.js'), ROOM_NODE: process.execPath, ROOM_NO_ASK: '1', ROOM_PUSH_TEST: MAIL }, stdio: ['ignore', 'ignore', fs.openSync(path.join(shots, 'phone.log'), 'w')] });
  pg = await attach(9337); pg.setDefaultTimeout(15000); pg.on('pageerror', (e) => errs.push('pc ' + e));
  await until(pg, "document.querySelectorAll('.agent').length===2 && !openForm.querySelector('button.solid').disabled");
  const folder = path.join(T, 'Snake game'); fs.mkdirSync(folder); await pg.fill('#folder', folder); await pg.keyboard.press('Enter'); await pg.waitForSelector('#app:not([hidden])');
  const saved = () => JSON.parse(fs.readFileSync(path.join(T, 'projects', 'phone.json'), 'utf8'));

  // Setting up on the PC.
  await pg.click('#settingsBtn'); ok('off until you turn it on', !(await pg.isChecked('#phoneOn')) && !fs.existsSync(path.join(T, 'projects', 'phone.json')));
  await pg.click('#phoneOn'); await until(pg, "phoneBox.textContent.includes('not connected')"); put('ts-in');
  await until(pg, "phoneBox.textContent.includes('One click left')"); put('ts-ok'); await until(pg, "phoneBox.querySelector('.qr')"); ok('walks through Tailscale setup', (await pg.textContent('#phoneBox')).includes(`https://${HOST}/`));
  await pg.evaluate("phoneBox.scrollIntoView()"); await pg.screenshot({ path: path.join(shots, 'phone-setup.png') });

  // The encrypted link.
  const ssl = win ? ['C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'openssl'].find((f) => f === 'openssl' || fs.existsSync(f)) : 'openssl';
  execFileSync(ssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(F, 'key.pem'), '-out', path.join(F, 'cert.pem'), '-days', '2', '-subj', '/CN=my-pc.tail-test.ts.net'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  const port = saved().port, link = https.createServer({ key: fs.readFileSync(path.join(F, 'key.pem')), cert: fs.readFileSync(path.join(F, 'cert.pem')) }, (q, r) => { const o = http.request({ host: '127.0.0.1', port, method: q.method, path: q.url, headers: q.headers }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); r.on('close', () => a.destroy()); }); o.on('error', () => { if (!r.headersSent) r.writeHead(502); r.end(); }); q.pipe(o); });
  await new Promise((r) => link.listen(0, '127.0.0.1', r));
  const raw = (headers, p = '/', method = 'GET', data = '') => new Promise((ok, no) => { const q = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (r) => { r.resume(); ok(r.statusCode); }); q.on('error', no); q.end(data); });
  ok('other names are turned away', await raw({ host: `127.0.0.1:${port}` }) === 403 && await raw({ host: HOST, origin: 'https://bad.example', 'x-agent-room': '1' }, '/pair', 'POST', '{}') === 403);
  ok('nothing without connecting first', await raw({ host: HOST }, '/events') === 401 && await raw({ host: HOST, 'x-agent-room': '1' }, '/api/send', 'POST', '{}') === 401);

  browser = await chromium.launch({ ...(win ? { channel: 'msedge' } : process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: [`--host-resolver-rules=MAP my-pc.tail-test.ts.net 127.0.0.1:${link.address().port}`, '--ignore-certificate-errors', '--no-proxy-server'] });
  const phone = await browser.newContext({ ...devices['iPhone 15'], ignoreHTTPSErrors: true }); ph = await phone.newPage(); ph.setDefaultTimeout(15000); ph.on('pageerror', (e) => errs.push('phone ' + e));
  await ph.goto(`https://${HOST}/`); await until(ph, "$('gate').textContent.includes('Add to Home Screen')"); await ph.screenshot({ path: path.join(shots, 'phone-install.png') }); await ph.tap('#gate button');
  await ph.fill('#gate input', '12345678'); await until(ph, "$('gate').querySelector('.error').textContent.includes('Show a new code')"); ok('no code works until you show one', true);
  const code = async () => { await until(pg, "phoneBox.querySelector('.code') || [...phoneBox.querySelectorAll('button')].some((b) => b.textContent==='Show a code')"); if (!(await pg.$('#phoneBox .code'))) await pg.click('#phoneBox button:has-text("Show a code")'); await pg.waitForSelector('#phoneBox .code'); return (await pg.textContent('#phoneBox .code')).replace(/\D/g, ''); };
  const right = await code(), wrong = right === '00000000' ? '11111111' : '00000000'; await pg.screenshot({ path: path.join(shots, 'phone-code.png') });
  const tries = await ph.evaluate(async ([w, r]) => { const go = async (code) => (await (await fetch('/pair', { method: 'POST', headers: { 'x-agent-room': '1' }, body: JSON.stringify({ code }) })).json()).error; const out = []; for (let i = 0; i < 5; i++) out.push(await go(w)); out.push(await go(r)); return out; }, [wrong, right]);
  ok('five wrong tries end the code', /Too many/.test(tries[4]) && /new code/.test(tries[5]), tries.slice(-2).join(' | '));
  await ph.fill('#gate input', await code()); await until(ph, "$('gate').hidden && $('title').textContent==='Snake game'"); ok('the code connects the phone', saved().devices.length === 1 && !JSON.stringify(saved()).includes((await phone.cookies())[0].value));

  // Chatting and answering.
  const say = async (t) => { await ph.fill('#msg', t); await ph.tap('#go'); }, idle = () => until(ph, "!rooms.get(current).running", 30000);
  await say('hello'); await until(ph, "document.querySelectorAll('#log .claude .say').length>0 && document.querySelectorAll('#log .chatgpt .say').length>0", 30000); await idle(); ok('chat works both ways', await pg.evaluate("rooms.get(current).messages.some((m) => m.from==='you' && m.text==='hello')"));
  await say('MOCKUP please'); await until(ph, "document.querySelectorAll('#need .pick').length===2 && document.querySelectorAll('#need img').length===2", 40000); await wait(900); await ph.screenshot({ path: path.join(shots, 'phone-card.png') });
  await ph.tap('#need .pick'); await until(ph, "$('need').hidden"); await until(pg, "rooms.get(current).messages.some((m) => m.text==='I pick \"Big buttons\".')"); ok('cards can be answered from the phone', true); await idle();
  await pg.click('#programs'); await wait(300); await ph.selectOption('#to', 'claude');

  const limits = await ph.evaluate(async () => Promise.all(['settings', 'phone', 'phoneCode', 'phoneRemove', 'open', 'login', 'installUpdate', 'state'].map(async (n) => (await fetch('/api/' + n, { method: 'POST', headers: { 'x-agent-room': '1' }, body: '{}' })).status)));
  ok('a phone cannot change settings or let others in', limits.every((n) => n === 404), limits.join());
  const sub = { endpoint: MAIL + 'x', keys: { p256dh: mine.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  const on = await ph.evaluate(async (to) => { const go = (to) => fetch('/alerts', { method: 'POST', headers: { 'x-agent-room': '1' }, body: JSON.stringify({ to }) }).then((r) => r.status); return [await go({ ...to, endpoint: 'https://example.com/x' }), await go(to)]; }, sub);
  ok('alerts go only to real alert services', on.join() === '400,200' && got.length === 1 && got[0].signed, on.join());
  await say('PROGRAM two'); await until(ph, "document.querySelector('#need pre')", 20000); await wait(900);
  ok('asks above the message box', await ph.evaluate("document.querySelector('#need h2').textContent==='Run this on your computer?' && document.getElementById('need').getBoundingClientRect().bottom <= document.getElementById('send').getBoundingClientRect().top") && !fs.existsSync(path.join(folder, 'ran.txt'))); await ph.screenshot({ path: path.join(shots, 'phone-allow.png') });
  ok('no alert while you are looking', got.length === 1);
  await ph.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); looking()"); await wait(300);
  await ph.tap('#need .solid'); await until(ph, "document.querySelectorAll('[data-step=done]').length===1 && document.querySelector('#need pre')", 30000); ok('Allow on the phone runs it on the PC', fs.existsSync(path.join(folder, 'ran.txt')));
  await wait(900); ok('alerts when they need you', got.length === 2 && got[1].title === 'Claude needs your OK' && got[1].body.startsWith('Snake game: '), JSON.stringify(got.at(-1)));
  await ph.tap('#need .outline'); await until(ph, "document.querySelector('[data-step=denied]')"); ok("Don't allow works too", !fs.existsSync(path.join(folder, 'denied.txt'))); await until(ph, "document.querySelector('#need pre')"); await wait(900); await ph.tap('#need .solid'); await until(ph, "document.querySelector('[data-step=open] .outline')", 30000); await ph.tap('[data-step=open] .outline'); await until(ph, "document.querySelector('[data-step=stopped]')"); await idle(); await wait(900);
  ok('alerts when they finish', got.at(-1).title === 'They finished', got.map((g) => g.title).join(' | '));
  await ph.evaluate('delete document.visibilityState; looking()');
  await ph.tap('#menuBtn'); await ph.screenshot({ path: path.join(shots, 'phone-menu.png') }); await ph.tap('#menu .line:has-text("Files they made")'); await until(ph, "document.querySelectorAll('#view .line').length>0"); await ph.tap('#view .line:has-text("home.html")'); await until(ph, "document.querySelector('#view img')"); await ph.tap('#view .top button'); ok('files open on the phone', true);
  await ph.evaluate("for (const d of document.querySelectorAll('dialog[open]')) d.close()"); await ph.tap('#tasksBtn'); await until(ph, "document.getElementById('tasks').open"); await ph.tap('#tasks .top button'); await ph.screenshot({ path: path.join(shots, 'phone-chat.png') });

  // Two threads in one project are told apart.
  await ph.evaluate("for (const d of document.querySelectorAll('dialog[open]')) d.close()"); await pg.evaluate("call('newThread', { id: current })");
  await until(ph, "rooms.size === 2 && [...rooms.values()].every((r) => r.name.startsWith('Snake game: '))"); await until(ph, "$('title').textContent.startsWith('Snake game: ')"); ok('threads are told apart on the phone', await ph.evaluate("[...rooms.values()].some((r) => r.name === 'Snake game: New thread')"), await ph.textContent('#title'));
  await ph.tap('#menuBtn'); await wait(300); await ph.screenshot({ path: path.join(shots, 'phone-threads.png') }); await ph.evaluate("for (const d of document.querySelectorAll('dialog[open]')) d.close()");

  // Ending it.
  await pg.click('#phoneBox button:has-text("Remove")'); await until(ph, "!$('gate').hidden"); ok('removing a phone shuts it out', await ph.evaluate("fetch('/api/files', { method: 'POST', headers: { 'x-agent-room': '1' }, body: '{}' }).then((r) => r.status)") === 401);
  await pg.click('#phoneOn'); await wait(700); ok('off closes the way in', await raw({ host: HOST }).then(() => false, () => true) && fs.readFileSync(path.join(F, 'ts-config'), 'utf8') === '{}');
  ok('no page errors', !errs.length, errs.join(' | ')); child.kill(); await browser.close(); process.exit();
})().catch(async (e) => { console.error('FAIL', e.message.slice(0, 500), errs.join(' | ')); await pg?.screenshot({ path: path.join(shots, 'fail-pc.png') }).catch(() => {}); await ph?.screenshot({ path: path.join(shots, 'fail-phone.png') }).catch(() => {}); child?.kill(); await browser?.close().catch(() => {}); process.exit(1); });
