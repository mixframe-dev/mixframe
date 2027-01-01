/** Serves the page with both engines and opens it in Chrome. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

export async function open() {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const sdk = `${root}node_modules/@cesdk/engine/`;
  if (!existsSync(sdk)) {
    throw new Error('Install the other engine first: npm install --prefix test/reference');
  }
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'error',
    plugins: [vue()],
    define: { __VERSION__: '"0"' },
    publicDir: false,
    optimizeDeps: { exclude: ['@cesdk/engine'] },
    server: { port: 5350, host: '127.0.0.1', hmr: false, fs: { allow: ['../..'] } },
  });
  await server.listen();
  const browser = await chromium.launch({
    channel: process.env.CHANNEL ?? 'chrome',
    args: [
      '--no-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(180000);
  if (process.env.LOUD) {
    page.on('console', (m) => /error|warn/.test(m.type()) && console.log(m.text().slice(0, 600)));
  }
  await page.route('**/assets/**', (r) =>
    r.fulfill({ path: sdk + new URL(r.request().url()).pathname.slice(1) }),
  );
  // Only this computer: nothing is sent to anyone.
  await page.route(
    (u) => u.protocol.startsWith('http') && u.hostname !== '127.0.0.1',
    (r) => r.abort(),
  );
  await page.goto('http://127.0.0.1:5350/');
  await page.waitForFunction(() => window.run);
  return {
    page,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}
