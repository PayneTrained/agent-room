// Files, choice cards and live calls, in the real app window with stand-in agents.
const { spawn } = require('node:child_process');
const attach = require('./attach.js');
const fs = require('fs'), os = require('os'), path = require('path');
const installed = process.argv[2];
const shots = path.join(__dirname, '..', 'shots'); fs.mkdirSync(shots, { recursive: true });
const shoot = (f) => { const a = f.replace('.png', '-real.png'); try { require('child_process').execFileSync('import', ['-window', 'root', path.join(shots, a)], { stdio: 'ignore' }); } catch { /* only where there's a virtual screen */ } };
const ok = (n, c, x = '') => { console.log(c ? 'PASS' : 'FAIL', n, x); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const T = fs.mkdtempSync(os.tmpdir() + '/ar-'), F = T + '/f'; fs.mkdirSync(F);
const fake = path.join(__dirname, 'fake.js');
const child = spawn(installed || require('electron'), [...(installed ? [] : ['--no-sandbox', path.join(__dirname, '..', 'app')]), '--remote-debugging-port=9335', '--enable-logging=stderr', '--autoplay-policy=no-user-gesture-required', ...(process.env.SCALE ? ['--force-device-scale-factor=' + process.env.SCALE] : []), '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + path.join(__dirname, 'mic.wav')],
  { env: { ...process.env, ROOM_HOME: T, FAKE: F, CLAUDE_SCRIPT: fake, CODEX_SCRIPT: fake, ROOM_NODE: process.execPath, ROOM_NO_ASK: '1' }, stdio: ['ignore', 'ignore', fs.openSync(path.join(shots, 'room.log'), 'w')] });
let pg; const errs = [];
const until = async (x, ms = 15000) => { const end = Date.now() + ms; while (!(await pg.evaluate(x))) { if (Date.now() > end) throw new Error('timed out: ' + x); await wait(50); } };
const file = async (f, ms = 15000) => { const end = Date.now() + ms; while (!fs.existsSync(path.join(F, f))) { if (Date.now() > end) throw new Error('no ' + f); await wait(50); } return fs.readFileSync(path.join(F, f), 'utf8'); };
(async () => {
  pg = await attach(9335); pg.setDefaultTimeout(15000);
  pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await until("document.querySelectorAll('.agent').length===2 && !openForm.querySelector('button.solid').disabled");
  const folder = path.join(T, 'Snake game'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'mine.txt'), 'already here'); await wait(1500);
  await pg.fill('#folder', folder); await pg.keyboard.press('Enter'); await pg.waitForSelector('#app:not([hidden])');

  await pg.fill('#msg', 'MOCKUP please, two menus'); await pg.keyboard.press('Enter');
  await until("document.querySelector('.choice')"); await until("!rooms.get(current).running");
  await until("document.querySelectorAll('.picks img.page').length===2 && document.querySelectorAll('.turn .file img.page').length===1", 40000);
  // The pictures must show the page itself, not a blank.
  const colors = await pg.evaluate(async () => Promise.all([...document.querySelectorAll('.picks img')].map(async (i) => { await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [...x.getImageData(5, 5, 1, 1).data].slice(0, 3).join(); })));
  ok('pictures of the mockups', colors[0] === '20,83,45' && colors[1] === '49,46,129', colors.join(' | '));
  ok('code shows its first lines', await pg.evaluate("[...document.querySelectorAll('.turn .file pre')].some((x) => x.textContent.startsWith('const line0'))"));
  ok('stops and waits for the choice', await pg.evaluate("rooms.get(current).messages.length===2"));
  await pg.evaluate("log.scrollTop = log.scrollHeight"); await wait(300); await pg.screenshot({ path: path.join(shots, 'choice.png') });
  await pg.evaluate("document.querySelector('.turn .made').scrollIntoView({block:'center'})"); await pg.screenshot({ path: path.join(shots, 'pictures.png') });

  await pg.click('#filesTab'); await until("document.querySelectorAll('#files .file').length===4 && document.querySelectorAll('#files img').length===3", 30000);
  ok('files tab lists what they made', await pg.evaluate("filesTab.textContent==='Files (4)' && !chatTab.hidden && !document.querySelector('#files').textContent.includes('mine.txt')"));
  await pg.screenshot({ path: path.join(shots, 'files.png') });
  await pg.click('#files .file:has-text("game.js")'); await until("!pane.hidden"); ok('code opens beside the chat', await pg.evaluate("paneBody.textContent.includes('line39') && paneOutside.hidden")); await pg.screenshot({ path: path.join(shots, 'viewer.png') });
  // A page runs for real in the side panel, lined up with its spot and cut off from the app.
  await pg.click('#chatTab'); await pg.click('.turn .file:has-text(".html")'); await until("open?.page"); await wait(1200);
  const beside = async () => (await (await fetch('http://127.0.0.1:9335/json')).json()).filter((t) => t.url.startsWith('file:'));
  const ask = async (code) => { const s = new WebSocket((await beside())[0].webSocketDebuggerUrl); await new Promise((r) => { s.onopen = r; }); const got = new Promise((r) => { s.onmessage = (m) => r(JSON.parse(m.data).result.result.value); }); s.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true } })); const v = await got; s.close(); return v; };
  const spot = await pg.evaluate('(() => { const r = paneBody.getBoundingClientRect(); return [r.width, r.height].map(Math.round).join(); })()');
  ok('a page opens beside the chat', (await beside()).length === 1 && await ask('[innerWidth, innerHeight].join()') === spot, spot);
  ok('the page is cut off from the app', await ask(`fetch('${pg.url()}api/state', { method: 'POST', mode: 'no-cors' }).then(() => 'x', () => 'x').then(() => typeof desktop + typeof require)`) === 'undefinedundefined' && await ask(`new Promise((r) => { const i = document.createElement('script'); i.onload = () => r('in'); i.onerror = () => r('out'); i.src = '${pg.url()}voice/voice.js'; document.body.append(i); })`) === 'out');
  await ask("location.href = 'https://example.com/'; 1"); await wait(500); ok('the page stays in the project', (await beside()).length === 1);
  await pg.evaluate("log.scrollTop = log.scrollHeight"); await wait(300); shoot('beside.png');
  await pg.click('#paneClose'); await wait(400); ok('closing it ends the page', (await beside()).length === 0 && await pg.evaluate('pane.hidden'));
  ok('stays inside the project', await pg.evaluate("call('preview',{id:current,file:'../projects/settings.json'}).then((p)=>p.kind==='gone')"));

  await pg.click('.picks button:nth-child(2)');
  await until("[...document.querySelectorAll('.say')].some((x)=>x.textContent.includes('building that one'))");
  ok('the click reaches them', await pg.evaluate("rooms.get(current).messages.some((m)=>m.from==='you'&&m.text==='I pick \"Side list\".') && document.querySelector('.picks button:nth-child(2)').getAttribute('aria-pressed')==='true' && document.querySelector('.picks button').disabled"));
  await until("!rooms.get(current).running", 30000);

  const say = async (text) => { await pg.fill('#msg', text); await pg.keyboard.press('Enter'); };
  // Helpers, one agent after the other.
  await say('HELPERS please');
  await until("document.querySelectorAll('.helper.claude').length===2 && document.querySelectorAll('.helper.done').length===1");
  ok('helpers show beside the chat', await pg.evaluate("!helpers.hidden && helpersNote.textContent==='1 working, 1 finished' && helperList.textContent.includes('Writing skins.txt')"), await pg.evaluate('helperList.innerText'));
  await until("document.querySelector('.helper.chatgpt.working')"); await pg.screenshot({ path: path.join(shots, 'helpers.png') });
  ok("ChatGPT's helper has its job", await pg.evaluate("document.querySelector('.helper.chatgpt b').textContent==='Test the score list'"));
  await until("!rooms.get(current).running", 30000);
  ok('active first, finished last', await pg.evaluate(() => {
    const r = rooms.get(current), keep = r.tasks; r.tasks = ['done', 'todo', 'review', 'doing', 'done', 'doing'].map((status, i) => ({ id: 't' + i, title: 'Job ' + i, owner: 'Claude', status })); draw();
    const got = [...tasks.querySelectorAll('.task b')].map((x) => x.textContent.slice(4)).join(''); r.tasks = keep; draw(); return got === '352104';
  }));
  await pg.evaluate(() => { const r = rooms.get(current); window.keepTasks = r.tasks; r.tasks = [...Array(14)].map((_, i) => ({ id: 't' + i, title: 'Finished job ' + i, owner: 'Claude', status: 'done' })).concat({ id: 'n', title: 'Test the pause button', owner: 'ChatGPT', status: 'doing' }, { id: 'm', title: 'High score screen', owner: 'Claude', status: 'todo' }); draw(); });
  const seen = () => pg.evaluate("[...tasks.querySelectorAll('.task')].filter((x) => x.checkVisibility()).length");
  ok('finished tasks fold away', await seen() === 2 && (await pg.textContent('#tasks summary')) === 'Done (14)'); await pg.screenshot({ path: path.join(shots, 'done.png') });
  await pg.click('#tasks summary'); await wait(100); await pg.evaluate('draw()'); ok('and stay open once you open them', await seen() === 16); await pg.screenshot({ path: path.join(shots, 'done-open.png') });
  await pg.evaluate('rooms.get(current).tasks = keepTasks; draw()');
  ok('helpers finish', await pg.evaluate("helpersNote.textContent==='All finished' && !log.textContent.includes('Helper:')"));

  // Threads: two chats in one folder, working at the same time.
  const first = await pg.evaluate('current'), count = () => pg.evaluate("document.querySelectorAll('#projects .thread:not(.add)').length");
  ok('threads name themselves', (await pg.textContent('#thread')) === 'Build the snake game', await pg.textContent('#thread'));
  await pg.fill('#msg', 'half typed'); await pg.click('#newThread'); await until("current !== '" + first + "' && rooms.get(current).title === 'New thread'");
  ok('a new thread starts empty', await count() === 2 && await pg.evaluate("!rooms.get(current).messages.length && msg.value === ''"));
  await pg.click('#newThread'); await wait(300); ok('empty ones do not pile up', await count() === 2);
  const second = await pg.evaluate('current'); await pg.click('#projects .thread:has-text("Build the snake game")'); ok('keeps what you were typing', await pg.evaluate("msg.value === 'half typed'"));
  await say('HELPERS again'); await until('rooms.get(current).running'); await pg.click('#projects .thread:has-text("New thread"):not(.add)'); await pg.fill('#msg', 'Make the sound effects'); await pg.keyboard.press('Enter');
  await until("[...rooms.values()].filter((r) => r.running).length === 2"); await pg.screenshot({ path: path.join(shots, 'threads.png') }); ok('two threads work at once', true);
  await until("![...rooms.values()].some((r) => r.running)", 40000);
  const asks = fs.readFileSync(path.join(F, 'log'), 'utf8').trim().split('\n').map(JSON.parse); ok('each hears about the other', asks.some((a) => a.p.includes('Make the sound effects') && a.p.includes('"Build the snake game": working right now')));
  ok('files stay with the thread that made them', await pg.evaluate((id) => !rooms.get(id).messages.some((m) => m.files?.includes('skins.txt')), second));
  await pg.click('#thread'); await pg.fill('#threadName', 'Sounds'); await pg.keyboard.press('Enter'); await until("thread.textContent === 'Sounds' && threadName.hidden"); ok('renames', true); await wait(200); await pg.screenshot({ path: path.join(shots, 'threads-done.png') });
  await pg.click('#filesTab'); await until("document.querySelector('#files').textContent.includes('skins.txt')", 20000); ok('files cover the whole project', true); await pg.click('#chatTab');
  await pg.click('#projects .thread:has-text("Build the snake game")'); await until("current === '" + first + "'"); await pg.fill('#msg', '');

  // Zips and programs they make.
  const run = require('child_process').execFileSync, win = process.platform === 'win32', bits = path.join(F, 'bits'); fs.mkdirSync(path.join(bits, 'art'), { recursive: true });
  for (const f of ['index.html', 'art/snake.png', 'read me.txt']) fs.writeFileSync(path.join(bits, f), 'x'.repeat(900));
  if (win) {
    run('tar.exe', ['-a', '-c', '-f', path.join(F, 'game.zip'), '-C', bits, '.']);
    run('powershell.exe', ['-NoProfile', '-Command', `Add-Type -OutputType ConsoleApplication -OutputAssembly '${path.join(F, 'Snake.exe')}' -TypeDefinition 'class P { static void Main() { System.IO.File.WriteAllText(@"${path.join(F, 'played')}", "yes"); } }'`]);
  } else { run('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1], "zip", sys.argv[2])', path.join(F, 'game'), bits]); fs.writeFileSync(path.join(F, 'Snake.exe'), Buffer.alloc(3e5)); }
  await pg.click('[data-to=claude]'); await say('PACK it'); await until("document.querySelector('.turn .file pre')?.closest('#log') && [...document.querySelectorAll('.turn .file')].filter((x) => /Zip with 3 files|Program, \\d/.test(x.textContent)).length===2", 20000); await until("!rooms.get(current).running");
  ok('a zip shows what is inside', await pg.evaluate("[...document.querySelectorAll('.turn .file pre')].some((x) => x.textContent.includes('read me.txt') && x.textContent.includes('art/snake.png'))"));
  await pg.click('.turn .file:has-text("game.zip")'); await until("!pane.hidden && paneBody.querySelector('button')?.textContent==='Open zip'"); await pg.screenshot({ path: path.join(shots, 'zip.png') });
  await pg.click('.turn .file:has-text("Snake.exe")'); await until("paneBody.querySelector('button')?.textContent==='Run'"); ok('a program does not start by itself', !fs.existsSync(path.join(F, 'played'))); await pg.screenshot({ path: path.join(shots, 'program.png') });
  if (win) { await pg.click('#paneBody button'); await file('played'); ok('Run starts the program on Windows', true); }
  ok('only programs can be run', await pg.evaluate("desktop.runFile(current, 'mine.txt').then((r) => r === 'gone')"));
  await pg.click('#paneClose'); await pg.click('[data-to=both]');

  // Running programs: off at first, then every step asks.
  await pg.click('[data-to=claude]'); await say('PROGRAM one');
  await until("rooms.get(current).messages.some((m) => m.text.includes('no way to run programs')) && !rooms.get(current).running"); ok('programs are off at first', true);
  await pg.click('#settingsBtn'); await pg.click('#programs'); await pg.click('#closeSettings'); await wait(300); await say('PROGRAM two');
  const asking = "document.querySelectorAll('[data-state=asking]').length===1";
  await until(asking); await wait(300); ok('nothing runs before you allow it', !fs.existsSync(path.join(folder, 'ran.txt'))); await pg.screenshot({ path: path.join(shots, 'allow.png') });
  ok('only your click can allow it', await pg.evaluate("call('allow',{step:'nope',yes:true}).then(()=>false,()=>true)"));
  await pg.click('[data-state=asking] .solid'); await until("rooms.get(current).messages.filter((m) => m.step).length===2 && " + asking, 30000);
  ok('runs once allowed', fs.existsSync(path.join(folder, 'ran.txt')) && await pg.evaluate("rooms.get(current).messages.find((m) => m.step).step.output==='h\u00e9llo from the PC'"), await pg.evaluate("JSON.stringify(rooms.get(current).messages.find((m) => m.step).step.output)"));
  await pg.click('[data-state=asking] .outline'); await until("rooms.get(current).messages.filter((m) => m.step).length===3 && " + asking);
  ok('your no is kept', !fs.existsSync(path.join(folder, 'denied.txt')));
  await pg.click('[data-state=asking] .solid'); await until("!rooms.get(current).running && document.querySelector('[data-state=open]')", 30000);
  const told = await pg.evaluate("rooms.get(current).messages.filter((m) => m.from==='claude').at(-1).text"); ok('they hear what happened', /Finished.*said no.*hidden characters.*Still running/s.test(told), told);
  await pg.click('[data-state=open] .outline'); await until("rooms.get(current).messages.findLast((m) => m.step).step.state==='stopped'"); ok('you can stop what they started', true);
  ok('their way in closes after the turn', (await fetch(fs.readFileSync(path.join(F, 'url'), 'utf8'), { method: 'POST', body: '{}' })).status === 403);
  await pg.click('[data-to=both]');

  // Sounds: soft ones for messages, two notes at the end.
  await pg.evaluate(() => { window.notes = []; const s = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { notes.push(this.frequency.value); return s.apply(this, a); }; });
  const round = async () => { await pg.evaluate('notes.length = 0'); await say('hello'); await until('rooms.get(current).running'); await until('!rooms.get(current).running', 30000); await wait(500); return pg.evaluate('notes.join()'); };
  await pg.click('[data-to=both]'); const heardAll = await round(); ok('a sound for each message, and one when they finish', heardAll === '784,659,988', heardAll);
  await pg.click('#settingsBtn'); await pg.selectOption('#sounds', 'need'); const only = await round(); ok('only when they need you', only === '659,988', only);
  await pg.selectOption('#sounds', 'off'); ok('off is quiet', await round() === ''); await pg.selectOption('#sounds', 'all'); await pg.click('#closeSettings');

  // Photos: copied for real, pasted with the keyboard, and dropped.
  await pg.click('[data-to=claude]');
  await pg.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 3000; c.height = 1500; const x = c.getContext('2d'); x.fillStyle = '#0a7'; x.fillRect(0, 0, 3000, 1500); x.fillStyle = '#fff'; x.font = '200px sans-serif'; x.fillText('SCREENSHOT', 200, 800);
    const blob = window.shot = await new Promise((r) => c.toBlob(r)); const t = new DataTransfer(); t.items.add(new File([blob], 'a.png', { type: 'image/png' }));
    document.getElementById('msg').dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true }));
  });
  await until("document.querySelectorAll('#photos img').length===1"); ok('pasting adds the photo', true);
  await pg.evaluate(() => { const t = new DataTransfer(); t.items.add(new File([shot], 'b.png', { type: 'image/png' })); document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: t, bubbles: true, cancelable: true })); });
  await until("document.querySelectorAll('#photos img').length===2"); await pg.click('#photos button'); ok('dropping adds one, clicking removes one', await pg.evaluate("document.querySelectorAll('#photos img').length===1"));
  await pg.evaluate(() => { const t = new DataTransfer(); t.setData('text/plain', 'words'); t.items.add(new File([shot], 'c.png', { type: 'image/png' })); document.getElementById('msg').dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true })); });
  await wait(300); ok('copied words stay words', await pg.evaluate("document.querySelectorAll('#photos img').length===1"));
  if (process.platform === 'win32') { // the same thing with the real Windows clipboard and keys
    require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = New-Object Drawing.Bitmap 400, 200; [Drawing.Graphics]::FromImage($b).Clear([Drawing.Color]::Red); [Windows.Forms.Clipboard]::SetDataObject($b, $true)']);
    await pg.click('#msg'); await pg.keyboard.press('Control+V'); await wait(1500);
    ok('Ctrl+V pastes a real Windows screenshot', await pg.evaluate("document.querySelectorAll('#photos img').length===2")); if (await pg.evaluate("document.querySelectorAll('#photos img').length===2")) await pg.click('#photos button:nth-child(2)');
  }
  await pg.setInputFiles('#photoFile', [{ name: 'notes: plan?.txt', mimeType: 'text/plain', buffer: Buffer.from('eat apples') }, { name: 'run.bat', mimeType: '', buffer: Buffer.from('echo hi') }]);
  await until("document.querySelectorAll('#photos .chip').length===2"); await pg.click('#photos .chip:has-text("run.bat")'); await until("document.querySelectorAll('#photos .chip').length===1");
  await pg.fill('#msg', 'What is on this?'); await pg.screenshot({ path: path.join(shots, 'photo-add.png') }); await pg.keyboard.press('Enter');
  await until("document.querySelector('.sent img') && photos.length===0 && !rooms.get(current).running", 20000); await pg.evaluate("document.querySelector('.sent').scrollIntoView({block:'center'})"); await pg.screenshot({ path: path.join(shots, 'photo.png') });
  const sentTo = fs.readFileSync(path.join(F, 'log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1), input = JSON.parse(sentTo.p).message.content;
  ok('the picture itself goes to Claude', input[0].type === 'image' && input[0].source.media_type === 'image/png' && Buffer.from(input[0].source.data, 'base64').readUInt32BE(16) === 2000 && input[1].text.includes('What is on this?'));
  ok('attached files land in the project', input[1].text.includes('file from the human: attachments/notes_ plan_.txt') && fs.readFileSync(path.join(folder, 'attachments', 'notes_ plan_.txt'), 'utf8') === 'eat apples' && !fs.existsSync(path.join(folder, 'attachments', 'run.bat')));
  ok('attachments stay inside the project', await pg.evaluate("call('send',{id:current,text:'',attached:['attachments/../mine.txt','../x']}).then(()=>false,()=>true)"));
  await pg.click('[data-to=chatgpt]'); await say('hi'); await until("rooms.get(current).running"); await until("!rooms.get(current).running", 20000);
  const g = fs.readFileSync(path.join(F, 'log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1); ok('ChatGPT gets it too, when it next looks', g.me === 'chatgpt' && g.a.some((x) => /^--image=.*photos.*\.png$/.test(x) && fs.existsSync(x.slice(8))));
  ok('your photos are not listed as theirs', await pg.evaluate("call('files',{id:current}).then((r)=>!r.files.some((f)=>/^(photos|attachments)/.test(f.file)))"));
  await pg.click('[data-to=both]');

  // Live call. The newest kind is refused, so this also checks the step down to the older kind.
  await pg.click('#voiceChat'); const offer = await file('offer');
  const answer = await pg.evaluate(async (offer) => {
    const far = window.far = new RTCPeerConnection(); far.ontrack = (e) => { const a = window.farSound = new Audio(); a.srcObject = new MediaStream([e.track]); a.muted = true; a.play(); const c = new AudioContext(), n = window.farLevel = c.createAnalyser(); c.resume(); c.createMediaStreamSource(a.srcObject).connect(n); };
    const ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination(); o.connect(d); o.start();
    await far.setRemoteDescription({ type: 'offer', sdp: offer }); far.addTrack(d.stream.getTracks()[0], d.stream);
    await far.setLocalDescription(await far.createAnswer());
    await new Promise((r) => { if (far.iceGatheringState === 'complete') r(); far.onicegatheringstatechange = () => far.iceGatheringState === 'complete' && r(); setTimeout(r, 3000); });
    return far.localDescription.sdp;
  }, offer);
  fs.writeFileSync(path.join(F, 'answer.tmp'), answer); fs.renameSync(path.join(F, 'answer.tmp'), path.join(F, 'answer'));
  await until("voiceText.textContent.startsWith('On a call')", 20000); await pg.screenshot({ path: path.join(shots, 'call.png') });
  let heard = 0;
  for (const end = Date.now() + 20000; Date.now() < end && heard < 0.01;) { await wait(300); heard = Math.max(heard, await pg.evaluate("(() => { const d = new Float32Array(farLevel.fftSize); farLevel.getFloatTimeDomainData(d); return Math.max(...d.map(Math.abs)); })()")); }
  ok('your real voice is sent', heard >= 0.01, heard);
  await until("rooms.get(current).messages.some((m)=>m.request) && !rooms.get(current).running", 30000);
  await wait(500);
  const log = fs.readFileSync(path.join(F, 'call'), 'utf8').trim().split('\n').map(JSON.parse), asked = fs.readFileSync(path.join(F, 'log'), 'utf8').trim().split('\n').map(JSON.parse);
  ok('Claude gets the words and the note', asked.at(-1).me === 'claude' && asked.at(-1).p.includes('They sounded excited'));
  ok('your side stops Codex doing it twice', log.some((m) => m.method === 'turn/interrupt' && m.params.turnId === 'u-1'));
  ok('Claude answers out loud on the call', log.some((m) => m.method === 'thread/realtime/appendSpeech' && /^Claude says: /.test(m.params.text)));
  ok('only ChatGPT was asked to hear', await pg.evaluate("[...document.querySelectorAll('.note')].some((x)=>x.textContent.startsWith('Passed on from the call'))"));
  await pg.click('#voiceChat'); await until("voiceBar.hidden && voiceChat.textContent==='Voice chat'"); await wait(600);
  ok('hangs up', fs.readFileSync(path.join(F, 'call'), 'utf8').includes('thread/realtime/stop'));

  fs.writeFileSync(path.join(F, 'nocall'), ''); await pg.click('#voiceChat');
  await until("voiceText.textContent.includes('regular voice chat')", 20000); ok('falls back to regular voice chat', await pg.evaluate("voiceChat.textContent==='End voice chat'"), await pg.evaluate('voiceText.textContent'));
  await pg.click('#voiceChat');
  ok('no page errors', !errs.filter((e) => !/400|403|404/.test(e)).length, errs.filter((e) => !/400|403|404/.test(e)).join(' | '));
  child.kill(); process.exit();
})().catch(async (e) => { console.error('FAIL', e.message.slice(0, 400)); if (pg) { console.error(await pg.evaluate('openError.textContent+"|"+voiceText.textContent+"|"+sendError.textContent').catch(String), errs); await pg.screenshot({ path: path.join(shots, 'fail-room.png') }).catch(() => {}); } child.kill(); process.exit(1); });
