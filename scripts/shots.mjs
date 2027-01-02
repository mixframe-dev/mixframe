/**
 * Takes the website's pictures from the app itself, so they always show how it looks now.
 *   npm run make:shots                       builds the demo, and renews docs/public/shots
 *   node scripts/shots.mjs <app> <folder>    of an app that is built already; scripts/site.mjs does this with DOCS_SHOTS=true
 * Everything shown is the editor at work on the sample film or the downloadable poster. Only the answer in the assistant's picture comes
 * from a script, because there is no model to ask; the edit it makes is a real one.
 */
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let [app, out] = process.argv.slice(2).map((p) => resolve(p));
const own = !app;
if (own) {
  app = join(tmpdir(), 'editor-shots-app');
  out = join(ROOT, 'docs/public/shots');
  await build({ configFile: join(ROOT, 'vite.config.ts'), logLevel: 'error', build: { outDir: app } });
}
mkdirSync(out, { recursive: true });

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
};
const server = createServer((request, response) => {
  const path = join(
    app,
    decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html'),
  );
  if (!path.startsWith(app) || !existsSync(path)) {
    response.writeHead(404).end();
    return;
  }
  const { size } = statSync(path);
  const [, from, to] = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? '') ?? [];
  const start = Number(from ?? 0);
  const end = to ? Math.min(Number(to), size - 1) : size - 1;
  response.writeHead(from ? 206 : 200, {
    'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
    'content-length': end - start + 1,
    'accept-ranges': 'bytes',
    ...(from ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
  });
  createReadStream(path, { start, end }).pipe(response);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));

