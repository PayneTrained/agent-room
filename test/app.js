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
  // Notes everything sent to be spoken, as [voice, words].
  await pg.evaluate(() => { window.said = []; const post = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, t) { if (m.voice) said.push([m.voice, m.text]); return post.call(this, m, t); }; });
  await pg.fill('#folder', 'Voice test'); await pg.keyboard.press('Enter'); await pg.waitForSelector('#app:not([hidden])');
  await pg.evaluate("liveCall.click()"); // this file checks regular voice chat, room.js checks live calls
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
  await until("!skip.hidden && voiceText.textContent.startsWith('Claude is talking')", null, { timeout: 20000 }); await pg.screenshot({ path: path.join(shots, 'chat.png') });
  await until("said.some((x) => x[0] === 'am_michael')", null, { timeout: 30000 });
  let said = await pg.evaluate('said'); console.log(JSON.stringify(said));
  ok('natural voice for each', said.some((x) => x[0] === 'af_heart')); ok('code not read', !said.some((x) => /let snake|```/.test(x[1])));
  ok('says what it is about to do', said.some((x) => /^On it/.test(x[1])));
  ok('agents know you are talking', /TALKING with you out loud[\s\S]*Talk like you're on a call/.test(fs.readFileSync(F + '/log', 'utf8')));
  await pg.click('#voiceChat'); ok('chat ends and goes quiet', await pg.evaluate("voiceChat.textContent==='Voice chat' && voiceBar.hidden"));
  await until("!rooms.get(current).running", null, { timeout: 30000 });
  const quote = 'And so my fellow Americans, ask not what your country can do for you, ask what you can do for your country. ';
  const long = 'This is a long story about a snake that wanted to cross the garden before the sun went down. ';
  await pg.click('#voiceChat'); await until("voiceBar.dataset.state==='listening'");
  await pg.evaluate((t) => window.voice.midway({ room: current, agent: 'claude', text: t }), quote.repeat(7));
  await until("voiceText.textContent.startsWith('Claude is talking')", null, { timeout: 45000 });
  const sent2 = await pg.locator('.you').count();
  await until("voiceText.textContent==='Listening'", null, { timeout: 45000 }); ok('pauses when it hears a voice', await pg.evaluate("skip.hidden"));
  await until("voiceText.textContent.startsWith('Claude is talking')", null, { timeout: 30000 }); ok('ignores its own words coming back', await pg.locator('.you').count() === sent2);
  await pg.click('#skip'); ok('skip stops it', await pg.evaluate("skip.hidden"));
  await pg.click('#voiceChat'); await pg.waitForTimeout(300); await until("!rooms.get(current).running", null, { timeout: 30000 });
  await pg.click('#voiceChat'); await until("voiceBar.dataset.state==='listening'");
  await pg.evaluate((t) => window.voice.midway({ room: current, agent: 'chatgpt', text: t }), long.repeat(11));
  await until("voiceText.textContent.startsWith('ChatGPT is talking')", null, { timeout: 45000 });
  const sent3 = await pg.locator('.you').count();
  await until(`document.querySelectorAll('.you').length > ${sent3}`, null, { timeout: 50000 }); const now = await pg.evaluate("voiceText.textContent"); ok('you can interrupt', !now.startsWith('ChatGPT is talking'), now);
  await pg.click('#voiceChat'); await pg.waitForTimeout(300); await until("!rooms.get(current).running", null, { timeout: 30000 });
  said = await pg.evaluate('said');
  const n = said.length; await pg.fill('#msg', 'hello'); await pg.keyboard.press('Enter'); await until("rooms.get(current).running"); await until("!rooms.get(current).running", null, { timeout: 30000 });
  ok('quiet when voice is off', (await pg.evaluate('said.length')) === n);
  await pg.click('#settingsBtn'); await pg.click('#readAloud'); await pg.selectOption('#claudeVoice', { index: 1 }); await pg.selectOption('#chatgptVoice', { index: 0 }); await pg.waitForTimeout(600);
  await pg.evaluate("document.getElementById('speed').scrollIntoView({block:'center'})"); await pg.screenshot({ path: path.join(shots, 'settings.png') });
  const saved = JSON.parse(fs.readFileSync(T + '/projects/settings.json')); ok('voice settings saved, look untouched', saved.voice.read && saved.voice.claude === 'af_bella' && saved.voice.chatgpt === 'af_heart' && saved.look.size === 15, JSON.stringify(saved.voice));
  await pg.click('#closeSettings'); const k = await pg.evaluate('said.length');
  await pg.fill('#msg', 'again'); await pg.keyboard.press('Enter'); await until('said.length>'+k, null, {timeout:20000}); ok('read aloud setting works', true);
  ok('no page errors', !errs.filter((e) => !/403|404/.test(e)).length, errs.join(' | '));
  closing = true; child.kill(); process.exit();
})().catch(async (e) => { closing = true; console.error('FAIL', e.message.slice(0, 300), global.errs); if (!global.pg) { child.kill(); process.exit(1); } console.error(await pg.evaluate('openError.textContent+"|"+voiceText.textContent+"|"+sendError.textContent').catch(String)); await pg.screenshot({path: path.join(shots, 'fail.png')}); child.kill(); process.exit(1); });
