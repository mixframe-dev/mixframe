import vue from '@vitejs/plugin-vue';
import { existsSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
// @ts-ignore plain JavaScript
import { lean } from './scripts/lean.mjs';
import pkg from './package.json' with { type: 'json' };

const { AI_BASE_URL, AI_API_KEY, AI_MODELS } = process.env;

/** Stands in for the route your own server would have: it adds the key and forwards the request. */
const aiRoute: Plugin = {
  name: 'ai-route',
  async configureServer(server) {
    if (!AI_BASE_URL) {
      return;
    }
    if (!AI_MODELS) {
      throw new Error(`Set AI_MODELS too, such as '{"chat":"my-model","image":"my-image-model"}'`);
    }
    const { openaiProxy, toNode } = (await server.ssrLoadModule(
      new URL('./src/server.entry.ts', import.meta.url).pathname,
    )) as typeof import('./src/server.entry');
    const handle = toNode(
      openaiProxy({
        basePath: '/api/ai',
        authorize: () => ({ id: 'developer' }),
        upstream: {
          baseURL: AI_BASE_URL,
          ...(AI_API_KEY ? { apiKey: AI_API_KEY } : {}),
          models: JSON.parse(AI_MODELS),
        },
      }),
    );
    server.middlewares.use((req, res, next) => {
      if (req.url?.startsWith('/api/ai/')) {
        void handle(req, res);
      } else {
        next();
      }
    });
  },
};

/** Runs the demo. The library itself is built by scripts/build.mjs. */
export default defineConfig(({ command }) => ({
  root: 'demo',
  base: './',
  plugins: [vue(), lean, aiRoute],
  resolve: {
    alias: [{ find: /^@mixframe\/sdk$/, replacement: new URL('./src/index.ts', import.meta.url).pathname }],
  },
  define: {
    __VERSION__: JSON.stringify(pkg.version),
    // The film is too big for the repository; without it the demo starts with nothing to open.
    __FILM__: JSON.stringify(existsSync(new URL('./demo/public/sprite-fright-1.webm', import.meta.url))),
    __AI__: JSON.stringify(command === 'serve' && !!AI_BASE_URL),
  },
  server: { port: 5173, fs: { allow: ['..'] } },
  build: { outDir: '../demo-dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 4000 },
}));