/** Chrome where it is installed, or the browser Playwright brings. Without a graphics card it draws in software. */
const args = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args }));
let failed = null;
try {
  const problems = [];
  let page;
  let session;
  const write = (name, data) => {
    writeFileSync(join(out, `${name}.webp`), Buffer.from(data, 'base64'));
    console.log(`${name}.webp  ${Math.round((data.length * 0.75) / 1000)} kB`);
  };
  /** The window as it is, once nothing is being drawn any more. */
  const shot = async (name) => {
    let last = '';
    let same = 0;
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(700);
      const { data } = await session.send('Page.captureScreenshot', {
        format: 'webp',
        quality: 78,
        clip: { ...page.viewportSize(), x: 0, y: 0, scale: 2 },
      });
      same = data === last ? same + 1 : 0;
      if (same > 2) {
        break;
      }
      last = data;
    }
    write(name, last);
  };
  /** The finished picture, as an export has it. */
  const frame = async (name) =>
    write(
      name,
      await page.evaluate(async () => {
        const { block, scene } = window.suite.editor.engine;
        const blob = await block.export(scene.getCurrentPage(), { mimeType: 'image/png' });
        const picture = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(picture.width, picture.height);
        canvas.getContext('2d').drawImage(picture, 0, 0);
        const bytes = new Uint8Array(
          await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })).arrayBuffer(),
        );
        return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
      }),
    );
  const open = async (id, starter, level = 'default', [width, height] = [1440, 900]) => {
    // A window of its own: the last one would come back to its project.
    await page?.context().close();
    page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    });
    page.setDefaultTimeout(45_000);
    page.on('pageerror', (e) => problems.push(e.message));
    session = await page.context().newCDPSession(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/?app=${id}`);
    await page.locator('.launch h1').waitFor();
    await page.evaluate(
      async ([starter, level]) => {
        const editor = window.editor ?? window.suite.editor;
        window.suite ??= { editor };
        const { home } = editor;
        if (starter) await home.begin(home.options.starters.find((s) => s.id === starter));
        editor.ui.setPreset(level);
      },
      [starter, level],
    );
  };
  const run = (name, input) =>
    page.evaluate(([name, input]) => window.suite.editor.commands.run(name, input), [name, input]);
  const at = (time) =>
    page.evaluate((time) => {
      const { block, scene } = window.suite.editor.engine;
      block.setPlaybackTime(scene.getCurrentPage(), time);
    }, time);
  /** Finds a clip by name, and selects it if asked. */
  const clip = (name, select = false) =>
    page.evaluate(
      ([name, select]) => {
        const { block, scene, store } = window.suite.editor.engine;
        const all = block.getChildren(scene.getCurrentPage()).flatMap((t) => [t, ...block.getChildren(t)]);
        const id = all.find(
          (c) =>
            block.getName(c) === name ||
            (block.getType(c).endsWith('/text') && block.getString(c, 'text/text') === name),
        );
        store.select(select ? [id] : []);
        return id;
      },
      [name, select],
    );
  const press = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const LOG = 4.4;

  // Product pages and suite switcher. Open the same PSD visitors download.
  await open('image', null, 'advanced');
  await page.route('**/Pace.psd', (route) =>
    route.fulfill({ path: join(ROOT, 'docs/public/studio/Pace.psd') }),
  );
  await page.evaluate(async () => {
    const {
      actions,
      ui,
      engine: { block, scene },
    } = window.suite.editor;
    const file = new File([await (await fetch('/Pace.psd')).blob()], 'Pace.psd');
    await actions.run('psd.open', file);
    ui.setPreset('advanced');
    if (block.getChildren(scene.getCurrentPage()).length !== 5)
      throw new Error('Expected five poster layers');
  });
  await shot('image-pro');

  // Export each layer from the opened document so the interactive poster stays in sync.
  const poster = {
    'Lilac paper': 'pace-paper',
    'Pace lettering': 'pace-type',
    'Ground shadow': 'pace-shadow',
    'Tangerine runner': 'pace',
    'Edition and trim': 'pace-edition',
  };
  for (const [name, file] of Object.entries(poster)) {
    await page.evaluate((name) => {
      const { block, scene } = window.suite.editor.engine;
      const layers = block.getChildren(scene.getCurrentPage());
      if (!layers.some((id) => block.getName(id) === name)) throw new Error('Missing poster layer ' + name);
      for (const id of layers) block.setVisible(id, block.getName(id) === name);
    }, name);
    await frame(file);
  }

  await open('video', 'sample', 'advanced');
  await at(LOG);
  await page.locator('b[title="The hills"]').first().dblclick();
  await page.mouse.move(0, 0);
  await shot('video-pro');

  // --- the image editor ---
  await open('image', 'sprite-fright', 'advanced', [1280, 800]);
  await frame('photo-before');
  await page.evaluate(() => {
    const { block: B, scene } = window.suite.editor.engine;
    const sheet = scene.getCurrentPage();
    const [picture] = B.getChildren(sheet);
    B.appendEffect(picture, B.createEffect('vignette', true));
  });
  await frame('photo-after');
  await page.evaluate(() => {
    const { block: B, scene, store } = window.suite.editor.engine;
    const sheet = scene.getCurrentPage();
    const [picture] = B.getChildren(sheet);
    const title = B.create('text', true);
    B.replaceText(title, 'The kids are not alright');
    B.appendChild(sheet, title);
    B.setTextFontSize(title, 74);
    B.setTextFontWeight(title, 'bold');
    B.setTextColor(title, { r: 1, g: 1, b: 1, a: 1 });
    B.setWidthMode(title, 'Auto');
    B.setHeightMode(title, 'Auto');
    B.setPosition(title, 60, 540);
    store.select([picture]);
  });
  await shot('retouch');
  // --- the video editor ---
  await open('video', 'sample');
  await at(LOG);
  await shot('cut');
  const log = await clip('The log');
  await frame('ask-before');
  /** Takes everything off the shot again. */
  const plain = () =>
    page.evaluate((id) => {
      const { block } = window.suite.editor.engine;
      block.getEffects(id).forEach(() => block.removeEffect(id, 0));
    }, log);
  await run('color.correct', { clips: [log], values: { temperature: 0.45, exposure: 0.12, vibrance: 0.2 } });
  await frame('ask-warm');
  await plain();
  await run('color.correct', {
    clips: [log],
    values: {
      temperature: -0.75,
      exposure: -1.2,
      saturation: -0.35,
      contrast: 0.15,
      'gain/x': -0.18,
      'gain/y': -0.3,
    },
  });
  await run('clip.effect', { clip: log, effect: 'edge-vignette' });
  await frame('ask-night');
  await plain();
  await run('color.correct', { clips: [log], values: { saturation: -1, contrast: 0.25, exposure: 0.25 } });
  await run('clip.effect', { clip: log, effect: 'grain' });
  await frame('ask-film');
  await plain();
  const caption = async () => {
    const words = 'Is this thing safe to cross?'.split(' ');
    await run('caption.add', {
      cues: [
        {
          text: words.join(' '),
          start: 3.6,
          end: 7.6,
          words: words.map((text, i) => ({ text, start: 2.6 + i * 0.4, end: 3 + i * 0.4 })),
        },
      ],
    });
    await run('caption.style', { style: 'punch' });
  };
  await caption();
  await frame('ask-captions');

  // --- the same editor, dressed for somebody's product ---
  const dress = (theme) => page.evaluate((theme) => window.suite.editor.ui.setTheme(theme), theme);
  await open('video', 'sample');
  await at(LOG);
  await dress('light');
  await shot('sdk-light');
  await dress({ mode: 'dark', accent: '#ff7a45', background: '#1b1512', radius: 6 });
  await shot('sdk-brand');
  await open('video', 'sample', 'minimal');
  await at(LOG);
  await shot('sdk-simple');

  // --- captions and templates ---
  /** Small windows, for pictures that stand beside a text. */
  const SMALL = [1160, 725];
  await open('video', 'sample', 'default', SMALL);
  await at(LOG);
  await caption();
  await press('Captions');
  await shot('captions');
  await open('video', 'sample', 'default', SMALL);
  await at(1);
  await press('Templates');
  await shot('templates');

  // --- with models ---
  const connect = () =>
    page.evaluate(() => {
      const { providers } = window.suite.editor;
      const run = async () => ({ outputs: [] });
      for (const [type, label] of [
        ['text-to-video', 'Video'],
        ['text-to-image', 'Image'],
        ['text-to-speech', 'Voice'],
        ['text-to-music', 'Music'],
      ]) {
        providers.register(type, { id: type, label, run });
      }
    });
  await open('video', 'sample');
  await at(LOG);
  const warm = await clip('The log');
  await page.evaluate((clip) => {
    const { providers } = window.suite.editor;
    const answers = [
      {
        text: '',
        toolCalls: [
          {
            id: 'one',
            name: 'run_commands',
            input: {
              note: 'Warm up the forest',
              steps: [
                {
                  command: 'color.correct',
                  params: { clips: [clip], values: { temperature: 0.45, exposure: 0.12, vibrance: 0.2 } },
                },
              ],
            },
          },
        ],
      },
      { text: 'The forest shot is warmer now, and a touch brighter so the shadows hold.', toolCalls: [] },
    ];
    providers.register('llm', {
      id: 'assistant',
      label: 'Assistant',
      run: async (_, { text }) => {
        const next = answers.shift() ?? { text: '', toolCalls: [] };
        text?.(next.text);
        return next;
      },
    });
  }, warm);
  await connect();
  await press('Assistant');
  await page.getByPlaceholder('Describe an edit').fill('Make the forest warmer');
  await page.getByPlaceholder('Describe an edit').press('Enter');
  await page.getByText('The forest shot is warmer now').waitFor();
  await shot('assistant');

  await open('video', 'sample', 'default', SMALL);
  await at(LOG);
  await connect();
  await press('Generate');
  await shot('generate');

  // --- color ---
  await open('video', 'sample', 'advanced');
  await at(LOG);
  await run('color.correct', {
    clips: [await clip('The log', true)],
    values: { temperature: 0.3, contrast: 0.2, saturation: 0.1 },
  });
  await press('Inspector');
  await page.locator('.panel.right').getByText('Color', { exact: true }).first().click();
  await shot('grade');

  if (problems.length) {
    throw new Error(`The app reported errors: ${problems.join('; ')}`);
  }
} catch (e) {
  failed = e;
} finally {
  await browser.close();
  server.close();
  if (own) {
    rmSync(app, { recursive: true, force: true });
  }
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
