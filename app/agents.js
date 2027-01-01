// Downloads the two agents from their makers' official packages and signs in to them.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const WIN = process.platform === 'win32';
const REG = 'https://registry.npmjs.org/';
// Exact versions this app was built for. A download that doesn't match its fingerprint is thrown away.
const PACKAGES = {
  win32: {
    claude: {
      name: 'claude-2.1.358', exe: 'claude.exe', bytes: 168640030,
      url: REG + '@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.358.tgz',
      sha512: 'b9yS5gEnQTGbNsu3FIhbqlgQ9g7Yplc9VCZWuOHR2Y4Wc996iZ/u8+3BE8W2IkPGn0+iqnaX/7gQ+NZbL3OHGA==',
    },
    chatgpt: {
      name: 'codex-0.180.0', exe: 'vendor/x86_64-pc-windows-msvc/bin/codex.exe', bytes: 173135347,
      url: REG + '@openai/codex/-/codex-0.180.0-win32-x64.tgz',
      sha512: 'd2lvL89PG2IqUOoF66EeGOUP9swhXcXDrjcEUqf0oEwa6jUWbGGpi6pnZWugr4UsqsHNcPgMlA5JnHINRH6g0Q==',
    },
  },
};
const LABEL = { claude: 'Claude', chatgpt: 'ChatGPT' };
const LOGIN_PAGE = { claude: /https:\/\/(?:claude\.ai|claude\.com|platform\.claude\.com|console\.anthropic\.com)\/\S+/, chatgpt: /https:\/\/auth\.openai\.com\/\S+/ };

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (WIN) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
}

module.exports = function createAgents({ dir, changed, fetch = globalThis.fetch, packages }) {
  const specs = packages || PACKAGES[process.platform] || {};
  const status = { claude: { state: 'checking' }, chatgpt: { state: 'checking' } };
  const logins = {};
  const set = (agent, value) => { status[agent] = value; changed(status); };
  const exePath = (agent) => specs[agent] && path.join(dir, specs[agent].name, ...specs[agent].exe.split('/'));

  function launcher(agent) {
    const script = process.env[agent === 'claude' ? 'CLAUDE_SCRIPT' : 'CODEX_SCRIPT'];
    if (script) return [process.env.ROOM_NODE || process.execPath, script];
    const exe = exePath(agent);
    return exe && fs.existsSync(exe) ? [exe] : null;
  }

  function run(agent, args, options = {}) {
    const cmd = launcher(agent);
    return spawn(cmd[0], [...cmd.slice(1), ...args], { windowsHide: true, detached: !WIN, ...options });
  }

  async function check(agent) {
    if (status[agent].state === 'installing' || logins[agent]) return;
    if (!launcher(agent)) return set(agent, { state: 'missing', megabytes: Math.round((specs[agent]?.bytes || 0) / 1e6) });
    const child = run(agent, agent === 'claude' ? ['auth', 'status'] : ['login', 'status'], { stdio: 'ignore' });
    const timer = setTimeout(() => killTree(child), 45000);
    const code = await new Promise((resolve) => { child.on('error', () => resolve(-1)); child.on('exit', resolve); });
    clearTimeout(timer);
    if (!logins[agent]) set(agent, { state: code === 0 ? 'ready' : 'signed-out' });
  }

  async function install(agent) {
    const spec = specs[agent];
    if (!spec || status[agent].state === 'installing') return;
    set(agent, { state: 'installing', percent: 0 });
    const work = path.join(dir, `${spec.name}.part`);
    const file = path.join(dir, `${spec.name}.tgz`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.rmSync(work, { recursive: true, force: true });
      const res = await fetch(spec.url);
      if (!res.ok || !res.body) throw new Error(`The download server answered with error ${res.status}.`);
      const hash = crypto.createHash('sha512');
      let got = 0, shown = 0;
      const out = await fs.promises.open(file, 'w');
      try {
        for await (const chunk of res.body) {
          hash.update(chunk);
          await out.writeFile(chunk);
          got += chunk.length;
          const percent = Math.min(99, Math.floor((got / spec.bytes) * 100));
          if (percent !== shown) { shown = percent; set(agent, { state: 'installing', percent }); }
        }
      } finally { await out.close(); }
      if (hash.digest('base64') !== spec.sha512) throw new Error("The download was damaged, so it wasn't installed.");
      set(agent, { state: 'installing', percent: 100 });
      fs.mkdirSync(work, { recursive: true });
      const tar = WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
      await new Promise((resolve, reject) => {
        const t = spawn(tar, ['-xzf', file, '-C', work, '--strip-components=1'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        t.stderr.on('data', (d) => { err += d; });
        t.on('error', reject);
        t.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().slice(0, 300) || 'Unpacking failed.'))));
      });
      const final = path.join(dir, spec.name);
      // Antivirus can hold new files for a moment, so try the last step a few times.
      for (let i = 0; ; i++) {
        try { fs.rmSync(final, { recursive: true, force: true }); fs.renameSync(work, final); break; }
        catch (e) { if (i >= 20) throw e; await new Promise((r) => setTimeout(r, 500)); }
      }
      status[agent] = { state: 'checking' };
      await check(agent);
    } catch (e) {
      const why = e.code === 'ENOSPC' ? 'Your drive is full.' : /fetch failed|network|ERR_|ECONN|ENOTFOUND|terminated/i.test(e.message) ? 'The download stopped. Check your internet.' : e.message;
      set(agent, { state: 'missing', megabytes: Math.round(spec.bytes / 1e6), error: why });
      try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* cleaned up next time */ }
    } finally {
      try { fs.rmSync(file, { force: true }); } catch { /* cleaned up next time */ }
    }
  }

  function login(agent) {
    if (logins[agent] || !launcher(agent)) return;
    const child = run(agent, agent === 'claude' ? ['auth', 'login'] : ['login'], { stdio: ['pipe', 'pipe', 'pipe'] });
    logins[agent] = child;
    let out = '';
    set(agent, { state: 'signing-in' });
    const read = (d) => {
      out = (out + d).slice(-20000);
      const url = out.match(LOGIN_PAGE[agent])?.[0];
      // Wait for the character after the link, so a half-printed link is never shown.
      if (url && !status[agent].url && !out.endsWith(url)) set(agent, { state: 'signing-in', url, takesCode: agent === 'claude' });
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => killTree(child), 10 * 60 * 1000);
    const finish = async () => {
      if (logins[agent] !== child) return;
      clearTimeout(timer);
      delete logins[agent];
      const cancelled = child.cancelled;
      await check(agent);
      if (status[agent].state === 'signed-out' && !cancelled) set(agent, { state: 'signed-out', error: `${LABEL[agent]} sign-in didn't finish. Try again.` });
    };
    child.on('error', finish);
    child.on('close', finish);
  }
  function code(agent, text) { logins[agent]?.stdin.write(String(text).trim() + '\n'); }
  function cancel(agent) { const c = logins[agent]; if (c) { c.cancelled = true; killTree(c); } }
  function stopAll() { for (const c of Object.values(logins)) killTree(c); }

  return { status, launcher, check, install, login, code, cancel, stopAll, killTree };
};
