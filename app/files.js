// Finds the files the agents made and gets a picture or the first lines of each one to show in the chat.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const PICTURES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const PAGES = ['.html', '.htm'];
// Safe to hand to the program Windows uses for them. Anything else is read in the app or shown in its folder, never run.
const OPENABLE = [...Object.keys(PICTURES), ...PAGES, '.bmp', '.pdf', '.docx', '.xlsx', '.pptx', '.csv', '.txt', '.mp3', '.wav', '.m4a', '.ogg', '.mp4', '.webm', '.mov'];
const SKIP = /^(\..*|node_modules|__pycache__|venv|target)$/i;
const MAX_LOOK = 8000, MAX_PICTURE = 12e6, MAX_TEXT = 200000;
const kindOf = (file) => path.extname(file).toLowerCase();

// The real file inside the project, or null. Links that lead out of the folder don't count.
function inside(folder, rel) {
  try {
    const root = fs.realpathSync(folder), file = fs.realpathSync(path.resolve(root, String(rel)));
    const r = path.relative(root, file);
    return r && !r.startsWith('..') && !path.isAbsolute(r) && fs.statSync(file).isFile() ? file : null;
  } catch { return null; }
}

// Files written since a moment, including ones a command or script made.
async function changedSince(folder, when) {
  const found = [], todo = [''];
  let looked = 0;
  while (todo.length && looked < MAX_LOOK && found.length < 100) {
    const dir = todo.shift();
    let entries; try { entries = await fs.promises.readdir(path.join(folder, dir), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (++looked > MAX_LOOK) break;
      if (SKIP.test(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) todo.push(rel);
      else if (e.isFile()) { try { const s = await fs.promises.stat(path.join(folder, rel)); if (Math.max(s.mtimeMs, s.birthtimeMs) >= when) found.push(rel); } catch { /* gone again */ } }
    }
  }
  return found;
}

function readText(file, limit = MAX_TEXT) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(limit), n = fs.readSync(fd, b, 0, limit, 0);
    return b.subarray(0, 8000 < n ? 8000 : n).includes(0) ? null : b.toString('utf8', 0, n).replace(/^\uFEFF/, '');
  } finally { fs.closeSync(fd); }
}

function createPreviews(snap) {
  const kept = new Map(); // file and time -> preview, newest last
  async function make(file, size) {
    const ext = kindOf(file);
    if (PICTURES[ext] && size <= MAX_PICTURE) return { kind: 'picture', src: `data:${PICTURES[ext]};base64,${(await fs.promises.readFile(file)).toString('base64')}` };
    if (PAGES.includes(ext) && snap) { const src = await snap(file).catch(() => null); if (src) return { kind: 'picture', page: true, src }; }
    const text = PICTURES[ext] ? null : readText(file, 3000);
    return text?.trim() ? { kind: 'text', text: text.split('\n').slice(0, 14).join('\n') } : { kind: 'none' };
  }
  return async (file) => {
    const s = fs.statSync(file), id = `${file}|${s.mtimeMs}`;
    if (!kept.has(id)) { kept.set(id, make(file, s.size)); if (kept.size > 60) kept.delete(kept.keys().next().value); }
    return kept.get(id);
  };
}
const canOpen = (file) => OPENABLE.includes(kindOf(file));
module.exports = { inside, changedSince, readText, createPreviews, canOpen };
