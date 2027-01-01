/** Builds dist/: ES modules that leave dependencies to your bundler, one self-contained file, and types. */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import vue from '@vitejs/plugin-vue';
import { build } from 'vite';
import { lean } from './lean.mjs';

process.chdir(new URL('..', import.meta.url).pathname);
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
await import('./agent-api.mjs');
rmSync('dist', { recursive: true, force: true });
/** The packages that Node needs in place of a browser are up to whoever installs this. */
const installed = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies)];
const external = (id) => installed.some((d) => id === d || id.startsWith(`${d}/`));
const aside = (id) => /vendor\/(zonos|whisper)\.js$|clips\.generated(\.ts)?$/.test(id);
const beside = (to) => (id) =>
  /zonos\.js$/.test(id)
    ? `${to}mixframe.speech.js`
    : /whisper\.js$/.test(id)
      ? `${to}mixframe.whisper.js`
      : /clips\.generated/.test(id)
        ? `${to}mixframe.voices.js`
        : id;
/** The AI SDK stays out of the self-contained file until a model is used. */
const models = (id) => /\/aikit(\.ts)?$/.test(id);
const base = { configFile: false, logLevel: 'warn', plugins: [vue(), lean] };
const define = { __VERSION__: JSON.stringify(pkg.version) };
await build({
  ...base,
  define,
  build: {
    target: 'es2022',
    emptyOutDir: false,
    minify: false,
    sourcemap: true,
    lib: {
      entry: {
        index: 'src/index.ts',
        image: 'src/image.entry.ts',
        suite: 'src/suite.entry.ts',
        engine: 'src/engine.entry.ts',
        agent: 'src/agent.entry.ts',
        inference: 'src/inference.entry.ts',
        element: 'src/element.ts',
        vue: 'src/vue.ts',
        testing: 'src/testing/index.ts',
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: (id) => external(id) || aside(id),
      output: { chunkFileNames: 'chunks/[name]-[hash].js', paths: beside('./') },
    },
  },
});
await build({
  ...base,
  define: {
    ...define,
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  build: {
    target: 'es2022',
    emptyOutDir: false,
    minify: true,
    sourcemap: false,
    chunkSizeWarningLimit: 9000,
    lib: { entry: 'src/standalone.ts', formats: ['es'], fileName: () => 'mixframe.standalone.js' },
    rollupOptions: {
      external: (id) => aside(id) || models(id),
      output: {
        codeSplitting: false,
        paths: (id) => (models(id) ? './mixframe.models.js' : beside('./')(id)),
      },
    },
  },
});
await build({
  ...base,
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    target: 'es2022',
    emptyOutDir: false,
    minify: true,
    sourcemap: false,
    chunkSizeWarningLimit: 9000,
    lib: {
      entry: 'src/ai/services/vercel-packages.ts',
      formats: ['es'],
      fileName: () => 'mixframe.models.js',
    },
    rollupOptions: { output: { codeSplitting: false } },
  },
});
// These two are loaded only when someone speaks, and shared by every build.
cpSync('src/ai/speech/vendor/zonos.js', 'dist/mixframe.speech.js');
cpSync('src/ai/speech/vendor/whisper.js', 'dist/mixframe.whisper.js');
writeFileSync('dist/mixframe.voices.js', readFileSync('src/ai/voices/clips.generated.ts', 'utf8'));
// Node: the server glue has no dependencies at all; the command line carries the engine.
await build({
  ...base,
  define,
  ssr: { noExternal: [] },
  build: {
    target: 'node20',
    emptyOutDir: false,
    minify: false,
    sourcemap: false,
    ssr: true,
    lib: {
      entry: {
        server: 'src/server.entry.ts',
        node: 'src/node/index.ts',
        'render-worker': 'src/server/render/node-worker.ts',
        cli: 'src/cli.ts',
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: (id) => external(id) || id.startsWith('node:'),
      output: {
        chunkFileNames: 'chunks/node-[name]-[hash].js',
        entryFileNames: '[name].js',
        banner: (c) => (c.name === 'cli' && c.isEntry ? '#!/usr/bin/env node' : ''),
      },
    },
  },
});
chmodSync('dist/cli.js', 0o755);
execFileSync('npx', ['vue-tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
for (const f of [
  'index',
  'image',
  'suite',
  'engine',
  'vue',
  'element',
  'agent',
  'inference',
  'server',
  'node',
  'testing',
  'cli',
  'mixframe.standalone',
]) {
  console.log(`dist/${f}.js  ${(statSync(`dist/${f}.js`).size / 1024).toFixed(0)} KB`);
}
