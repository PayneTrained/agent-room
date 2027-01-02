'use strict';
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btn = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT' };
const STATE = { todo: 'To do', doing: 'Working', review: 'Checking', done: 'Done' }, ORDER = ['doing', 'review', 'todo', 'done'];
const STEP = { asking: 'Waiting for your OK', running: 'Running', open: 'Still running', done: 'Finished', failed: 'Ended with an error', denied: "You said no, so it didn't run", stopped: 'Stopped' };
const rooms = new Map();
let current = null, info = {}, source = null, page = null, retry = null;
try { current = location.hash.slice(1) || localStorage.room || null; } catch { /* private mode */ }

async function post(path, data = {}) {
  let r; try { r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agent-room': '1' }, body: JSON.stringify(data) }); } catch { throw new Error("Can't reach your PC right now."); }
  if (r.status === 401) { gate(); throw new Error('This phone is not connected to your PC.'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Your PC didn't answer. Is Agent Room open?");
  return j;
}
const call = (name, data) => post('/api/' + name, data);
function oops(e) { $('oops').textContent = e ? e.message : ''; $('oops').hidden = !e; }

// ---------- connecting this phone ----------
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let skip = false;
function gate() {
  source?.close(); source = null; clearTimeout(retry); $('room').style.display = 'none'; for (const d of document.querySelectorAll('dialog[open]')) d.close();
  const g = $('gate'); g.hidden = false; g.replaceChildren(el('h1', '', 'Agent Room'));
  if (!installed() && !skip && /iPhone|iPad|Macintosh/.test(navigator.userAgent)) {
    const ol = el('ol'); for (const t of ['Tap the Share button in Safari.', 'Choose Add to Home Screen, then Add.', 'Open Agent Room from your Home Screen.']) ol.append(el('li', '', t));
    g.append(el('p', '', 'First, add it to your iPhone like an app. Alerts only work that way.'), ol, btn('outline', 'Use it in the browser instead', () => { skip = true; gate(); })); return;
  }
  const i = el('input'), said = el('p', 'error'), go = btn('solid', 'Connect', connect);
  i.inputMode = 'numeric'; i.autocomplete = 'one-time-code'; i.maxLength = 9; i.setAttribute('aria-label', 'Code from your PC'); said.setAttribute('role', 'alert');
  i.oninput = () => { if (i.value.replace(/\D/g, '').length === 8) connect(); };
  async function connect() {
    if (go.disabled) return; go.disabled = true; said.textContent = '';
    try { await post('/pair', { code: i.value, name: /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : 'Phone' }); g.hidden = true; start(); }
    catch (e) { said.textContent = e.message; i.select(); } go.disabled = false;
  }
  g.append(el('p', '', 'On your PC, open Settings in Agent Room, click Show a code under iPhone, and type it here.'), i, said, go); i.focus();
}
async function start() {
  clearTimeout(retry); source?.close();
  const s = source = new EventSource('/events');
  s.onmessage = (e) => {
    const d = JSON.parse(e.data);
    if (d.type === 'all') {
      page = d.page; info = d; rooms.clear(); for (const r of d.rooms) rooms.set(r.id, r);
      const root = document.documentElement, k = d.look; root.dataset.theme = k.theme; root.style.setProperty('--claude-bg', k.claude); root.style.setProperty('--gpt-bg', k.chatgpt); root.style.setProperty('--fs', Math.max(15, k.size + 1) + 'px'); root.style.setProperty('--reply', k.reply === 'plain' ? 'inherit' : 'source-serif,Georgia,serif');
      document.querySelector('meta[name=theme-color]').content = k.theme === 'dark' ? '#262522' : '#faf9f5';
      $('gate').hidden = true; $('room').hidden = false; $('room').style.display = 'contents'; $('away').hidden = true; looking();
    } else if (d.type === 'room') rooms.set(d.room.id, d.room);
    draw();
  };
  s.onerror = async () => {
    s.close(); if (source !== s) return;
    const r = await fetch('/events', { method: 'POST', headers: { 'x-agent-room': '1' } }).catch(() => null); // only to learn whether it's the connection or this phone
    if (source !== s) return; if (r?.status === 401) return gate();
    if ($('room').hidden) { const g = $('gate'); g.hidden = false; g.replaceChildren(el('h1', '', 'Agent Room'), el('p', '', "Can't reach your PC. Check that it's on, Agent Room is open, and Tailscale is on here and there."), btn('solid', 'Try again', start)); }
    else { $('away').textContent = "Can't reach your PC. Trying again."; $('away').hidden = false; }
    retry = setTimeout(start, 4000);
  };
}
const looking = () => page && fetch('/looking', { method: 'POST', keepalive: true, headers: { 'x-agent-room': '1' }, body: JSON.stringify({ page, yes: document.visibilityState === 'visible' }) }).catch(() => {});
document.addEventListener('visibilitychange', () => { looking(); if (document.visibilityState === 'visible' && source) start(); });
// Keeps the message box above the iPhone keyboard.
const fit = () => { const v = visualViewport; document.body.style.setProperty('--tall', v.height + 'px'); document.body.style.top = v.offsetTop + 'px'; };
visualViewport?.addEventListener('resize', fit); visualViewport?.addEventListener('scroll', fit);

// ---------- the chat ----------
function inline(parent, text) { for (const part of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/)) { if (/^`.+`$/.test(part)) parent.append(el('code', '', part.slice(1, -1))); else if (/^\*\*.+\*\*$/.test(part)) parent.append(el('b', '', part.slice(2, -2))); else if (part) parent.append(part); } }
function rich(box, text) { text.split(/```[^\n]*\n([\s\S]*?)```/).forEach((seg, i) => { if (i % 2) return box.append(el('pre', '', seg.replace(/\n$/, ''))); for (const t of seg.split(/\n{2,}/)) if (t.trim()) { const p = el('p'); inline(p, t.trim()); box.append(p); } }); }
function who(a, text = NAMES[a]) { const w = el('div', 'who'), i = el('i', '', a === 'claude' ? 'C' : 'G'); i.setAttribute('aria-hidden', 'true'); w.append(i, text); return w; }
const shots = new Map();
function paint(s, p) { if (p.kind === 'picture') { const i = el('img', p.page ? 'page' : ''); i.alt = ''; i.src = p.src; s.replaceChildren(i); } else if (p.kind === 'text') s.replaceChildren(el('pre', '', p.text)); else s.textContent = { gone: 'No longer there', zip: p.count ? `Zip with ${p.count} files` : 'Zip', program: 'Program' }[p.kind] || 'No preview'; }
function shot(room, file, when) {
  const s = el('div', 'shot'), id = [room, file, when].join('|');
  if (!shots.has(id)) { shots.set(id, call('preview', { id: room, file }).catch(() => { shots.delete(id); return { kind: 'none' }; })); if (shots.size > 40) shots.delete(shots.keys().next().value); }
  shots.get(id).then((p) => paint(s, p)); return s;
}
function fileButton(room, file, when) { const b = btn('file', '', () => openFile(room, file)); b.append(shot(room, file, when), el('span', '', file)); return b; }
async function openFile(room, file) {
  try {
    const p = await call('preview', { id: room, file }), out = [];
    if (p.kind === 'gone') throw new Error("That file isn't there any more.");
    if (p.kind === 'picture') { const i = el('img'); i.src = p.src; i.alt = file; out.push(i); if (p.page) out.push(el('p', 'note', 'This is a picture of the page. Open it on your PC to use it.')); }
    else if (p.kind === 'zip') out.push(el('pre', '', p.names.join('\n') || 'Nothing to show'));
    else if (p.kind === 'program') out.push(el('p', 'note', 'Run this program on your PC.'));
    else out.push(el('pre', '', (await call('read', { id: room, file })).text ?? 'Open this one on your PC.'));
    sheet('view', file, out);
  } catch (e) { oops(e); for (const d of document.querySelectorAll('dialog[open]')) d.close(); }
}
function message(room, m) {
  if (m.from === 'you') { const y = el('div', 'you', m.text); for (const f of m.photos || []) y.append(fileButton(room.id, f, m.at)); if (m.attached?.length) y.append(el('div', 'soft small', m.attached.map((f) => f.replace('attachments/', '')).join(', '))); return y; }
  if (m.step) {
    const s = m.step, d = el('div', s.by), box = el('div', 'ran'); d.dataset.step = s.state; box.append(el('b', '', s.why), el('div', 'soft small', STEP[s.state]));
    if (s.state !== 'asking') { const x = el('details'); x.append(el('summary', 'soft small', 'See the command'), el('pre', '', s.command + (s.output ? '\n\n' + s.output : ''))); box.append(x); }
    if (['running', 'open'].includes(s.state)) box.append(btn('outline', 'Stop it', () => call('endStep', { step: s.id }).catch(oops)));
    d.append(who(s.by), box); return d;
  }
  if (m.from === 'app') return el('div', 'note small', m.text);
  const d = el('div', m.from), say = el('div', 'say'); rich(say, m.text); d.append(who(m.from), say);
  const pictured = new Set(m.choice?.options.map((o) => o.file)), files = (m.files || []).filter((f) => !pictured.has(f));
  if (files.length) { const box = el('div', 'made'); box.append(...files.slice(0, 6).map((f) => fileButton(room.id, f, m.at))); d.append(box); if (files.length > 6) d.append(el('div', 'soft small', `and ${files.length - 6} more in Files`)); }
  if (m.choice) d.append(el('div', 'soft small', m.choice.closed ? (m.choice.picked === undefined ? m.choice.question : `You picked ${m.choice.options[m.choice.picked].label}.`) : 'Pick an answer below.'));
  return d;
}
let shown = null, nodes = new Map();
function draw() {
  let room = rooms.get(current);
  if (!room) { room = [...rooms.values()].sort((a, b) => (b.messages.at(-1)?.at || 0) - (a.messages.at(-1)?.at || 0))[0]; current = room?.id || null; }
  const log = $('log'); $('title').textContent = room?.name || 'Agent Room';
  $('send').hidden = $('tasksBtn').hidden = !room;
  if (!room) { log.replaceChildren(el('p', 'note', 'Make your first project on your PC, and it shows up here.')); $('need').hidden = true; return; }
  const atEnd = shown !== room.id || log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  if (shown !== room.id) { nodes = new Map(); shown = room.id; try { localStorage.room = room.id; } catch { /* private mode */ } }
  const next = new Map(), list = [];
  if (room.more) list.push(el('p', 'note small', 'Older messages are on your PC.'));
  for (const m of room.messages) { const j = JSON.stringify(m), old = nodes.get(m.id), n = old?.j === j ? old.n : message(room, m); next.set(m.id, { j, n }); list.push(n); }
  nodes = next;
  if (!room.messages.length) list.push(el('p', 'note', 'Say what you want to make.'));
  if (room.running) { const b = el('div', 'busy ' + room.running.agent); b.append(who(room.running.agent, `${NAMES[room.running.agent]} ${room.running.doing}`)); list.push(b); }
  if (list.length !== log.children.length || list.some((n, i) => log.children[i] !== n)) log.replaceChildren(...list);
  need(room);
  const others = [...rooms.values()].filter((r) => r !== room && waits(r));
  $('news').hidden = !others.length; if (others.length) { $('news').textContent = others.length === 1 ? `They need you in ${others[0].name}` : `They need you in ${others.length} other projects`; $('news').onclick = () => others.length === 1 ? go(others[0].id) : showMenu(); }
  if (atEnd) log.scrollTop = log.scrollHeight;
  if ($('menu').open) showMenu(); if ($('tasks').open) showTasks();
}
const asking = (r) => r.messages.filter((m) => m.step?.state === 'asking');
const card = (r) => r.messages.findLast((m) => m.choice && !m.choice.closed);
const waits = (r) => asking(r).length > 0 || !!card(r);
// What needs an answer stays above the message box until it has one.
let needing = '';
function need(room) {
  const box = $('need'), steps = asking(room), m = steps[0] || card(room), last = room.messages.at(-1), on = !m && !room.running && last?.canContinue ? last : null;
  const key = m || on ? `${(m || on).id}|${steps.length}` : ''; if (key === needing) return; needing = key;
  box.hidden = !key; if (!key) return;
  const act = (cls, text, fn) => btn(cls, text, () => { const all = [...box.querySelectorAll('button')]; for (const b of all) b.disabled = true; fn().then(() => oops(), (e) => { for (const b of all) b.disabled = false; oops(e); }); });
  const mid = el('div', 'mid'), out = [];
  if (steps.length) {
    const s = m.step, two = el('div', 'two'); mid.append(el('div', '', s.why), el('pre', '', s.command)); mid.tabIndex = 0;
    two.append(act('solid', 'Allow', () => call('allow', { step: s.id, yes: true })), act('outline', "Don't allow", () => call('allow', { step: s.id, yes: false })));
    out.push(el('h2', '', 'Run this on your computer?'), mid, two); if (steps.length > 1) out.push(el('div', 'soft small', `${steps.length - 1} more after this`));
  } else if (m) {
    if (m.choice.context) mid.append(el('div', 'soft', m.choice.context));
    m.choice.options.forEach((o, i) => { const b = act('pick', '', () => call('choose', { id: room.id, message: m.id, option: i })), n = el('b', '', o.label); if (i === m.choice.recommended) n.append(el('em', '', 'Recommended')); if (o.file) b.append(shot(room.id, o.file, m.at)); b.append(n); if (o.detail) b.append(el('span', 'soft small', o.detail)); mid.append(b); if (o.file) mid.append(btn('soft small', `See ${o.label} larger`, () => openFile(room.id, o.file))); });
    out.push(el('h2', '', m.choice.question), mid);
  } else out.push(act('outline', 'Continue', () => call('resume', { id: room.id })));
  box.replaceChildren(...out);
  // A card that just appeared under your thumb can't be tapped by accident.
  const fresh = [...box.querySelectorAll('button')]; for (const b of fresh) b.disabled = true; setTimeout(() => { for (const b of fresh) b.disabled = false; }, 700);
}
function go(id) { current = id; oops(); for (const d of document.querySelectorAll('dialog[open]')) d.close(); draw(); }

// ---------- menu and tasks ----------
function sheet(id, title, parts) { const d = $(id), top = el('div', 'top'); top.append(el('h2', '', title), btn('outline', 'Done', () => d.close())); d.replaceChildren(top, ...parts); if (!d.open) d.showModal(); }
let alertSaid = '';
function showMenu() {
  const room = rooms.get(current), out = [el('h3', '', 'Projects')];
  for (const r of rooms.values()) { const b = btn('line', '', () => go(r.id)); b.append(el('b', '', r.name), el('span', 'soft small', waits(r) ? 'Needs you' : r.running ? 'Working' : r.id === current ? 'Open now' : '')); out.push(b); }
  if (room) { out.push(el('h3', '', 'This project'), btn('line', 'Files they made', () => showFiles(room))); if (room.running) out.push(btn('line', 'Stop both', () => call('stop', { id: room.id }).then(() => $('menu').close(), oops))); }
  out.push(el('h3', '', 'Alerts'));
  if (!('PushManager' in window)) out.push(el('p', 'soft', 'To get alerts, add Agent Room to your Home Screen and open it from there.'));
  else out.push(btn('line', info.alerts ? 'Turn alerts off' : 'Turn alerts on', setAlerts), el('p', 'soft small', alertSaid || (info.alerts ? 'This phone hears when they need you or finish.' : 'Hear when they need you or finish, even with the app closed.')));
  sheet('menu', 'Agent Room', out);
}
async function setAlerts() {
  alertSaid = 'One moment'; 
  try {
    const sw = await navigator.serviceWorker.ready;
    if (info.alerts) { await (await sw.pushManager.getSubscription())?.unsubscribe(); await post('/alerts'); info.alerts = false; alertSaid = ''; }
    else {
      const key = Uint8Array.from(atob(info.key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const old = await sw.pushManager.getSubscription(); if (old) await old.unsubscribe();
      const to = await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); await post('/alerts', { to: to.toJSON() }); info.alerts = true; alertSaid = 'On. A test alert is on its way.';
    }
  } catch (e) { alertSaid = e.name === 'NotAllowedError' ? 'Alerts are blocked. Allow them in iPhone Settings, under Notifications, then Agent Room.' : e.message; }
  showMenu();
}
async function showFiles(room) {
  try { const { files } = await call('files', { id: room.id }); sheet('view', 'Files', files.length ? files.map((f) => { const b = btn('line', '', () => openFile(room.id, f.file)); b.append(el('b', '', f.file), el('span', 'soft small', NAMES[f.by] || '')); return b; }) : [el('p', 'soft', 'Files they make will show up here.')]); } catch (e) { $('menu').close(); oops(e); }
}
function showTasks() {
  const room = rooms.get(current), line = (a, b, c) => { const d = el('div', 'line'), l = el('div'); l.append(el('b', '', a), el('div', 'soft small', b)); d.append(l, el('span', 'soft small', c)); return d; };
  const out = [...room.tasks].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).map((t) => line(t.title, t.owner, STATE[t.status]));
  if (!out.length) out.push(el('p', 'soft', 'Their plan will show up here.'));
  if (room.helpers.length) out.push(el('h3', '', 'Helpers'), ...room.helpers.map((h) => line(h.job, `For ${NAMES[h.by]}`, { working: 'Working', done: 'Done', failed: "Didn't finish", stopped: 'Stopped' }[h.state])));
  sheet('tasks', "Who's doing what", out);
}
$('menuBtn').onclick = showMenu; $('tasksBtn').onclick = showTasks;
const grow = () => { const t = $('msg'); t.style.height = 'auto'; t.style.height = Math.min(130, t.scrollHeight) + 'px'; };
$('msg').oninput = grow;
$('to').onchange = (e) => { $('msg').placeholder = e.target.value === 'both' ? 'Message both' : 'Message ' + NAMES[e.target.value]; };
$('send').onsubmit = async (e) => {
  e.preventDefault(); const text = $('msg').value.trim(); if (!text || $('go').disabled) return; $('go').disabled = true;
  try { await call('send', { id: current, text, to: $('to').value }); $('msg').value = ''; grow(); oops(); $('log').scrollTop = $('log').scrollHeight; } catch (err) { oops(err); }
  $('go').disabled = false;
};
navigator.serviceWorker?.register('/sw.js').catch(() => {});
navigator.serviceWorker?.addEventListener('message', (e) => { if (rooms.has(e.data.room)) go(e.data.room); else current = e.data.room; });
start();
