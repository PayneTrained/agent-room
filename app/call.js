// A live call: your real voice goes straight to ChatGPT, over the same sign-in the app already uses.
// Codex sets the call up. The sound itself flows between the app's window and OpenAI, not through here.
'use strict';
const { spawn } = require('node:child_process');

const WIN = process.platform === 'win32';
const START_LIMIT_MS = 20000;

module.exports = async function startCall({ cmd, folder, offer, prompt, version, onWords, onRequest, onEnd, killTree }) {
  const child = spawn(cmd[0], [...cmd.slice(1), 'app-server'], { cwd: folder, windowsHide: true, detached: !WIN, stdio: ['pipe', 'pipe', 'pipe'] });
  let nextId = 1, thread = null, ended = false, live = false, buf = '', err = '';
  const waiting = new Map();
  let gotAnswer, noAnswer;
  const answer = new Promise((resolve, reject) => { gotAnswer = resolve; noAnswer = reject; });
  answer.catch(() => {});

  const send = (m) => { if (!ended) child.stdin.write(JSON.stringify(m) + '\n'); };
  const ask = (method, params) => new Promise((resolve, reject) => { const id = nextId++; waiting.set(id, { resolve, reject }); send({ id, method, params }); });
  const quiet = (p) => p.catch(() => {});
  function end(why) {
    if (ended) return;
    ended = true;
    const e = new Error(why || 'The call ended.');
    for (const w of waiting.values()) w.reject(e);
    waiting.clear(); noAnswer(e);
    killTree(child);
    if (live) onEnd(why || null);
  }
  function notice(method, p) {
    if (method === 'thread/realtime/sdp') gotAnswer(p.sdp);
    else if (method === 'thread/realtime/transcript/done') { if (p.text?.trim()) onWords(p.role === 'user' ? 'you' : 'chatgpt', p.text.trim()); }
    else if (method === 'thread/realtime/itemAdded' && p.item?.type === 'handoff_request') onRequest(String(p.item.input_transcript || '').trim());
    // Codex would start on a request by itself. The room hands out the work instead, so both agents take turns.
    else if (method === 'turn/started') quiet(ask('turn/interrupt', { threadId: p.threadId, turnId: p.turn.id }));
    else if (method === 'thread/realtime/error') end(p.message);
    else if (method === 'thread/realtime/closed') end(live ? null : p.reason);
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.method && m.id !== undefined) send({ id: m.id, error: { code: -32601, message: 'Not supported in a call.' } }); // it may not ask for anything
      else if (m.method) notice(m.method, m.params || {});
      else { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.reject(new Error(m.error.message)); else w?.resolve(m.result); }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  child.stdin.on('error', () => {});
  child.on('error', (e) => end(e.message));
  child.on('exit', () => end(err.trim().split('\n').pop() || 'ChatGPT hung up.'));

  const timer = setTimeout(() => end('ChatGPT took too long to answer.'), START_LIMIT_MS);
  try {
    await ask('initialize', { clientInfo: { name: 'agent_room', title: 'Agent Room', version: '1' }, capabilities: { experimentalApi: true } });
    send({ method: 'initialized' });
    // Read-only: the call itself can't change files. Work goes through the room.
    thread = (await ask('thread/start', { cwd: folder, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true })).thread.id;
    await ask('thread/realtime/start', { threadId: thread, outputModality: 'audio', version, prompt, includeStartupContext: false, clientManagedHandoffs: true, transport: { type: 'webrtc', sdp: offer } });
    const sdp = await answer;
    live = true;
    return {
      sdp, version,
      say: (text) => quiet(ask('thread/realtime/appendSpeech', { threadId: thread, text })),
      hangUp: () => { live = false; quiet(ask('thread/realtime/stop', { threadId: thread })); setTimeout(() => end(), 300); },
    };
  } catch (e) { end(e.message); throw e; } finally { clearTimeout(timer); }
};
