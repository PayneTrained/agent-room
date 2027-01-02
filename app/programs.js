// Lets the agents run programs on this computer, one step at a time. Every step waits for a click in the chat.
// The agents reach it as a tool, over a private address that only works during their turn.
'use strict';
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');

const WIN = process.platform === 'win32';
const RUN_LIMIT_MS = 10 * 60 * 1000, SETTLE_MS = 4000, MAX_COMMAND = 4000, MAX_OUTPUT = 12000;
// Characters that could make a command look different from what it does.
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;

const TOOL = {
  name: 'run',
  description: `Run a command on the human's own computer, in the project folder, outside any sandbox. Uses ${WIN ? 'Windows PowerShell' : 'sh'}. The human sees the exact command and must click Allow first, so the answer can take a while. Nobody can type into it, so use flags that skip questions.`,
  inputSchema: {
    type: 'object', required: ['command', 'why'], additionalProperties: false,
    properties: {
      command: { type: 'string', description: 'The exact command.' },
      why: { type: 'string', description: 'What it does and why, in one short plain sentence for someone new to programming. Start with a verb, such as "Install the tool that makes the game run".' },
      keep_running: { type: 'boolean', description: 'True for something that stays open, such as a game or a local website. It is left running.' },
    },
  },
};

module.exports = function createPrograms({ ask, update, killTree }) {
  const passes = new Map(); // private address -> who it belongs to
  const steps = new Map(); // id -> a step that is waiting or running

  function launch(step, folder, command, keep) {
    return new Promise((resolve) => {
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
      const [exe, args] = WIN
        ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${command}`]]
        : ['/bin/sh', ['-c', command]];
      const child = step.child = spawn(exe, args, { cwd: folder, env, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', over = false;
      const add = (d) => { out = (out + d).slice(-MAX_OUTPUT); };
      child.stdout.setEncoding('utf8').on('data', add); child.stderr.setEncoding('utf8').on('data', add);
      const limit = keep ? null : setTimeout(() => { add('\n(Stopped after 10 minutes.)'); killTree(child); }, RUN_LIMIT_MS);
      const end = (state, code) => {
        if (over) return;
        over = true; clearTimeout(limit); steps.delete(step.id);
        const text = out.trim();
        update(step, { state: step.ended ? 'stopped' : state, output: text.slice(-2000) });
        resolve({ text: step.ended ? 'The human stopped it.' : `${state === 'done' ? 'Finished' : `Ended with an error (code ${code})`}.\n${text || '(no output)'}`, error: state !== 'done' });
      };
      child.on('error', (e) => { add(e.message); end('failed', -1); });
      // A window it opened can hold on to the output, so this doesn't wait for that.
      child.on('exit', (code) => setTimeout(() => end(code === 0 ? 'done' : 'failed', code), 200));
      if (keep) setTimeout(() => { if (!over) { update(step, { state: 'open' }); resolve({ text: `Still running, as asked. Output so far:\n${out.trim() || '(none)'}`, error: false }); } }, SETTLE_MS);
    });
  }

  async function run(pass, input, gone) {
    const command = typeof input?.command === 'string' ? input.command.replace(/\r\n/g, '\n').trim() : '', why = String(input?.why || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!command || !why) return { text: 'Give both a command and why.', error: true };
    if (command.length > MAX_COMMAND) return { text: 'That command is too long to show to the human. Put it in a script file in the project and run that.', error: true };
    if (HIDDEN.test(command)) return { text: 'That command has hidden characters in it. Write it with plain ones.', error: true };
    const step = { id: crypto.randomUUID(), room: pass.room, by: pass.agent, command, why, keep: input.keep_running === true };
    const answer = new Promise((resolve) => { step.answer = resolve; });
    steps.set(step.id, step); gone(() => { if (step.answer) { step.ended = true; step.answer(false); } else if (!step.keep && step.child) { step.ended = true; killTree(step.child); } });
    ask(step);
    pass.run.hold?.(true);
    const yes = await answer; step.answer = null;
    pass.run.hold?.(false);
    if (!yes || pass.run.stopped) {
      steps.delete(step.id); update(step, { state: step.ended || pass.run.stopped ? 'stopped' : 'denied' });
      return { text: "The human said no to this, so it didn't run. Don't try to get it done another way. Carry on without it, or ask them what they'd like.", error: true };
    }
    update(step, { state: 'running' });
    return launch(step, pass.folder, command, step.keep);
  }

  async function handle(req, res, token, readBody) {
    const pass = passes.get(token);
    const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    if (!pass) return json(403, { error: 'Not allowed.' });
    if (req.method !== 'POST') return json(405, { error: 'Not supported.' });
    const m = await readBody(req).catch(() => null);
    if (!m?.method) return json(400, { error: 'Not understood.' });
    if (m.id === undefined) return json(202);
    const reply = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return json(200, reply({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'computer', version: '1' }, instructions: "Runs programs on the human's own computer. The human allows each one first." }));
    if (m.method === 'ping') return json(200, reply({}));
    if (m.method === 'tools/list') return json(200, reply({ tools: [TOOL] }));
    if (m.method !== 'tools/call' || m.params?.name !== TOOL.name) return json(200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not supported.' } });
    // Waiting for a click can take minutes, so this keeps the line open.
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write(': waiting\n\n');
    const beat = setInterval(() => res.write(': waiting\n\n'), 10000);
    let answered = false;
    const r = await run(pass, m.params.arguments, (fn) => res.on('close', () => { if (!answered) fn(); }));
    answered = true; clearInterval(beat);
    res.end(`event: message\ndata: ${JSON.stringify(reply({ content: [{ type: 'text', text: r.text }], isError: r.error }))}\n\n`);
  }

  return {
    handle,
    // An address for one agent's turn. Calling done() closes it.
    open(pass) { const token = crypto.randomBytes(24).toString('hex'); passes.set(token, pass); return { token, done: () => passes.delete(token) }; },
    answer(id, yes) { const s = steps.get(id); if (!s?.answer) return false; s.answer(yes === true); return true; },
    end(id) { const s = steps.get(id); if (!s) return; s.ended = true; if (s.child) killTree(s.child); else s.answer?.(false); },
    stopAll() { for (const s of steps.values()) { s.ended = true; if (s.child) killTree(s.child); } },
  };
};
