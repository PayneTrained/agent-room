// Talking to the room, and hearing it talk back. Uses $, el, call, rooms, current and NAMES from the page.
'use strict';
(() => {
  const RATE = 16000, FRAME = 0.1;
  const DEFAULT = { read: false, claude: '', chatgpt: '', speed: 1 };
  let prefs = { ...DEFAULT };
  let mode = 'off';          // off, talk (fills the message box) or chat (hands-free)
  let mic = null, opening = 0, pending = 0;
  const say = (text, bad) => { $('voiceText').textContent = text; $('voiceBar').classList.toggle('error', !!bad); };

  // ---------- speech to text ----------
  let worker = null, workerReady = null, nextId = 1;
  const waiting = new Map();
  function engine() {
    if (worker) return workerReady;
    worker = new Worker('/voice/worker.js', { type: 'module' });
    workerReady = new Promise((resolve, reject) => {
      const fail = (why) => {
        worker?.terminate(); worker = null;
        const e = new Error("Voice couldn't start: " + why);
        for (const w of waiting.values()) w.reject(e);
        waiting.clear(); reject(e);
      };
      worker.onmessage = ({ data }) => {
        if (data.ready) return resolve();
        if (data.failed) return fail(data.failed);
        const w = waiting.get(data.id); waiting.delete(data.id);
        if (data.error) w?.reject(new Error("Couldn't turn that into text: " + data.error)); else w?.resolve(data.text);
      };
      worker.onerror = (e) => fail(e.message || 'unknown error');
    });
    return workerReady;
  }
  async function transcribe(audio) {
    await engine();
    const id = nextId++;
    const text = await new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage({ id, audio }, [audio.buffer]); });
    // The speech model writes sounds as [Music] or (coughs). Those aren't words you said.
    return text.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // ---------- microphone ----------
  function micProblem(e) {
    if (e.name === 'NotAllowedError') return 'Windows is blocking the microphone. In Windows Settings, go to Privacy & security, then Microphone, and turn on access for desktop apps.';
    if (e.name === 'NotFoundError') return 'No microphone found. Plug one in and try again.';
    if (e.name === 'NotReadableError') return 'Another app is using the microphone. Close it and try again.';
    return e.message;
  }
  async function openMic(onFrame) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    let ctx;
    const close = () => { stream.getTracks().forEach((t) => t.stop()); ctx?.close().catch(() => {}); };
    try {
      ctx = new AudioContext({ sampleRate: RATE });
      await ctx.audioWorklet.addModule('/voice/worklet.js');
      const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
      node.port.onmessage = ({ data }) => onFrame(data);
      ctx.createMediaStreamSource(stream).connect(node);
      await ctx.resume();
      stream.getAudioTracks()[0].onended = () => { if (mic?.stream === stream) { stop(); fault(new Error('The microphone was unplugged.')); } };
    } catch (e) { close(); throw e; }
    return { stream, close };
  }
  // Finds where speech starts and ends by comparing loudness with the quietest recent moment.
  function makeListener({ silence, limit, onSpeech, onEnd }) {
    let frames = [], levels = [], loud = 0, quiet = 0, speaking = false;
    const reset = () => { frames = []; loud = 0; quiet = 0; speaking = false; };
    const collect = () => { const a = new Float32Array(frames.length * 1600); frames.forEach((f, i) => a.set(f, i * 1600)); return a; };
    return {
      get speaking() { return speaking; },
      reset,
      take() { const a = speaking ? collect() : null; reset(); return a; },
      push(f) {
        let sum = 0; for (const v of f) sum += v * v;
        const level = Math.sqrt(sum / f.length);
        levels.push(level); if (levels.length > 30) levels.shift();
        const isLoud = level > Math.max(0.008, Math.min(0.05, Math.min(...levels) * 3));
        $('voiceBar').style.setProperty('--level', Math.min(1, level * 8).toFixed(2));
        frames.push(f);
        if (!speaking) {
          loud = isLoud ? loud + 1 : 0;
          if (frames.length > 6) frames.shift(); // keeps the start of the first word
          if (loud >= 2) { speaking = true; quiet = 0; onSpeech?.(); }
          return;
        }
        quiet = isLoud ? 0 : quiet + 1;
        if (quiet * FRAME >= silence || frames.length * FRAME >= limit) { const a = collect(); reset(); onEnd(a); }
      },
    };
  }

  // ---------- reading out loud ----------
  const synth = window.speechSynthesis;
  let line = [], talking = null, seenRoom = null, seen = new Set();
  const voices = () => synth.getVoices().filter((v) => /^en/i.test(v.lang) && v.localService);
  function voiceFor(who) {
    const all = voices(), chosen = all.find((v) => v.name === prefs[who]);
    if (chosen || !all.length) return chosen || null;
    return who === 'chatgpt' ? all.find((v) => v.name !== voiceFor('claude')?.name) || all[0] : all[0];
  }
  function spoken(text) {
    return text.replace(/```[\s\S]*?(```|$)/g, '\nThe code is in the chat.\n')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link')
      .replace(/[`*#>|]/g, '').replace(/^\s*[-•]\s+/gm, '').trim();
  }
  // Windows voices can cut off long speech, so it goes out a few sentences at a time.
  function pieces(text) {
    const out = [];
    for (const s of text.split(/(?<=[.!?:])\s+|\n+/)) {
      if (!s.trim()) continue;
      for (const part of s.match(/[\s\S]{1,220}(?=\s|$)|[\s\S]{1,220}/g)) {
        if (out.length && (out.at(-1) + part).length < 220) out[out.length - 1] += ' ' + part.trim(); else out.push(part.trim());
      }
    }
    return out;
  }
  function speak(who, text) {
    const parts = pieces(spoken(text));
    if (parts.length) { line.push({ who, parts }); if (!talking) nextLine(); }
  }
  function nextLine() {
    const item = line[0];
    if (!item) { talking = null; listener?.reset(); return show(); }
    const part = item.parts.shift();
    if (!part) { line.shift(); return nextLine(); }
    const u = new SpeechSynthesisUtterance(part);
    u.voice = voiceFor(item.who === 'app' ? 'claude' : item.who); u.rate = prefs.speed;
    talking = { u, who: item.who };
    let timer;
    const done = (e) => {
      clearTimeout(timer);
      if (talking?.u !== u) return;
      if (e?.type === 'error' && !['interrupted', 'canceled'].includes(e.error)) { hush(); return fault(new Error("Windows couldn't read that out loud. Check your sound settings.")); }
      nextLine();
    };
    u.onend = done; u.onerror = done;
    timer = setTimeout(() => { if (talking?.u === u) { synth.cancel(); done(); } }, 8000 + part.length * 200); // never get stuck
    listener?.reset();
    synth.speak(u);
    show();
  }
  function hush() { line = []; talking = null; synth.cancel(); listener?.reset(); show(); }
  function heard(room) {
    if (!room) { if (mode !== 'off') stop(); if (talking) hush(); seenRoom = null; return; }
    if (seenRoom !== room.id) {
      if (seenRoom && mode !== 'off') stop();
      if (talking) hush();
      seenRoom = room.id; seen = new Set(room.messages.map((m) => m.id));
    }
    for (const m of room.messages) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      if (m.from === 'you' || !(prefs.read || mode === 'chat')) continue;
      speak(m.from, m.text);
    }
    show();
  }

  // ---------- the two ways to talk ----------
  let listener = null, fading;
  function fault(e) { clearTimeout(fading); $('voiceBar').hidden = false; say(micProblem(e), true); fading = setTimeout(() => { $('voiceBar').classList.remove('error'); show(); }, 9000); }
  function show() {
    const bar = $('voiceBar'), room = rooms.get(current);
    $('talk').textContent = mode === 'talk' ? 'Stop talking' : 'Talk';
    $('talk').setAttribute('aria-pressed', mode === 'talk');
    $('talk').disabled = mode === 'chat';
    $('voiceChat').textContent = mode === 'chat' ? 'End voice chat' : 'Voice chat';
    $('voiceChat').setAttribute('aria-pressed', mode === 'chat');
    $('skip').hidden = !talking;
    if (bar.classList.contains('error')) return;
    bar.hidden = mode === 'off' && !talking && !pending;
    bar.dataset.state = talking ? 'speaking' : listener && !pending ? 'listening' : 'busy';
    if (talking) say(talking.who === 'app' ? 'Reading an update' : `${NAMES[talking.who]} is talking`);
    else if (pending) say('Writing down what you said');
    else if (!listener) say('Getting voice ready');
    else if (listener.speaking) say('Listening');
    else if (mode === 'talk') say('Listening. Say your message.');
    else if (room?.running) say(`${NAMES[room.running.agent]} ${room.running.doing}. You can still talk, or say "stop".`);
    else say('Listening. Just start talking.');
  }
  async function start(kind) {
    const mine = ++opening;
    clearTimeout(fading); $('voiceBar').classList.remove('error');
    mode = kind; show();
    try {
      const l = makeListener({
        silence: kind === 'chat' ? 1.4 : 2.5, limit: 120, onSpeech: show,
        onEnd: (audio) => { if (kind === 'talk') stop(); finish(kind, audio); },
      });
      const opened = await openMic((f) => { if (!talking && listener === l) l.push(f); });
      if (mine !== opening) return opened.close();
      mic = opened;
      await engine();
      if (mine !== opening) return;
      listener = l; show();
    } catch (e) { if (mine === opening) { stop(); fault(e); } }
  }
  function stop() {
    opening++;
    mic?.close(); mic = null; listener = null; mode = 'off';
    $('voiceBar').style.setProperty('--level', 0);
    show();
  }
  async function finish(kind, audio) {
    const room = current, who = to;
    pending++; show();
    try {
      const text = await transcribe(audio);
      if (!/[\p{L}\p{N}]/u.test(text)) { if (kind === 'talk') throw new Error("I didn't catch that. Try again."); return; }
      if (kind === 'talk') {
        if (room !== current) return;
        const box = $('msg'); box.value = (box.value.trim() ? box.value.trimEnd() + ' ' : '') + text; box.focus();
      } else if (mode !== 'chat' || room !== current) return; // ended before it was sent
      else if (/^(please )?stop( (both|it|now|please|working|talking))?[.!]*$/i.test(text)) { if (rooms.get(room)?.running) await call('stop', { id: room }); }
      else await call('send', { id: room, text, to: who });
    } catch (e) { fault(e); } finally { pending--; show(); }
  }
  $('talk').onclick = () => {
    if (mode !== 'talk') { if (talking) hush(); return start('talk'); }
    const audio = listener?.take();
    stop();
    if (audio) finish('talk', audio);
  };
  $('voiceChat').onclick = () => { if (mode === 'chat') { stop(); if (!prefs.read) hush(); } else { if (mode === 'talk') stop(); start('chat'); } };
  $('skip').onclick = hush;

  // ---------- settings ----------
  function fill() {
    const all = voices();
    for (const who of ['claude', 'chatgpt']) {
      const s = $(who + 'Voice');
      s.replaceChildren(...all.map((v) => { const o = el('option', '', v.name.replace(/^Microsoft | - .*$/g, '')); o.value = v.name; return o; }));
      s.value = voiceFor(who)?.name || ''; s.disabled = !all.length;
    }
    $('noVoices').hidden = all.length > 0;
    $('readAloud').checked = prefs.read; $('speed').value = prefs.speed; $('speedOut').textContent = prefs.speed + 'x';
  }
  let timer;
  const keep = () => { clearTimeout(timer); timer = setTimeout(() => call('settings', { voice: prefs }).catch(showError), 250); };
  const sample = (who) => { hush(); speak(who, `Hi, this is how ${NAMES[who]} sounds.`); };
  $('readAloud').onchange = (e) => { prefs.read = e.target.checked; if (!prefs.read && mode !== 'chat') hush(); keep(); };
  for (const who of ['claude', 'chatgpt']) $(who + 'Voice').onchange = (e) => {
    // Pin both, so changing one never changes the other.
    prefs.claude ||= voiceFor('claude')?.name || ''; prefs.chatgpt ||= voiceFor('chatgpt')?.name || '';
    prefs[who] = e.target.value; keep(); sample(who);
  };
  $('speed').oninput = (e) => { prefs.speed = +e.target.value; $('speedOut').textContent = prefs.speed + 'x'; keep(); };
  $('speed').onchange = () => sample('claude');
  synth.addEventListener('voiceschanged', fill);
  window.voice = { update: heard, load: (v) => { prefs = { ...DEFAULT, ...v }; fill(); } };
  show();
})();
