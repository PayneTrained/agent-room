// Lets your own phone use the app. Off until you turn it on.
// A small separate server answers only on this PC. Tailscale links it, encrypted, to your own devices, and each phone has to be let in with a code from this screen.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const qrcode = require('./phone/qrcode.js');
const alerts = require('./push.js');

const WIN = process.platform === 'win32';
const MAY = ['send', 'choose', 'allow', 'endStep', 'resume', 'stop', 'files', 'preview', 'read']; // all a phone can ask for
const CODE_MS = 10 * 60e3, MAX_WRONG = 5, MAX_DEVICES = 10, KEPT_MESSAGES = 60;
const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT' };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const FILES = { '/': ['page.html', 'text/html; charset=utf-8'], '/page.js': ['page.js', 'text/javascript'], '/sw.js': ['sw.js', 'text/javascript'], '/icon-180.png': ['icon-180.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'],
  '/figtree.woff2': ['../fonts/figtree.woff2', 'font/woff2'], '/source-serif.woff2': ['../fonts/source-serif.woff2', 'font/woff2'] };
const MANIFEST = JSON.stringify({ name: 'Agent Room', short_name: 'Agent Room', id: '/', start_url: '/', scope: '/', display: 'standalone', background_color: '#faf9f5', theme_color: '#faf9f5', icons: [{ src: '/icon-180.png', sizes: '180x180', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] });

module.exports = function createPhone({ file, api, rooms, look, body, changed, awake = () => {} }) {
  let kept; try { kept = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { kept = {}; }
  kept = { on: kept.on === true, awake: kept.awake !== false, port: kept.port || 0, door: kept.door || 0, devices: Array.isArray(kept.devices) ? kept.devices : [], keys: kept.keys || null };
  const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(kept, null, 1)); fs.renameSync(file + '.tmp', file); };
  let stage = kept.on ? 'starting' : 'off', link = null, problem = null, host = null, code = null, timer = null, child = null, server = null, round = 0;
  const streams = new Map(); // open page -> its device

  const status = () => ({ stage, link, problem, awake: kept.awake, url: host && `https://${host}/`, qr: stage === 'ready' ? picture(`https://${host}/`) : null,
    code: code && code.until > Date.now() ? code.digits : null, devices: kept.devices.map((d) => ({ id: d.id, name: d.name, seen: d.seen, here: [...streams.values()].some((s) => s.device === d.id), alerts: !!d.push })) });
  const tell = () => { awake(kept.on && kept.awake && stage === 'ready'); changed(status()); };
  const at = (s, extra = {}) => { stage = s; link = extra.link || null; problem = extra.problem || null; tell(); };
  function picture(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => +q.isDark(y, x)).join('')); }

  // ---------- Tailscale ----------
  function program() {
    if (process.env.TAILSCALE_SCRIPT) return [process.env.ROOM_NODE || process.execPath, process.env.TAILSCALE_SCRIPT];
    if (!WIN) return ['tailscale'];
    return [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe')];
  }
  function cli(args, { heard = () => {}, limit = 20000 } = {}) {
    return new Promise((resolve) => {
      const [cmd, ...first] = program(); let out = '', err = '';
      const c = spawn(cmd, [...first, ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
      const stop = setTimeout(() => c.kill(), limit);
      child = c;
      c.stdout.on('data', (d) => { out += d; heard(out); }); c.stderr.on('data', (d) => { err += d; heard(out + err); });
      const end = (r) => { clearTimeout(stop); if (child === c) child = null; resolve(r); };
      c.on('error', (e) => end({ missing: e.code === 'ENOENT', code: -1, out, err: err || e.message }));
      c.on('close', (n) => end({ code: n, out, err }));
    });
  }
  const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const DOOR = 8443; // leaves the usual one free in case you use Tailscale for something else
  async function connect() {
    const mine = ++round, old = () => mine !== round || !kept.on;
    clearTimeout(timer);
    const again = (ms) => { if (!old()) timer = setTimeout(() => connect().catch(() => {}), ms); };
    try {
      if (!server) await listen();
      const s = await cli(['status', '--json', '--peers=false']); if (old()) return;
      if (s.missing) { at('missing'); return again(5000); }
      const st = json(s.out);
      if (st?.BackendState === 'Starting') { if (stage !== 'starting') at('starting'); return again(2000); }
      if (st?.BackendState !== 'Running') { at('signin'); return again(4000); }
      const name = String(st.Self?.DNSName || '').replace(/\.$/, '').toLowerCase();
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) { at('problem', { problem: 'This PC has no Tailscale name yet. Turn on MagicDNS on the DNS page of your Tailscale settings.' }); return again(8000); }
      const target = `http://127.0.0.1:${kept.port}`;
      const now = async () => json((await cli(['serve', 'status', '--json'])).out) || {};
      let config = await now(); if (old()) return;
      if (!kept.door) { kept.door = DOOR; while (config.TCP?.[kept.door]) kept.door++; save(); }
      const here = `${name}:${kept.door}`, open = (c) => c.Web?.[here]?.Handlers?.['/']?.Proxy === target;
      if (!open(config)) {
        const r = await cli(['serve', '--bg', `--https=${kept.door}`, target], { limit: 10 * 60e3, heard: (t) => { const u = /https:\/\/login\.tailscale\.com\/\S+/.exec(t)?.[0]; if (u && !old() && link !== u) at('consent', { link: u }); } });
        if (old()) return;
        config = await now(); if (old()) return;
        if (!open(config)) { if (stage !== 'consent') at('problem', { problem: `Tailscale said: ${(r.err || r.out || 'nothing').trim().slice(0, 300)}` }); return again(8000); }
      }
      // Never on the open internet, even if that was switched on by hand.
      if (config.AllowFunnel?.[here]) { host = null; at('problem', { problem: `Tailscale is set to share this with the whole internet, so phone access is paused. Turn off Funnel for port ${kept.door}.` }); return again(8000); }
      host = here; if (stage !== 'ready') at('ready');
      again(60000); // notices when Tailscale is turned off, or the name changes
    } catch (e) { if (!old()) { at('problem', { problem: e.message }); again(8000); } }
  }
  async function turn(on) {
    if (on === kept.on) return status();
    kept.on = on; round++; clearTimeout(timer); child?.kill(); host = null; code = null;
    if (on) { if (!kept.keys) kept.keys = alerts.newKeys(); save(); at('starting'); connect(); return status(); }
    save(); close(); at('off');
    if (kept.door) cli(['serve', `--https=${kept.door}`, 'off']);
    return status();
  }

  // ---------- the phone's own way in ----------
  const cookie = (req) => /(?:^|; )__Host-room=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const who = (req) => { const c = cookie(req), h = c && Buffer.from(sha(c)); return h && kept.devices.find((d) => crypto.timingSafeEqual(Buffer.from(d.hash), h)); };
  const label = (r) => (rooms().filter((x) => x.folder === r.folder).length > 1 ? `${r.name}: ${r.title}` : r.name);
  const trim = (r) => ({ id: r.id, name: label(r), project: r.name, title: r.title, at: r.at, tasks: r.tasks, helpers: r.helpers, running: r.running, more: r.messages.length > KEPT_MESSAGES,
    messages: r.messages.slice(-KEPT_MESSAGES).map((m) => (m.step?.output?.length > 2000 ? { ...m, step: { ...m.step, output: m.step.output.slice(-2000) } } : m)) });
  function listen() {
    const s = http.createServer((req, res) => answer(req, res).catch((e) => { if (!res.headersSent) { res.writeHead(500); res.end(); } else res.destroy(); void e; }));
    const go = (port) => new Promise((ok, no) => { s.once('error', no); s.listen(port, '127.0.0.1', () => { s.off('error', no); ok(); }); });
    return go(kept.port).catch((e) => { if (e.code === 'EADDRINUSE' || e.code === 'EACCES') return go(0); throw e; }).then(() => { server = s; if (kept.port !== s.address().port) { kept.port = s.address().port; save(); } });
  }
  function close() { for (const r of streams.keys()) r.end(); streams.clear(); server?.close(); server?.closeAllConnections(); server = null; }
  async function answer(req, res) {
    const reply = (n, v, extra = {}) => { res.writeHead(n, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(v)); };
    if (!host || req.headers.host !== host) return reply(403, { error: 'Not allowed.' });
    if (req.headers.origin && req.headers.origin !== `https://${host}`) return reply(403, { error: 'Not allowed.' });
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') { res.writeHead(200, { 'content-type': 'application/manifest+json' }); return res.end(MANIFEST); }
    const f = req.method === 'GET' && Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
    if (f) {
      const data = await fs.promises.readFile(path.join(__dirname, 'phone', f[0]));
      res.writeHead(200, { 'content-type': f[1], 'cache-control': f[1].startsWith('font') ? 'max-age=604800' : 'no-cache', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
      return res.end(data);
    }
    const post = req.method === 'POST' && req.headers['x-agent-room'] === '1';
    if (post && url.pathname === '/pair') {
      const b = await body(req, 2000), given = String(b.code || '').replace(/\D/g, '');
      if (!code || code.until < Date.now()) return reply(400, { error: 'Show a new code on your PC first, in Settings.' });
      if (given !== code.digits) { if (++code.wrong >= MAX_WRONG) { code = null; tell(); return reply(400, { error: 'Too many wrong tries. Show a new code on your PC.' }); } return reply(400, { error: "That code doesn't match." }); }
      code = null;
      const token = crypto.randomBytes(32).toString('hex');
      kept.devices.push({ id: crypto.randomUUID(), name: String(b.name || 'Phone').replace(/[^\w .'-]/g, '').slice(0, 40) || 'Phone', hash: sha(token), added: Date.now(), seen: Date.now() });
      if (kept.devices.length > MAX_DEVICES) kept.devices.shift();
      save(); tell();
      return reply(200, {}, { 'set-cookie': `__Host-room=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=34560000` });
    }
    const device = who(req);
    if (!device) return reply(401, { error: 'This phone is not connected to your PC.' });
    if (Date.now() - device.seen > 60e3) { device.seen = Date.now(); save(); }
    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      const beat = setInterval(() => res.write(':\n\n'), 20000);
      streams.set(res, { device: device.id, looking: true });
      req.on('close', () => { clearInterval(beat); streams.delete(res); tell(); });
      res.write(`data: ${JSON.stringify({ type: 'all', page: res.pageId = crypto.randomUUID(), look: look(), key: kept.keys.open, alerts: !!device.push, rooms: rooms().map(trim) })}\n\n`);
      return tell();
    }
    if (!post) return reply(404, { error: 'Not found.' });
    if (url.pathname === '/looking') { const b = await body(req, 500); for (const [r, s] of streams) if (r.pageId === b.page) s.looking = b.yes === true; return reply(200, {}); }
    if (url.pathname === '/alerts') {
      const b = await body(req, 5000), to = b.to ? alerts.clean(b.to) : null;
      if (b.to && !to) return reply(400, { error: "This phone's alerts can't be used here." });
      if (to) device.push = to; else delete device.push;
      save(); tell();
      if (to) { const r = await alerts.send(kept.keys, to, { title: 'Alerts are on', body: "You'll hear from Claude and ChatGPT here when they need you." }).catch(() => 'failed'); if (r !== 'sent') return reply(400, { error: "The test alert couldn't be sent. Check your PC's internet and try again." }); }
      return reply(200, {});
    }
    const name = url.pathname.replace(/^\/api\//, '');
    if (!MAY.includes(name)) return reply(404, { error: 'Not found.' });
    const b = await body(req, 1e6);
    if (name === 'send') { delete b.photos; delete b.attached; delete b.voice; }
    try { return reply(200, await api[name](b)); } catch (e) { return reply(400, { error: e.message }); }
  }

  // ---------- news and alerts ----------
  const before = new Map(), waiting = new Map(), later = new Map();
  const sight = (r) => ({ running: !!r.running, steps: new Set(r.messages.filter((m) => m.step?.state === 'asking').map((m) => m.step.id)), card: r.messages.findLast((m) => m.choice && !m.choice.closed)?.id });
  for (const r of rooms()) before.set(r.id, sight(r));
  function news(r) {
    if (!kept.on) return before.set(r.id, sight(r));
    // A busy room changes many times a second. Phones get the newest version a few times a second at most.
    if (streams.size && !waiting.has(r.id)) waiting.set(r.id, setTimeout(() => { waiting.delete(r.id); const now = rooms().find((x) => x.id === r.id); if (now) { const d = `data: ${JSON.stringify({ type: 'room', room: trim(now) })}\n\n`; for (const s of streams.keys()) s.write(d); } }, 250));
    const was = before.get(r.id) || { running: false, steps: new Set() }, now = sight(r); before.set(r.id, now);
    const step = r.messages.findLast((m) => m.step?.state === 'asking' && !was.steps.has(m.step.id)), last = r.messages.at(-1);
    let n = null;
    if (step) n = { rank: 3, title: `${NAMES[step.step.by]} needs your OK`, body: step.step.why };
    else if (now.card && now.card !== was.card) { const m = r.messages.find((x) => x.id === now.card); n = { rank: 2, title: `${NAMES[m.from]} has a question`, body: m.choice.question }; }
    else if (was.running && !now.running && !/^You stopped them/.test(last?.text)) n = { rank: 1, title: last?.canContinue || last?.accounts ? 'They stopped and need you' : 'They finished', body: last?.from === 'app' ? r.messages.findLast((m) => NAMES[m.from])?.text || last.text : last?.text || '' };
    if (!n) return;
    const old = later.get(r.id); if (old && old.n.rank > n.rank) return;
    clearTimeout(old?.timer);
    later.set(r.id, { n, timer: setTimeout(() => { later.delete(r.id); alert({ title: n.title, body: `${label(r)}: ${String(n.body).replace(/\s+/g, ' ')}`.slice(0, 180), room: r.id }); }, 400) });
  }
  function alert(words) {
    for (const d of kept.devices) {
      if (!d.push || [...streams.values()].some((s) => s.device === d.id && s.looking)) continue; // you're already looking at it
      alerts.send(kept.keys, d.push, words).then((r) => { if (r === 'gone') { delete d.push; save(); tell(); } }, () => {});
    }
  }

  if (kept.on) { if (!kept.keys) kept.keys = alerts.newKeys(); connect(); }
  return {
    status, news, turn,
    awake(on) { kept.awake = on; save(); tell(); return status(); },
    code() { if (stage === 'ready') { code = { digits: String(crypto.randomInt(0, 1e8)).padStart(8, '0'), until: Date.now() + CODE_MS, wrong: 0 }; setTimeout(tell, CODE_MS + 500).unref?.(); tell(); } return status(); },
    remove(id) { kept.devices = kept.devices.filter((d) => d.id !== id); save(); for (const [r, s] of streams) if (s.device === id) r.end(); tell(); return status(); },
    stop() { clearTimeout(timer); round++; child?.kill(); close(); },
  };
};
