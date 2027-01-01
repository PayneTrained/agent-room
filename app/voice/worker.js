// Turns speech into text on this computer. Nothing is sent over the internet.
import { env, pipeline } from './lib/speech.js';
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/voice/models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = '/voice/lib/';
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) >> 1)) : 1;
const ready = pipeline('automatic-speech-recognition', 'whisper-base.en', { dtype: 'q8', device: 'wasm' });
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ failed: String(e?.message || e) }));
let queue = ready;
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const asr = await ready;
      const out = await asr(data.audio, data.audio.length > 29 * 16000 ? { chunk_length_s: 30, stride_length_s: 5 } : {});
      postMessage({ id: data.id, text: out.text });
    } catch (e) { postMessage({ id: data.id, error: String(e?.message || e) }); }
  });
};
