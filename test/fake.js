// Stand-in for both agents, speaking the same output format.
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const isClaude = !a.includes('exec') && !a.includes('login');
if (a.includes('status')) process.exit(0);
if (a.includes('app-server')) return liveCall();
let p = ''; process.stdin.on('data', d => p += d).on('end', async () => {
  const me = isClaude ? 'claude' : 'chatgpt';
  const cf = path.join(process.env.FAKE, me); const n = fs.existsSync(cf) ? +fs.readFileSync(cf) : 0; fs.writeFileSync(cf, String(n + 1));
  fs.appendFileSync(path.join(process.env.FAKE, 'log'), JSON.stringify({ me, n, a: a.filter(x => x.length < 200), p }) + '\n');
  const o = x => console.log(JSON.stringify(x));
  await new Promise(r => setTimeout(r, p.includes('SLOW') ? 60000 : 700));
  const room = (t, next) => '\n```room\n' + JSON.stringify({ tasks: t, next, ...(p.includes('no name yet') && { thread: 'Build the snake game' }) }) + '\n```';
  if (a.includes('--input-format')) { const words = JSON.parse(p).message.content.at(-1).text; p = words; }
  const asked = p.split('New in the chat:')[1] || p;
  if (isClaude && /answering: Which menu/.test(asked)) {
    o({ type: 'system', subtype: 'init', session_id: 'c-1' });
    return o({ type: 'result', is_error: false, result: 'Great, building that one.' + room([], 'done'), session_id: 'c-1' });
  }
  if (isClaude && /PROGRAM/.test(asked)) {
    o({ type: 'system', subtype: 'init', session_id: 'c-1' });
    const at = a.indexOf('--mcp-config'); if (at < 0) return o({ type: 'result', is_error: false, session_id: 'c-1', result: 'I have no way to run programs.' + room([], 'done') });
    const url = JSON.parse(a[at + 1]).mcpServers.computer.url, W = process.platform === 'win32', said = [];
    fs.writeFileSync(path.join(process.env.FAKE, 'url'), url);
    const use = async (args) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run', arguments: args } }) }); said.push(JSON.parse((await r.text()).split('data: ')[1]).result.content[0].text.slice(0, 80)); };
    await use({ command: W ? 'Write-Output "h\u00e9llo from the PC"; Set-Content ran.txt yes' : 'echo "h\u00e9llo from the PC"; echo yes > ran.txt', why: 'Check that programs work.' });
    await use({ command: W ? 'Set-Content denied.txt no' : 'echo no > denied.txt', why: 'Try something you will refuse.' });
    await use({ command: 'echo safe \u202e hidden', why: 'Sneak something past you.' });
    await use({ command: W ? 'Write-Output up; Start-Sleep 60' : 'echo up; sleep 60', why: 'Start the game.', keep_running: true });
    return o({ type: 'result', is_error: false, session_id: 'c-1', result: said.join(' ## ') + room([], 'done') });
  }
  if (/HELPERS/.test(asked)) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (isClaude) {
      const sys = (subtype, i, more) => o({ type: 'system', subtype, task_type: 'local_agent', tool_use_id: 'tu_' + i, ...more });
      o({ type: 'system', subtype: 'init', session_id: 'c-1' });
      o({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', name: 'Agent', input: { description: 'Check the menu' } }] } });
      sys('task_started', 1, { description: 'Check the menu' }); sys('task_started', 2, { description: 'Draw the snake skins' });
      fs.writeFileSync('skins.txt', 'green');
      sys('task_progress', 2, { description: 'Writing skins.txt' }); sys('task_notification', 1, { status: 'completed', summary: 'ok' });
      await wait(1500); sys('task_notification', 2, { status: 'completed', summary: 'ok' });
      return o({ type: 'result', is_error: false, session_id: 'c-1', result: 'My helpers are finished, and skins.txt is ready.' + room([], 'done') });
    }
    const it = (type, item) => o({ type: 'item.' + type, item });
    o({ type: 'thread.started', thread_id: 'g-1' });
    it('completed', { type: 'agent_message', text: "I'll split this up.\nHelper: test the score list" });
    it('started', { id: 'i1', type: 'collab_tool_call', tool: 'spawn_agent', receiver_thread_ids: ['h-1'], prompt: null, agents_states: {}, status: 'in_progress' });
    it('completed', { id: 'i1', type: 'collab_tool_call', tool: 'spawn_agent', receiver_thread_ids: ['h-1'], prompt: null, agents_states: {}, status: 'completed' });
    await wait(1500); it('completed', { id: 'i2', type: 'sub_agent_activity', kind: 'completed' });
    it('completed', { type: 'agent_message', text: 'The scores work.' + room([], 'done') });
    return;
  }
  if (isClaude && /PACK/.test(asked)) {
    for (const f of ['game.zip', 'Snake.exe']) fs.copyFileSync(path.join(process.env.FAKE, f), f);
    o({ type: 'system', subtype: 'init', session_id: 'c-1' });
    return o({ type: 'result', is_error: false, session_id: 'c-1', result: 'Packed up.\n```room\n{"tasks":[],"next":"human"}\n```' });
  }
  if (isClaude && /MOCKUP/.test(asked)) {
    o({ type: 'system', subtype: 'init', session_id: 'c-1' });
    const page = (bg, body) => `<!doctype html><style>body{margin:0;font:28px sans-serif;background:${bg};color:#fff;height:100vh;display:grid;place-content:center;gap:20px;text-align:center}a{display:block;background:#fff3;padding:20px 60px;border-radius:16px}</style>${body}<script>document.body.append('drawn by script');alert('hi')</script>`;
    fs.writeFileSync('menu-buttons.html', page('#14532d', '<h1>Snake</h1><a>Play</a><a>High scores</a>'));
    fs.writeFileSync('menu-list.html', page('#312e81', '<h1>Snake menu</h1><p>Play - Scores - Options</p>'));
    fs.writeFileSync('game.js', Array.from({ length: 40 }, (_, i) => `const line${i} = ${i};`).join('\n'));
    fs.writeFileSync('home.html', page('#7c2d12', '<h1>Title screen</h1>'));
    for (const t of ['I made ', 'two menus. Have', ' a look and pick one.']) o({ type: 'stream_event', event: { delta: { type: 'text_delta', text: t } } });
    return o({ type: 'result', is_error: false, session_id: 'c-1', result: 'I made two menus. Have a look and pick one.\n```room\n' + JSON.stringify({ tasks: [], next: 'ask', ask: { question: 'Which menu should I build?', context: 'Both work with the keyboard.', recommended: 0, options: [{ label: 'Big buttons', detail: 'Easy to hit, but fits fewer items.', file: 'menu-buttons.html' }, { label: 'Side list', detail: 'Fits everything, but looks plainer.', file: 'menu-list.html' }] } }) + '\n```' });
  }
  if (isClaude) {
    o({ type: 'system', subtype: 'init', session_id: 'c-1' });
    if (p.includes('FAIL')) return o({ type: 'result', is_error: true, result: 'Not logged in · Please run /login', session_id: 'c-1' });
    fs.writeFileSync('snake.js', 'x');
    o({ type: 'assistant', session_id: 'c-1', message: { content: [{ type: 'text', text: 'On it. I will write the snake file now.' }, { type: 'tool_use', name: 'Write', input: { file_path: path.resolve('snake.js') } }] } });
    await new Promise(r => setTimeout(r, 300));
    const txt = n === 0 ? "I'll take **movement**. ChatGPT, can you do the score list? <img src=x onerror=alert(1)>\n\n```js\nlet snake = [];\n```" + room([{ id: 'move', title: 'Snake movement', owner: 'Claude', status: 'review' }, { id: 'score', title: 'High score list', owner: 'ChatGPT', status: 'todo' }], 'continue')
      : 'I opened `scores.js` and it works as described.' + room([{ id: 'score', status: 'done' }], 'done');
    o({ type: 'result', subtype: 'success', is_error: false, result: txt, session_id: 'c-1' });
  } else {
    o({ type: 'thread.started', thread_id: 'g-1' });
    o({ type: 'item.completed', item: { type: 'file_change', status: 'completed', changes: [{ path: path.resolve('scores.js'), kind: 'add' }] } });
    o({ type: 'item.completed', item: { type: 'agent_message', text: (n === 0 ? 'Score list is ready for you to check. Movement looks right to me.' : 'Agreed, nothing left.') + room(n === 0 ? [{ id: 'move', status: 'done' }, { id: 'score', status: 'review' }] : [], n === 0 ? 'continue' : 'done') } });
    o({ type: 'turn.completed', usage: {} });
  }
});

// Stands in for ChatGPT's side of a live call. The test page plays the other end of the line.
function liveCall() {
  const F = process.env.FAKE, out = (m) => console.log(JSON.stringify(m)), note = (m) => fs.appendFileSync(path.join(F, 'call'), JSON.stringify(m) + '\n');
  if (fs.existsSync(path.join(F, 'nocall'))) process.exit(1);
  require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l); note(m);
    if (m.method === 'thread/start') return out({ id: m.id, result: { thread: { id: 't-1' } } });
    if (m.id) out({ id: m.id, result: {} });
    if (m.method !== 'thread/realtime/start') return;
    if (m.params.version === 'v3') return out({ method: 'thread/realtime/error', params: { threadId: 't-1', message: 'not on this plan' } });
    fs.writeFileSync(path.join(F, 'offer'), m.params.transport.sdp);
    const timer = setInterval(() => {
      if (!fs.existsSync(path.join(F, 'answer'))) return;
      clearInterval(timer);
      out({ method: 'thread/realtime/sdp', params: { threadId: 't-1', sdp: fs.readFileSync(path.join(F, 'answer'), 'utf8') } });
      setTimeout(() => {
        out({ method: 'thread/realtime/transcript/done', params: { role: 'user', text: 'Ask Claude to make the snake faster.' } });
        out({ method: 'thread/realtime/itemAdded', params: { item: { type: 'handoff_request', input_transcript: 'Claude, "make the snake faster". They sounded excited.' } } });
        out({ method: 'turn/started', params: { threadId: 't-1', turn: { id: 'u-1' } } });
        out({ method: 'thread/realtime/transcript/done', params: { role: 'assistant', text: 'Sure, Claude is on it.' } });
      }, 2500);
    }, 50);
  });
}
