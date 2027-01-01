// Puts the speech engine, speech model and updater into app/. Every model file must match its fingerprint.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const HF = 'https://huggingface.co/onnx-community/';
const MODELS = { 'whisper-base.en': [HF + 'whisper-base.en/resolve/51eefc0af78b103839eda9e7e4f4186acc6517fe/', {
  'config.json': 'c8a0de5ed8a083565a4319db29d0c210fda35b4d6076c2d711cae53ae00f3cb1',
  'generation_config.json': '3479b1f44a07e41db799e22599222fee5816738036def94a39841cb9cdbb4120',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0',
  'tokenizer_config.json': '93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c',
  'onnx/decoder_model_merged_quantized.onnx': 'dd4761a3f7add26afda3512abff4706920404c2517e85a9f2ff090b0c0987909',
  'onnx/encoder_model_quantized.onnx': '6e8001198c490bbae018c0044f630c2915efb826bad957006ce36152d0ab2a10',
  }],
  kokoro: [HF + 'Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/', {
    'config.json': 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
    'onnx/model_quantized.onnx': 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
    'tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
    'tokenizer_config.json': 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
    'voices/af_bella.bin': 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
    'voices/af_heart.bin': 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
    'voices/am_fenrir.bin': 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43',
    'voices/am_michael.bin': '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
    'voices/bf_emma.bin': '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
    'voices/bm_george.bin': 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
  }],
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
await Promise.all(Object.entries(MODELS).flatMap(([model, [from, files]]) => Object.entries(files).map(async ([name, want]) => {
  const file = `app/voice/models/${model}/${name}`;
  if (existsSync(file) && sha(readFileSync(file)) === want) return;
  const res = await fetch(from + name);
  if (!res.ok) throw new Error(`${name}: download error ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha(data) !== want) throw new Error(`${name}: wrong fingerprint`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
})));
const common = { bundle: true, minify: true, legalComments: 'none' };
await build({ ...common, stdin: { contents: "export { env, pipeline } from '@huggingface/transformers';", resolveDir: '.' }, format: 'esm', platform: 'browser', conditions: ['browser'], alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' }, outfile: 'app/voice/lib/speech.js' });
// The voice library fetches its voices from the web. Here they come from the app itself.
const WEB = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/';
await build({
  ...common, stdin: { contents: "export { KokoroTTS } from 'kokoro-js'; export { env } from '@huggingface/transformers';", resolveDir: '.' }, format: 'esm', platform: 'browser', outfile: 'app/voice/lib/talk.js',
  alias: { '@huggingface/transformers': resolve('node_modules/@huggingface/transformers/dist/transformers.web.js'), 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' },
  plugins: [{ name: 'local-voices', setup(b) {
    b.onResolve({ filter: /^(path|fs\/promises)$/ }, (a) => ({ path: a.path, namespace: 'empty' }));
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'export default {}' }));
    b.onLoad({ filter: /kokoro-js[\\/]dist[\\/]kokoro\.js$/ }, (a) => {
      const s = readFileSync(a.path, 'utf8');
      if (s.split(WEB).length !== 2) throw new Error('kokoro-js changed where it gets its voices');
      return { contents: s.replace(WEB, '/voice/models/kokoro/voices/'), loader: 'js' };
    });
  } }],
});
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync('node_modules/onnxruntime-web/dist/' + f, 'app/voice/lib/' + f);
await build({ ...common, stdin: { contents: "module.exports = require('electron-updater').autoUpdater;", resolveDir: '.' }, format: 'cjs', platform: 'node', external: ['electron'], outfile: 'app/updater-lib.js' });
console.log('App files are ready.');
