// Talking to the room, and hearing it talk back. Uses $, el, call, rooms, current and NAMES from the page.
'use strict';
(() => {
  const RATE = 16000, FRAME = 0.1;
  const DEFAULT = { read: false, live: true, claude: 'af_heart', chatgpt: 'am_michael', speed: 1 };
  let prefs = { ...DEFAULT };
  let mode = 'off';          // off, talk (fills the message box), chat (hands-free) or call (live, ChatGPT hears you)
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
  // While they're talking, it takes a longer and louder sound to interrupt them.
  function makeListener({ silence, limit, over, onSpeech, onPause, onEnd }) {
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
        const strict = !speaking && over();
        const isLoud = level > Math.max(strict ? 0.02 : 0.008, Math.min(0.05, Math.min(...levels) * (strict ? 5 : 3)));
        $('voiceBar').style.setProperty('--level', Math.min(1, level * 8).toFixed(2));
        frames.push(f);
        if (!speaking) {
          loud = isLoud ? loud + 1 : 0;
          if (frames.length > 6) frames.shift(); // keeps the start of the first word
          if (loud >= (strict ? 3 : 2)) { speaking = true; quiet = 0; onSpeech?.(); }
          return;
        }
        quiet = isLoud ? 0 : quiet + 1;
        if (quiet === 4) onPause?.(collect()); // starts on the words early, in case you've finished
        if (quiet * FRAME >= silence || frames.length * FRAME >= limit) { const a = collect(); reset(); onEnd(a); }
      },
    };
  }

  // ---------- talking back ----------
  // The voices are made on this computer and played by the page, so the microphone can tell them apart from you.
  const VOICES = { af_heart: 'Heart', af_bella: 'Bella', am_michael: 'Michael', am_fenrir: 'Fenrir', bf_emma: 'Emma (British)', bm_george: 'George (British)' };
  let speaker = null, making = new Map(), queue = [], talking = null, round = 0, held = false, out = null;
  let seenRoom = null, seen = new Set(), lastSaid = '';
  function make(text, voice) {
    if (!speaker) {
      speaker = new Worker('/voice/speaker.js', { type: 'module' });
      const fail = (why) => { speaker?.terminate(); speaker = null; for (const m of making.values()) m.reject(new Error("The voices couldn't start: " + why)); making.clear(); };
      speaker.onmessage = ({ data }) => {
        if (data.failed) return fail(data.failed);
        const m = making.get(data.id); making.delete(data.id);
        if (data.error) m?.reject(new Error("Couldn't read that out loud: " + data.error)); else m?.resolve(data);
      };
      speaker.onerror = (e) => fail(e.message || 'unknown error');
      speaker.postMessage({ warm: true });
    }
    if (!text) return null;
    const id = nextId++;
    return new Promise((resolve, reject) => { making.set(id, { resolve, reject }); speaker.postMessage({ id, text, voice, speed: prefs.speed }); });
  }
  const voiceFor = (who) => (VOICES[prefs[who]] ? prefs[who] : DEFAULT[who]);
  function spoken(text) {
    return text.replace(/```[\s\S]*?(```|$)/g, '\nThe code is in the chat.\n')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link')
      .replace(/[`*#>|]/g, '').replace(/^\s*[-•]\s+/gm, '').trim();
  }
  // One sentence at a time, so talking starts quickly.
  function pieces(text) {
    const list = [];
    for (const s of text.split(/(?<=[.!?:])\s+|\n+/)) {
      if (!/[\p{L}\p{N}]/u.test(s)) continue;
      for (const part of s.match(/[\s\S]{1,220}(?=\s|$)|[\s\S]{1,220}/g)) {
        const last = list.length - 1;
        if (last > 0 && (list[last] + part).length < 160) list[last] += ' ' + part.trim(); else list.push(part.trim());
      }
    }
    return list;
  }
  function speak(who, text) {
    const reply = { begun: false };
    for (const part of pieces(spoken(text))) queue.push({ who, text: part, reply });
    ahead();
    if (!talking) play();
  }
  function ahead() { for (const q of queue.slice(0, 2)) if (!q.audio) { q.audio = make(q.text, voiceFor(q.who === 'app' ? 'claude' : q.who)); q.audio.catch(() => {}); } }
  async function play() {
    const mine = round;
    talking = queue.shift() || null;
    if (!talking) { lastSaid = ''; return show(); }
    ahead();
    const item = talking;
    show();
    try {
      const { audio, rate } = await item.audio;
      if (mine !== round) return;
      ahead();
      out ||= new AudioContext();
      if (mode === 'chat' && listener?.speaking) held = true; // never start talking over you
      await (held ? out.suspend() : out.resume());
      if (mine !== round) return;
      const buf = out.createBuffer(1, audio.length, rate); buf.copyToChannel(audio, 0);
      const src = out.createBufferSource(); src.buffer = buf; src.connect(out.destination);
      src.onended = () => { if (mine === round) play(); };
      item.src = src; if (!held) item.reply.begun = true;
      lastSaid = (lastSaid + ' ' + item.text).slice(-600);
      src.start(); show();
    } catch (e) { if (mine === round) { hush(); fault(e); } }
  }
  function hush() {
    round++; queue = [];
    const src = talking?.src; talking = null; lastSaid = '';
    try { src?.stop(); } catch { /* hadn't started */ }
    release(); show();
  }
  // You started talking over them: pause, and carry on only if it turns out you said nothing.
  function hold() { if (talking && !held) { held = true; out?.suspend(); } }
  function release() { if (held) { held = false; if (talking?.src) talking.reply.begun = true; out?.resume(); } }
  const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean);
  function isEcho(text) { // loud speakers can leak their own words back into the microphone
    const words = plain(text), said = ' ' + plain(lastSaid).join(' ') + ' ';
    if (words.length < 3) return false;
    let hits = 0; for (let i = 0; i + 1 < words.length; i++) if (said.includes(` ${words[i]} ${words[i + 1]} `)) hits++;
    return hits / (words.length - 1) > 0.7;
  }
  function blip() { // a soft sound that means "heard you"
    out ||= new AudioContext();
    const o = out.createOscillator(), g = out.createGain(), t = out.currentTime;
    o.frequency.value = 660; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(out.destination); o.start(); o.stop(t + 0.2);
  }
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
      if (m.from === 'you' || m.quiet || m.live || m.request || mode === 'call' || !(prefs.read || mode === 'chat')) continue;
      speak(m.from, m.text.slice(m.said || 0) + (m.choice ? ` ${m.choice.question} ${m.choice.options.map((o) => o.label).join(', or ')}?` : '')); // the start may have been said while it was being written
    }
    show();
  }
  // Something an agent says while it's still working. Only voice chat reads these.
  function midway(d) { if (mode === 'chat' && d.room === current) speak(d.agent, d.text); }

  // ---------- the two ways to talk ----------
  let listener = null, fading, carry = '', early = null, line = null;
  function fault(e) { clearTimeout(fading); $('voiceBar').hidden = false; say(micProblem(e), true); fading = setTimeout(() => { $('voiceBar').classList.remove('error'); show(); }, 9000); }
  function show() {
    const bar = $('voiceBar'), room = rooms.get(current);
    $('talk').textContent = mode === 'talk' ? 'Stop talking' : 'Talk';
    $('talk').setAttribute('aria-pressed', mode === 'talk');
    const on = mode === 'chat' || mode === 'call';
    $('talk').disabled = on;
    $('voiceChat').textContent = on ? 'End voice chat' : 'Voice chat';
    $('voiceChat').setAttribute('aria-pressed', on);
    $('skip').hidden = !talking || held;
    if (bar.classList.contains('error')) return;
    bar.hidden = mode === 'off' && !talking && !pending;
    if (mode === 'call') {
      bar.dataset.state = line?.up ? 'listening' : 'busy';
      if (!line?.up) say('Calling ChatGPT');
      else if (room?.running) say(`On a call with ChatGPT. ${NAMES[room.running.agent]} ${room.running.doing}.`);
      else say('On a call. ChatGPT can hear your voice, so just talk.');
      return;
    }
    bar.dataset.state = talking && !held ? 'speaking' : listener && !pending ? 'listening' : 'busy';
    if (talking && !held) say((talking.who === 'app' ? 'Reading an update' : `${NAMES[talking.who]} is ${talking.reply.begun ? 'talking' : 'about to talk'}`) + (mode === 'chat' && talking.reply.begun ? '. Talk to interrupt.' : ''));
    else if (pending) say(mode === 'chat' ? 'Got it' : 'Writing down what you said');
    else if (!listener) say('Getting voice ready');
    else if (listener.speaking) say('Listening');
    else if (mode === 'talk') say('Listening. Say your message.');
    else if (room?.running) say(`${NAMES[room.running.agent]} ${room.running.doing}. You can still talk, or say "stop".`);
    else say('Listening. Just start talking.');
  }
  // A live call sends your real voice to ChatGPT and plays its voice back. If one can't start, regular voice chat takes over.
  async function startCall() {
    const mine = ++opening, room = current;
    clearTimeout(fading); $('voiceBar').classList.remove('error');
    mode = 'call'; const me = line = { up: false }; show();
    const gone = () => mine !== opening;
    try {
      me.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (gone()) return drop(me);
      const pc = me.pc = new RTCPeerConnection();
      me.sound = new Audio(); me.sound.autoplay = true;
      pc.ontrack = (e) => { me.sound.srcObject = e.streams[0] || new MediaStream([e.track]); me.sound.play().catch(() => {}); };
      pc.addTrack(me.stream.getAudioTracks()[0], me.stream);
      pc.createDataChannel('oai-events');
      await pc.setLocalDescription(await pc.createOffer());
      const { answer } = await call('call', { id: room, offer: pc.localDescription.sdp });
      if (gone()) return drop(me);
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      await new Promise((resolve, reject) => {
        const late = setTimeout(() => reject(new Error("The call couldn't connect.")), 15000);
        const look = () => {
          if (pc.connectionState === 'connected') { clearTimeout(late); resolve(); }
          if (pc.connectionState === 'failed') { clearTimeout(late); reject(new Error("The call couldn't connect.")); if (me.up) callOver({ room, why: 'The connection was lost.' }); }
        };
        pc.onconnectionstatechange = look; look();
      });
      if (gone()) return drop(me);
      me.up = true; me.room = room; show();
    } catch (e) {
      if (gone()) return drop(me);
      const noMic = ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(e.name);
      stop();
      if (noMic) return fault(e);
      start('chat');
      fault(new Error(`A live call couldn't start, so this is regular voice chat. ${e.message}`));
    }
  }
  function drop(l) { l?.stream?.getTracks().forEach((t) => t.stop()); l?.pc?.close(); if (l?.sound) l.sound.srcObject = null; }
  function callOver(d) { if (mode === 'call' && line?.up && d.room === line.room) { stop(); fault(new Error(d.why ? 'The call ended: ' + d.why : 'The call ended.')); } }
  async function start(kind) {
    const mine = ++opening;
    clearTimeout(fading); $('voiceBar').classList.remove('error');
    carry = ''; early = null; mode = kind; show();
    if (kind === 'chat') make(); // gets the voices ready while you start talking
    try {
      const l = makeListener({
        silence: kind === 'chat' ? 0.9 : 2.5, limit: 120,
        onPause: (audio) => { if (kind === 'chat') early = { size: audio.length, text: transcribe(audio) }; early?.text.catch(() => {}); }, over: () => !!talking,
        onSpeech: () => { if (kind === 'chat') hold(); show(); },
        onEnd: (audio) => { if (kind === 'talk') stop(); finish(kind, audio); },
      });
      const opened = await openMic((f) => { if (listener === l) l.push(f); });
      if (mine !== opening) return opened.close();
      mic = opened;
      await engine();
      if (mine !== opening) return;
      listener = l; show();
    } catch (e) { if (mine === opening) { stop(); fault(e); } }
  }
  function stop() {
    opening++; early = null;
    if (line) { drop(line); line = null; if (rooms.has(seenRoom)) call('hangUp', { id: seenRoom }).catch(() => {}); }
    mic?.close(); mic = null; listener = null; mode = 'off'; release();
    $('voiceBar').style.setProperty('--level', 0);
    show();
  }
  // "Claude, what do you think?" goes to just Claude. Speech to text often hears Claude as Cloud.
  function named(text) {
    const m = /^(?:(?:hey|hi|ok|okay|so|and),? )?(claude?|cloud(?=,)|chat ?gpt)\b/i.exec(text);
    return m && (/^c(laud|loud)/i.test(m[1]) ? 'claude' : 'chatgpt');
  }
  async function finish(kind, audio) {
    const room = current, who = to;
    pending++; show();
    try {
      // If nothing was said after the pause, the early words are the whole message.
      const head = early; early = null;
      let text = await (kind === 'chat' && head && audio.length - head.size <= 9600 ? head.text : transcribe(audio));
      if (kind === 'chat' && mode === 'chat' && room === current) {
        // You paused to think and then went on, so wait for the rest and send it as one message.
        carry = (carry + ' ' + text).trim();
        if (listener?.speaking || pending > 1) return;
        text = carry; carry = '';
      }
      if (!/[\p{L}\p{N}]/u.test(text)) { if (kind === 'talk') throw new Error("I didn't catch that. Try again."); return release(); }
      if (kind === 'talk') {
        if (room !== current) return;
        const box = $('msg'); box.value = (box.value.trim() ? box.value.trimEnd() + ' ' : '') + text; box.focus();
      } else if (mode !== 'chat' || room !== current) return; // ended before it was sent
      else if (talking && isEcho(text)) return release();
      else if (/^(please )?stop( (both|it|now|please|working|talking))?[.!]*$/i.test(text)) { hush(); if (rooms.get(room)?.running) await call('stop', { id: room }); }
      else {
        if (talking?.reply.begun) hush(); else release(); // something new they haven't started saying can still be heard
        blip();
        const busy = rooms.get(room)?.running;
        await call('send', { id: room, text, to: named(text) || who, voice: true });
        if (busy && mode === 'chat') speak(busy.agent, "Got it. We'll pick that up as soon as this step is done.");
      }
    } catch (e) { release(); fault(e); } finally { pending--; show(); }
  }
  $('talk').onclick = () => {
    if (mode !== 'talk') { if (talking) hush(); return start('talk'); }
    const audio = listener?.take();
    stop();
    if (audio) finish('talk', audio);
  };
  $('voiceChat').onclick = () => { if (mode === 'call') stop(); else if (mode === 'chat') { stop(); if (!prefs.read) hush(); } else { if (mode === 'talk') stop(); if (talking) hush(); if (prefs.live && agents.chatgpt?.state === 'ready') startCall(); else start('chat'); } };
  $('skip').onclick = hush;

  // ---------- settings ----------
  function fill() {
    for (const who of ['claude', 'chatgpt']) {
      const s = $(who + 'Voice');
      s.replaceChildren(...Object.entries(VOICES).map(([id, name]) => { const o = el('option', '', name); o.value = id; return o; }));
      s.value = voiceFor(who);
    }
    $('readAloud').checked = prefs.read; $('liveCall').checked = prefs.live; $('speed').value = prefs.speed; $('speedOut').textContent = prefs.speed + 'x';
  }
  let timer;
  const keep = () => { clearTimeout(timer); timer = setTimeout(() => call('settings', { voice: prefs }).catch(showError), 250); };
  const sample = (who) => { hush(); speak(who, `Hi, this is how ${NAMES[who]} sounds.`); };
  $('readAloud').onchange = (e) => { prefs.read = e.target.checked; if (!prefs.read && mode !== 'chat') hush(); keep(); };
  $('liveCall').onchange = (e) => { prefs.live = e.target.checked; keep(); };
  for (const who of ['claude', 'chatgpt']) $(who + 'Voice').onchange = (e) => {
    prefs[who] = e.target.value; keep(); sample(who);
  };
  $('speed').oninput = (e) => { prefs.speed = +e.target.value; $('speedOut').textContent = prefs.speed + 'x'; keep(); };
  $('speed').onchange = () => sample('claude');
  window.voice = { on: () => mode !== 'off' || prefs.read, update: heard, midway, callOver, load: (v) => { prefs = { ...DEFAULT, ...v }; fill(); } };
  show();
})();
