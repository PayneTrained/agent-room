// Puts the speech engine, speech model and updater into app/. Every model file must match its fingerprint.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const MODEL = 'https://huggingface.co/onnx-community/whisper-base.en/resolve/51eefc0af78b103839eda9e7e4f4186acc6517fe/';
const FILES = {
  'config.json': 'c8a0de5ed8a083565a4319db29d0c210fda35b4d6076c2d711cae53ae00f3cb1',
  'generation_config.json': '3479b1f44a07e41db799e22599222fee5816738036def94a39841cb9cdbb4120',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0',
  'tokenizer_config.json': '93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c',
  'onnx/decoder_model_merged_quantized.onnx': 'dd4761a3f7add26afda3512abff4706920404c2517e85a9f2ff090b0c0987909',
  'onnx/encoder_model_quantized.onnx': '6e8001198c490bbae018c0044f630c2915efb826bad957006ce36152d0ab2a10',
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
await Promise.all(Object.entries(FILES).map(async ([name, want]) => {
  const file = 'app/voice/models/whisper-base.en/' + name;
  if (existsSync(file) && sha(readFileSync(file)) === want) return;
  const res = await fetch(MODEL + name);
  if (!res.ok) throw new Error(`${name}: download error ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha(data) !== want) throw new Error(`${name}: wrong fingerprint`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}));
const common = { bundle: true, minify: true, legalComments: 'none' };
await build({ ...common, stdin: { contents: "export { env, pipeline } from '@huggingface/transformers';", resolveDir: '.' }, format: 'esm', platform: 'browser', conditions: ['browser'], alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' }, outfile: 'app/voice/lib/speech.js' });
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync('node_modules/onnxruntime-web/dist/' + f, 'app/voice/lib/' + f);
await build({ ...common, stdin: { contents: "module.exports = require('electron-updater').autoUpdater;", resolveDir: '.' }, format: 'cjs', platform: 'node', external: ['electron'], outfile: 'app/updater-lib.js' });
console.log('App files are ready.');
