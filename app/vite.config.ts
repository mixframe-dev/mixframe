import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
// @ts-ignore plain JavaScript
import { lean } from '../scripts/lean.mjs';
import pkg from '../package.json' with { type: 'json' };

/** Builds the page of the app. */
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [vue(), lean],
  define: { __VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5180, strictPort: true, fs: { allow: ['..'] } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 4000 },
});
