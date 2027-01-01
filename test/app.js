// Runs the whole app with a recorded voice as the microphone and stand-in agents.
const { spawn } = require('node:child_process');
const attach = require('./attach.js');
let closing = false;
// Speech to text can mishear a word, so this counts how many of the spoken words came through in order.
const SPOKEN = 'and so my fellow americans ask not what your country can do for you ask what you can do for your country'.split(' ');
function wordsRight(text) {
  const got = text.toLowerCase().replace(/[^a-z ]/g, '').split(/ +/);
  let row = new Array(got.length + 1).fill(0);
  for (const w of SPOKEN) { const next = [0]; got.forEach((g, i) => next.push(g === w ? row[i] + 1 : Math.max(row[i + 1], next[i]))); row = next; }
  return row.at(-1) / Math.max(SPOKEN.length, got.length);
}
const fs = require('fs'), os = require('os'), path = require('path');
const installed = process.argv[2]; // path of an installed copy, or nothing to run from source
const shots = path.join(__dirname, '..', 'shots'); fs.mkdirSync(shots, { recursive: true });
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, x); if (!c) process.exitCode = 1; };
const until = async (x, _a, o = {}) => { const end = Date.now() + (o.timeout || 15000); while (!(await pg.evaluate(x))) { if (Date.now() > end) throw new Error('timed out: ' + x); await new Promise((r) => setTimeout(r, 50)); } };
(async () => {
  const T = fs.mkdtempSync(os.tmpdir() + '/ar-'), F = T + '/f'; fs.mkdirSync(F); fs.mkdirSync(T + '/docs');
  const fake = path.join(__dirname, 'fake.js');
  // Starts it the way Windows does, then attaches to its window.
  const child = spawn(installed || require('electron'), [...(installed ? [] : ['--no-sandbox', path.join(__dirname, '..', 'app')]), '--remote-debugging-port=9333', '--enable-logging=stderr',
    '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + path.join(__dirname, 'mic.wav'), '--autoplay-policy=no-user-gesture-required'],
    { env: { ...process.env, ROOM_HOME: T, FAKE: F, CLAUDE_SCRIPT: fake, CODEX_SCRIPT: fake, ROOM_NODE: process.execPath, ROOM_NO_ASK: '1' }, stdio: ['ignore', 'ignore', fs.openSync(path.join(shots, 'app.log'), 'w')] });
  child.on('exit', (code) => { if (!closing) console.log('FAIL app closed by itself, code', code); });
  global.child = child;
  const pg = await attach(9333); const errs = []; pg.setDefaultTimeout(15000); global.pg = pg; global.errs = errs;
  pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await until("document.querySelectorAll('.agent').length===2 && !openForm.querySelector('button.solid').disabled"); await pg.waitForTimeout(800);
  console.log('real voices:', JSON.stringify(await pg.evaluate("new Promise((r) => setTimeout(() => r(speechSynthesis.getVoices().map((v) => v.name)), 1000))")));
  // Test machines have no speakers, so a stand-in does the talking.
  await pg.evaluate(() => {
    window.said = []; const s = speechSynthesis; let cur;
    s.getVoices = () => ['Microsoft David - English (United States)', 'Microsoft Zira - English (United States)'].map((name) => ({ name, lang: 'en-US', localService: true }));
    s.cancel = () => { clearTimeout(cur); };
    Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', { get() { return this._v; }, set(v) { this._v = v; }, configurable: true });
    s.speak = (u) => { said.push([u.voice?.name.split(' ')[1], u.text]); cur = setTimeout(() => u.onend({ type: 'end' }), 400); };
    s.dispatchEvent(new Event('voiceschanged'));
  });
  await pg.fill('#folder', 'Voice test'); await pg.keyboard.press('Enter'); await pg.waitForSelector('#app:not([hidden])');
  ok('isolated for speed', await pg.evaluate('crossOriginIsolated'));
  ok('camera refused', await pg.evaluate("navigator.mediaDevices.getUserMedia({video:true}).then(()=>false,e=>e.name==='NotAllowedError')"));
  let t0 = Date.now();
  await pg.click('#talk'); await until("voiceBar.dataset.state==='listening'", null, { timeout: 60000 }); console.log('voice ready after', Date.now() - t0, 'ms');
  await until("voiceText.textContent==='Listening'", null, { timeout: 40000 }); await pg.screenshot({ path: path.join(shots, 'talk.png') });
  await until("voiceText.textContent.startsWith('Writing')", null, { timeout: 60000 }); t0 = Date.now();
  await until("msg.value", null, { timeout: 60000 });
  const typed = await pg.inputValue('#msg'); ok('talk fills the box, most words right', wordsRight(typed) >= 0.85, JSON.stringify(typed) + ' ' + (Date.now() - t0) + 'ms');
  ok('mic released', await pg.evaluate("talk.textContent==='Talk' && voiceBar.hidden")); ok('not sent by itself', await pg.locator('.you').count() === 0);
  await pg.fill('#msg', '');
  await pg.click('#voiceChat'); await pg.waitForSelector('.you', { timeout: 90000 });
  const sent = await pg.textContent('.you'); ok('voice chat sends, most words right', wordsRight(sent) >= 0.85, JSON.stringify(sent));
  await until("!skip.hidden", null, { timeout: 20000 }); await pg.screenshot({ path: path.join(shots, 'chat.png') });
  await pg.waitForSelector('text=Both agree this is finished', { timeout: 60000 }); await until("skip.hidden", null, { timeout: 30000 });
  const said = await pg.evaluate('said'); console.log(JSON.stringify(said));
  ok('two different voices', said.some((s) => s[0] === 'David') && said.some((s) => s[0] === 'Zira')); ok('code not read', !said.some((s) => /let snake|```/.test(s[1])));
  await pg.click('#voiceChat'); ok('chat ends', await pg.evaluate("voiceChat.textContent==='Voice chat' && voiceBar.hidden"));
  const n = said.length; await pg.fill('#msg', 'hello'); await pg.keyboard.press('Enter'); await until("rooms.get(current).running"); await until("!rooms.get(current).running", null, { timeout: 30000 });
  ok('quiet when voice is off', (await pg.evaluate('said.length')) === n);
  await pg.click('#settingsBtn'); await pg.click('#readAloud'); await pg.selectOption('#claudeVoice', { index: 1 }); await pg.selectOption('#chatgptVoice', { index: 0 }); await pg.waitForTimeout(600);
  await pg.evaluate("document.getElementById('speed').scrollIntoView({block:'center'})"); await pg.screenshot({ path: path.join(shots, 'settings.png') });
  const saved = JSON.parse(fs.readFileSync(T + '/projects/settings.json')); ok('voice settings saved, look untouched', saved.voice.read && /Zira/.test(saved.voice.claude) && /David/.test(saved.voice.chatgpt) && saved.look.size === 15, JSON.stringify(saved.voice));
  await pg.click('#closeSettings'); const k = await pg.evaluate('said.length');
  await pg.fill('#msg', 'again'); await pg.keyboard.press('Enter'); await until('said.length>'+k, null, {timeout:20000}); ok('read aloud setting works', true);
  ok('no page errors', !errs.filter((e) => !/403|404/.test(e)).length, errs.join(' | '));
  closing = true; child.kill(); process.exit();
})().catch(async (e) => { closing = true; console.error('FAIL', e.message.slice(0, 300), global.errs); if (!global.pg) { child.kill(); process.exit(1); } console.error(await pg.evaluate('openError.textContent+"|"+voiceText.textContent+"|"+sendError.textContent').catch(String)); await pg.screenshot({path: path.join(shots, 'fail.png')}); child.kill(); process.exit(1); });
