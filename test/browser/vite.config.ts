import { cpSync } from 'node:fs';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';
import pkg from '../../package.json' with { type: 'json' };
// @ts-ignore plain JavaScript
import { lean } from '../../scripts/lean.mjs';

const at = (path: string): string => new URL(path, import.meta.url).pathname;

/** The tests also open the demo, so its files are there too. */
const demoFiles: Plugin = {
  name: 'demo-files',
  closeBundle() {
    cpSync(at('../../demo/public'), at('./dist'), { recursive: true });
  },
};

/** Builds the page that the browser tests drive. */
export default defineConfig({
  root: at('./page'),
  base: './',
  plugins: [vue(), lean, demoFiles],
  resolve: { alias: [{ find: /^@mixframe\/sdk$/, replacement: at('../../src/index.ts') }] },
  define: { __VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: at('./dist'),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: [at('./page/index.html'), at('./page/image/index.html'), at('./page/suite/index.html')],
    },
  },
});
