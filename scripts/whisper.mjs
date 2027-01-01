/** Builds src/ai/speech/vendor/whisper.js: the thread Whisper runs on, with Transformers.js inside, as one file. The model and ONNX Runtime's WebAssembly are not in it: they are downloaded when they are first needed. */
import { readFileSync, writeFileSync } from 'node:fs';
import { build } from 'vite';
process.chdir(new URL('..', import.meta.url).pathname);
/** ONNX Runtime points at its WebAssembly beside itself, which a bundler would copy in: 70 MB of it. */
const outside = () => [
  {
    name: 'wasm-outside',
    enforce: 'pre',
    transform: (code, id) =>
      /onnxruntime-web|transformers/.test(id)
        ? {
            code: code.replace(
              /new URL\(("[^"]*\.(?:wasm|mjs)"|'[^']*\.(?:wasm|mjs)'),\s*import\.meta\.url\)/g,
              'new URL($1, "https://unset.invalid/")',
            ),
            map: null,
          }
        : null,
  },
];
await build({
  configFile: false,
  logLevel: 'warn',
  worker: { format: 'es', plugins: outside },
  build: {
    target: 'es2022',
    outDir: 'src/ai/speech/vendor',
    emptyOutDir: false,
    copyPublicDir: false,
    minify: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 9000,
    lib: { entry: 'src/ai/speech/whisper/client.ts', formats: ['es'], fileName: () => 'whisper.js' },
  },
});
const { version } = JSON.parse(readFileSync('node_modules/@huggingface/transformers/package.json', 'utf8'));
const ort = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8')).version;
const f = 'src/ai/speech/vendor/whisper.js';
const s = readFileSync(f, 'utf8');
writeFileSync(
  f,
  `/* Transformers.js ${version} (Apache-2.0, Hugging Face), ONNX Runtime Web ${ort} (MIT, Microsoft). See README.md here. */\nexport const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort}/dist/';\n${s}`,
);
writeFileSync(
  'src/ai/speech/vendor/whisper.d.ts',
  "/** Where ONNX Runtime's WebAssembly comes from unless told otherwise. */ export declare const RUNTIME: string;\nexport declare const start: () => Worker;\n",
);
