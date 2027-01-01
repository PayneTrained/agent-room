// Turns text into a natural voice on this computer. Nothing is sent over the internet.
import { KokoroTTS, env } from './lib/talk.js';
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/voice/models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = '/voice/lib/';
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(6, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
const ready = KokoroTTS.from_pretrained('kokoro', { dtype: 'q8', device: 'wasm' });
ready.catch((e) => postMessage({ failed: String(e?.message || e) }));
let queue = ready.catch(() => {});
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const tts = await ready;
      const out = await tts.generate(data.warm ? 'Hi.' : data.text, { voice: data.voice || 'af_heart', speed: data.speed || 1 });
      if (!data.warm) postMessage({ id: data.id, audio: out.audio, rate: out.sampling_rate }, [out.audio.buffer]);
    } catch (e) { if (!data.warm) postMessage({ id: data.id, error: String(e?.message || e) }); }
  });
};
