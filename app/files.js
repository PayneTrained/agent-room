// Finds the files the agents made and gets a picture or the first lines of each one to show in the chat.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const PICTURES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif' };
const PROGRAMS = ['.exe', '.msi']; // only ever started by your own click, after a question
const PAGES = ['.html', '.htm'];
// Safe to hand to the program Windows uses for them. Anything else is read in the app or shown in its folder, never run.
const OPENABLE = [...Object.keys(PICTURES), ...PAGES, '.zip', '.pdf', '.docx', '.xlsx', '.pptx', '.csv', '.txt', '.mp3', '.wav', '.m4a', '.ogg', '.mp4', '.webm', '.mov'];
const SKIP = /^(\..*|node_modules|__pycache__|venv|target)$/i;
const MAX_LOOK = 8000, MAX_PICTURE = 12e6, MAX_TEXT = 200000, MAX_PHOTO = 5e6;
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

// The names inside a zip, read from the list at its end. Nothing is unpacked.
async function zipList(file, size) {
  const h = await fs.promises.open(file, 'r');
  try {
    const grab = async (from, n) => { const b = Buffer.alloc(n); return b.subarray(0, (await h.read(b, 0, n, from)).bytesRead); };
    const tail = await grab(Math.max(0, size - 65557), Math.min(size, 65557)), end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0 || end + 22 > tail.length) return null;
    const count = tail.readUInt16LE(end + 10), from = tail.readUInt32LE(end + 16);
    if (count === 0xffff || from === 0xffffffff) return null; // the kind for huge zips
    const list = await grab(from, Math.min(tail.readUInt32LE(end + 12), 4e6)), names = [];
    let files = 0;
    for (let at = 0; at + 46 <= list.length && list.readUInt32LE(at) === 0x02014b50;) {
      const n = list.readUInt16LE(at + 28), name = list.toString('utf8', at + 46, at + 46 + n);
      if (!/[\\/]$/.test(name)) { files++; if (names.length < 500) names.push(name); }
      at += 46 + n + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32);
    }
    return { names, count: files };
  } finally { await h.close(); }
}

function createPreviews(snap, icon) {
  const kept = new Map(); // file and time -> preview, newest last
  async function make(file, size) {
    const ext = kindOf(file);
    if (PICTURES[ext] && size <= MAX_PICTURE) return { kind: 'picture', src: `data:${PICTURES[ext]};base64,${(await fs.promises.readFile(file)).toString('base64')}` };
    if (PAGES.includes(ext) && snap) { const src = await snap(file).catch(() => null); if (src) return { kind: 'picture', page: true, src }; }
    if (ext === '.zip') { const z = await zipList(file, size).catch(() => null); return { kind: 'zip', size, names: z?.names || [], count: z?.count ?? null }; }
    if (PROGRAMS.includes(ext)) return { kind: 'program', size, icon: await icon?.(file).catch(() => null) || null };
    const text = PICTURES[ext] ? null : readText(file, 3000);
    return text?.trim() ? { kind: 'text', text: text.split('\n').slice(0, 14).join('\n') } : { kind: 'none' };
  }
  return async (file) => {
    const s = fs.statSync(file), id = `${file}|${s.mtimeMs}`;
    if (!kept.has(id)) { kept.set(id, make(file, s.size)); if (kept.size > 60) kept.delete(kept.keys().next().value); }
    return kept.get(id);
  };
}
const MAX_FILE = 500e6;
// A folder inside the project for what you send. Refuses one that leads somewhere else.
function folderFor(folder, name) {
  const dir = path.join(folder, name);
  fs.mkdirSync(dir, { recursive: true });
  if (path.relative(fs.realpathSync(folder), fs.realpathSync(dir)) !== name) throw new Error(`The project's ${name} folder points somewhere else.`);
  return dir;
}
// Saves a file you attach, under its own name, without replacing one that's there.
async function saveAttachment(folder, given, stream) {
  const dir = folderFor(folder, 'attachments');
  const clean = String(given).split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+|[. ]+$/g, '').slice(-150) || 'file';
  const ext = path.extname(clean), base = path.basename(clean, ext).replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1_');
  for (let n = 1; ; n++) {
    const name = `${base}${n > 1 ? ` ${n}` : ''}${ext}`, full = path.join(dir, name);
    let out; try { out = await fs.promises.open(full, 'wx'); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    let size = 0;
    try {
      for await (const part of stream) { size += part.length; if (size > MAX_FILE) throw new Error('That file is too big. The most is 500 MB.'); await out.write(part); }
      await out.close();
    } catch (e) { await out.close().catch(() => {}); fs.rmSync(full, { force: true }); throw e; }
    return 'attachments/' + name;
  }
}
// Saves photos you send into the project, where both agents can open them and use them in what they make.
function savePhotos(folder, photos) {
  const dir = folderFor(folder, 'photos');
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const ready = photos.map((p) => {
    const b = Buffer.from(String(p).replace(/^data:image\/\w+;base64,/, ''), 'base64');
    const ext = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg' : null;
    if (!ext || b.length > MAX_PHOTO) throw new Error("That photo couldn't be added.");
    return { b, ext };
  });
  return ready.map(({ b, ext }) => {
    for (let n = 1; ; n++) {
      const name = `photo ${day}${n > 1 ? ` ${n}` : ''}.${ext}`;
      try { fs.writeFileSync(path.join(dir, name), b, { flag: 'wx' }); return 'photos/' + name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  });
}
const isProgram = (file) => PROGRAMS.includes(kindOf(file));
const canOpen = (file) => OPENABLE.includes(kindOf(file));
module.exports = { inside, changedSince, readText, createPreviews, canOpen, isProgram, savePhotos, saveAttachment };
