/** Drives the demo in a real browser: `npm run test:browser` (needs Chrome and ffprobe). */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { connected } from './connected.test.mjs';
import { craft } from './craft.test.mjs';
import { handoff } from './handoff.test.mjs';
import { presets } from './ui.test.mjs';
import { parity } from './parity.test.mjs';
import { gaps } from './gaps.test.mjs';
import { start } from './start.test.mjs';
import { home } from './home.test.mjs';
import { dialogue } from './dialogue.test.mjs';
import { vector } from './vector.test.mjs';
import { listening } from './listening.test.mjs';
import { reported } from './reported.test.mjs';
import { effects } from './effects.test.mjs';
import { shaders } from './shaders.test.mjs';
import { rows } from './rows.test.mjs';
import { more } from './more.test.mjs';
import { reuse } from './reuse.test.mjs';
import { theme } from './theme.test.mjs';
import { tools } from './tools.test.mjs';
import { selecting } from './select.test.mjs';
import { perspective } from './perspective.test.mjs';
import { pro } from './pro.test.mjs';
import { image } from './image.test.mjs';
import { suite } from './suite.test.mjs';
import { phone } from './phone.test.mjs';

const URL_ = process.env.EDITOR_URL ?? 'http://127.0.0.1:5199/';
const shots = process.env.SHOTS;
const out = mkdtempSync(join(tmpdir(), 'editor-'));
let server;
if (!process.env.EDITOR_URL) {
  execFileSync('npx', ['vite', 'build', '--config', 'test/browser/vite.config.ts', '--logLevel', 'error'], {
    stdio: 'inherit',
  });
  server = spawn(
    'npx',
    [
      'vite',
      'preview',
      '--config',
      'test/browser/vite.config.ts',
      '--host',
      '127.0.0.1',
      '--port',
      '5199',
      '--strictPort',
    ],
    { stdio: 'ignore', detached: true },
  );
  for (
    let i = 0;
    i < 80 &&
    !(await fetch(URL_).then(
      (r) => r.ok,
      () => false,
    ));
    i++
  ) {
    await new Promise((r) => setTimeout(r, 250));
  }
}
const browser = await chromium.launch({
  channel: process.env.CHANNEL ?? 'chrome',
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
});
const errors = [];
let page;
let failed = 0;
let active;
/** The demo's font comes from a public server, which a test machine may not reach. */
const font = new URL(
  '../../node_modules/@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2',
  import.meta.url,
).pathname;
const watch = (p) => {
  active = p;
  void p.route('https://huggingface.co/**', (r) =>
    r.fulfill({ status: 200, body: '', headers: { 'access-control-allow-origin': '*' } }),
  );
  void p.route('https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@*/**', (r) =>
    r.fulfill({ path: font, contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' } }),
  );
  p.on('pageerror', (e) => errors.push(e.stack));
  p.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
    }
  });
};
/** Advanced has every control in reach, so the tests of what the controls do run there; `ui.test.mjs` checks the presets. */
async function open(query = '') {
  if (!query.includes('home') && !query.includes('ui=')) {
    query = `?ui=advanced&side=design&media=library${query.replace('?', '&')}`;
  }
  if (!/[?&](empty|sample|home)\b/.test(query)) {
    query += '&sample=launch';
  }
  await page?.close();
  page = await browser.newPage({
    reducedMotion: 'reduce',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  watch(page);
  await page.goto(URL_ + query);
  await page.waitForFunction('window.editor?.engine', null, { timeout: 60000 });
  await page.evaluate(() => {
    window.B = editor.engine.block;
    window.S = editor.engine.scene;
    window.E = editor.edits;
    window.engine = editor.engine;
    window.byName = (n) => B.findByName(n)[0];
  });
  await page.waitForTimeout(800);
}
const ev = (fn, arg) => page.evaluate(fn, arg);
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m ?? ''} expected ${b}, got ${a}`);
async function drag(from, dx, dy, o = {}) {
  const b = 'x' in from ? from : await from.boundingBox();
  const x = b.x + (b.width ?? 0) * (o.fx ?? 0.5);
  const y = b.y + (b.height ?? 0) * (o.fy ?? 0.5);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  if (o.hold) {
    await o.hold();
  }
  await page.mouse.up();
  await page.waitForTimeout(60);
}
const clip = (name) => page.locator('.clip', { hasText: name });
const only = process.env.ONLY;
async function test(name, fn) {
  if (only && !only.split('|').some((o) => name.includes(o))) {
    return;
  }
  errors.length = 0;
  try {
    await fn();
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL  ${name}\n      ${String(e.stack ?? e)
        .split('\n')
        .slice(0, process.env.LONG ? 60 : 8)
        .join('\n      ')}`,
    );
    await (active ?? page)
      ?.screenshot({ path: join(shots ?? out, `fail-${name.replace(/\W+/g, '-')}.png`) })
      .catch(() => {});
  }
}
const shot = async (n) => {
  if (shots) {
    await page.screenshot({ path: join(shots, `${n}.png`) });
  }
};

await open();
await test('selects, moves and undoes on the canvas', async () => {
  await clip('Ring').click();
  const before = await ev(() => B.getPositionX(byName('Ring')));
  const s = await page.locator('.stage').boundingBox();
  await drag({ x: s.x + s.width / 2, y: s.y + s.height * 0.35 }, 80, 0);
  const zoom = await ev(() => S.getZoomLevel());
  near(await ev(() => B.getPositionX(byName('Ring'))), before + 80 / zoom, 12 / zoom);
  await page.keyboard.press('Control+z');
  assert.equal(await ev(() => B.getPositionX(byName('Ring'))), before);
});
await test('resizes with the opposite corner fixed', async () => {
  await ev(() => {
    const r = byName('Ring');
    B.removeKeyframes(r, 'rotation');
    B.setRotation(r, 0.5);
    editor.engine.editor.addUndoStep();
    B.select(r);
  });
  await page.waitForTimeout(100);
  const corner = () => page.locator('.handle').nth(0).boundingBox();
  const a = await corner();
  const w = await ev(() => B.getWidth(byName('Ring')));
  await drag(page.locator('.handle').nth(4), 40, 60);
  const b = await corner();
  near(a.x, b.x, 1);
  near(a.y, b.y, 1);
  assert.ok((await ev(() => B.getWidth(byName('Ring')))) > w);
  await drag(page.locator('.spin'), 60, -30);
  assert.notEqual(await ev(() => B.getRotation(byName('Ring'))), 0.5);
});
await test('moves, trims and splits on the timeline', async () => {
  const start = () =>
    ev(() => {
      const t = B.findByType('text').find((i) => B.getString(i, 'text/text') === 'Every frame, yours');
      return [B.getTimeOffset(t), B.getDuration(t), B.getParent(t)];
    });
  const [at, length, parent] = await start();
  const px = await ev(() => editor.ui.getGlobalStateValue('nle.timeline.fitted'));
  await drag(clip('Every frame'), -200, 0);
  const moved = await start();
  near(moved[0], at - 200 / px, 0.1, 'offset');
  assert.equal(moved[2], parent);
  await drag(clip('Every frame').locator('.trim.end'), -50, 0);
  near((await start())[1], length - 50 / px, 0.1, 'duration');
  await drag(clip('Every frame'), 0, 250);
  assert.notEqual((await start())[2], parent, 'dropping on empty space makes a track');
  await clip('Dawn').click();
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('.clip.video').count(), 4);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.clip.video').count(), 3);
});
await test('trims footage at its head and keeps the picture in sync', async () => {
  await drag(clip('Dawn').locator('.trim.start'), 80, 0);
  const [trim, d] = await ev(() => {
    const f = B.getFill(byName('Dawn'));
    return [B.getTrimOffset(f), B.getDuration(byName('Dawn'))];
  });
  assert.ok(trim > 0.4);
  near(trim + d, 4, 0.02);
  await page.keyboard.press('Control+z');
});
await test('reorders a magnetic track', async () => {
  await drag(clip('Dawn'), 420, 0);
  assert.deepEqual(await ev(() => B.getChildren(byName('Footage')).map((i) => B.getName(i))), [
    'Tide',
    'Dawn',
    'Ember',
  ]);
  await page.keyboard.press('Control+z');
});
await test('adds and edits keyframes', async () => {
  await clip('Morning').click();
  await page.locator('.row.keys').first().waitFor();
  const lanes = await page.locator('.row.keys').count();
  await page.locator('[data-id$="transform/scale/x"] > .button').click();
  assert.equal(await page.locator('.row.keys').count(), lanes + 2, 'scale X and Y');
  await page.locator('.row.keys .head').first().hover(); // its button shows then
  await page.locator('.row.keys .head button').first().click();
  await page.locator('.curve .line').waitFor();
  await page.waitForTimeout(600); // the row scrolls into view
  const easing = () =>
    ev(() => {
      const t = B.findByType('text').find((i) => B.getString(i, 'text/text') === 'Morning light');
      return B.getTimedKeyframes(t, 'position/y')[0].easing.type;
    });
  assert.equal(await easing(), 'Preset');
  await drag(page.locator('.curve .grab').first(), 20, 10);
  assert.equal(await easing(), 'Bezier');
  assert.ok(
    await page
      .locator('.row.keys')
      .first()
      .evaluate((r) => r.classList.contains('graph')),
    'the row stays where it is',
  );
  await shot('curve');
  await page.locator('.row.keys .head button').first().click();
});
await test('adds text from the library and types on the canvas', async () => {
  await page.locator('.dock [data-id="text"]').click();
  await page.locator('.card.text').nth(4).waitFor();
  await shot('text');
  await page.locator('.card.text button').nth(4).click();
  await page.locator('.canvas-menu').waitFor();
  const s = await page.locator('.box').boundingBox();
  await page.mouse.dblclick(s.x + s.width / 2, s.y + s.height / 2);
  await page.locator('.typing').fill('Chapter two');
  await page.keyboard.press('Escape');
  assert.ok(await ev(() => B.findByType('text').some((i) => B.getString(i, 'text/text') === 'Chapter two')));
});
await test('applies effects, animations and transitions', async () => {
  await clip('Tide').click();
  for (const [dock, card] of [
    ['effects', 'Tint'],
    ['animate', 'Pop'],
  ]) {
    await page.locator(`.dock [data-id="${dock}"]`).click();
    await page.locator('.card', { hasText: card }).first().locator('button').first().click();
    await page.waitForTimeout(150);
    await shot(dock);
  }
  assert.deepEqual(
    await ev(() => [B.getEffects(byName('Tide')).length, B.getInAnimation(byName('Tide')) !== null]),
    [1, true],
  );
  await page.locator('.dock [data-id="transitions"]').click();
  await page.locator('.card', { hasText: 'Wipe' }).first().locator('button').first().click();
  assert.match(await ev(() => B.getType(B.getTransition(byName('Tide')))), /wipe$/);
});
await test('scrubs and nudges numbers in the inspector', async () => {
  await clip('Ring').click();
  const field = page.locator('[data-id$="stroke/width"] input');
  const fold = page.locator('.fold', { hasText: 'Stroke' });
  await page.getByRole('tab', { name: 'Style' }).click();
  if (!(await field.count())) {
    await fold.click();
  }
  await field.first().scrollIntoViewIfNeeded();
  await drag(field.first(), 40, 0);
  near(await ev(() => B.getStrokeWidth(byName('Ring'))), 30, 1);
  await field.first().click();
  await field.first().fill('12');
  await page.keyboard.press('Enter');
  assert.equal(await ev(() => B.getStrokeWidth(byName('Ring'))), 12);
});
await test('changes the frame', async () => {
  await page.locator('.nav [data-id="project"]').click();
  await page.locator('.menu [data-id="settings"]').click();
  await page.locator('[data-shape="9:16"]').click();
  await page.locator('.frame-window [data-id="apply"]').click();
  await page.waitForTimeout(400);
  assert.deepEqual(
    await ev(() => [B.getWidth(S.getCurrentPage()), B.getWidth(byName('Dawn'))]),
    [1080, 1080],
  );
  await page.waitForTimeout(600);
  await shot('vertical');
  await page.keyboard.press('Control+z');
});
await open();
await test('plays, pauses and steps', async () => {
  await ev(() => B.setPlaybackTime(S.getCurrentPage(), 0));
  await page.locator(':is(.controls, .program) [data-id="play"]').click();
  await page.waitForTimeout(1200);
  await page.keyboard.press('Space');
  const t = await ev(() => B.getPlaybackTime(S.getCurrentPage()));
  assert.ok(t > 0.5, `played to ${t}`);
  await page.keyboard.press('ArrowRight');
  near(await ev(() => B.getPlaybackTime(S.getCurrentPage())), t + 1 / 30, 0.05);
});
await test('exports a video with sound', async () => {
  await page.locator('.nav [data-id="export"]').click();
  await shot('export');
  await page.locator('.menu [data-id="size"] select').selectOption('480');
  const wait = page.waitForEvent('download', { timeout: 180000 });
  await page.locator('.menu [data-id="go"]').click();
  await page.locator('.exports').waitFor();
  const file = join(out, 'out.mp4');
  await (await wait).saveAs(file);
  const info = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString(),
  ).streams;
  assert.deepEqual(info.map((s) => s.codec_name).sort(), ['aac', 'h264']);
  const v = info.find((s) => s.codec_type === 'video');
  assert.equal(v.height, 480);
  near(Number(v.duration), await ev(() => B.getDuration(S.getCurrentPage())), 0.05);
});
await test('saves and reopens without losing anything', async () => {
  const same = await ev(async () => {
    const a = await S.saveToString();
    await S.loadFromString(a);
    const strip = (s) => s.replace(/"(id|uuid)":("[^"]*"|\d+)/g, '');
    return strip(a).length === strip(await S.saveToString()).length;
  });
  assert.ok(same);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.clip').count(), 7);
});
await open('?empty');
await test('starts empty, uploads files and imports captions', async () => {
  await page.locator('.empty strong').waitFor();
  await shot('empty');
  const png = await ev(async () => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    c.getContext('2d').fillRect(0, 0, 640, 360);
    return c.toDataURL().split(',')[1];
  });
  writeFileSync(join(out, 'pic.png'), Buffer.from(png, 'base64'));
  let choose = page.waitForEvent('filechooser');
  await page.locator('.add').click();
  await (
    await choose
  ).setFiles([join(out, 'pic.png'), new URL('./page/public/tide.mp4', import.meta.url).pathname]);
  await page.locator('.card.image button').first().click();
  await page.locator('.card.video button').first().click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.clip').count(), 2);
  writeFileSync(
    join(out, 'c.srt'),
    '1\n00:00:01,000 --> 00:00:02,500\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond <i>line</i>\n',
  );
  await page.locator('.dock [data-id="captions-panel"]').click();
  choose = page.waitForEvent('filechooser');
  await page.locator('.captions-panel [data-id="captions"]').click();
  await (await choose).setFiles(join(out, 'c.srt'));
  await page.waitForTimeout(400);
  assert.deepEqual(
    await ev(() =>
      B.getChildren(byName('Captions')).map((i) => [
        B.getString(i, 'text/text'),
        B.getTimeOffset(i),
        B.getDuration(i),
      ]),
    ),
    [
      ['Hello there', 1, 1.5],
      ['Second line', 3, 1],
    ],
  );
});
await test('offers edits that fit, one undo step each', async () => {
  await ev(async () => {
    const t = B.create('track', true);
    B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
    B.setName(t, 'Gappy');
    B.appendChild(S.getCurrentPage(), t);
    for (const at of [0, 3]) {
      await B.addVideo(new URL('dawn.mp4', location.href).href, 1920, 1080, {
        parent: t,
        timeline: { timeOffset: at, duration: 2 },
      });
    }
    editor.engine.editor.addUndoStep();
  });
  await ev(() => editor.providers.register('llm', testing.scriptedModel([])));
  await page.locator('.nav [data-id="assistant"]').click();
  await shot('assistant');
  await page.locator('.idea', { hasText: 'Close the gaps' }).click();
  const starts = () => ev(() => B.getChildren(byName('Gappy')).map((i) => B.getTimeOffset(i)));
  assert.deepEqual(await starts(), [0, 2]);
  await page.locator('.idea', { hasText: 'Soften the cuts' }).click();
  assert.ok(await ev(() => B.getTransition(B.getChildren(byName('Gappy'))[0]) !== null));
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await starts(), [0, 3]);
});
await test('replaces and extends the interface', async () => {
  await ev(() => {
    const { ui } = editor;
    ui.setSlot('timeline-track-header', (el, { data }) => {
      el.innerHTML = `<em class="mine">${data.name}!</em>`;
      return {
        update: (c) => {
          el.querySelector('em').textContent = `${c.data.name}!`;
        },
      };
    });
    ui.setSlot('navigation-bar:after', {
      render: ({ builder }) =>
        builder.Button('hey', {
          label: 'Mine',
          onClick: () => ui.openPanel('my.panel', { position: 'right' }),
        }),
    });
    ui.registerPanel('my.panel', ({ builder, state }) => {
      const n = state('n', 1);
      builder.Section('s', {
        title: 'My panel',
        children: () => {
          builder.Slider('x', {
            inputLabel: 'Amount',
            value: n.value,
            min: 0,
            max: 10,
            setValue: n.setValue,
          });
          builder.Text('t', { content: `Value ${n.value}` });
        },
      });
    });
    ui.insertDockOrderComponent({ key: 'text' }, 'my.button', 'before');
    ui.registerComponent('my.button', ({ builder }) =>
      builder.Button('my.button', { label: 'Brand', icon: 'media', variant: 'plain' }),
    );
    editor.feature.disable('ly.img.zoom.canvasBar');
    editor.addStyles('.nav { outline: 1px solid red }');
  });
  await page.locator('em.mine', { hasText: 'Captions!' }).waitFor();
  await page.getByRole('button', { name: 'Mine' }).click();
  await page.getByText('Value 1').waitFor();
  assert.ok(await page.getByRole('button', { name: 'Brand' }).isVisible());
  assert.equal(await page.locator('.canvas-bar .button').count(), 0);
  await shot('extended');
  await page.locator('[data-id="project"]').click();
  await page.keyboard.press('Escape');
  await page.locator('.nav [data-id="preset"]').click();
  await page.locator('.menu select').selectOption('light');
  await page.keyboard.press('Escape');
  await shot('light');
});
await test('lets a model edit through the API as one undo step', async () => {
  const r = await ev(async () => {
    const { Agent, Providers } = window.sdk;
    const seen = [];
    const script = [
      { text: '', toolCalls: [{ id: '1', name: 'read_scene', input: {} }] },
      {
        text: '',
        toolCalls: [
          {
            id: '2',
            name: 'edit',
            input: {
              note: 'Add a title',
              calls: [
                { method: 'block.create', args: ['track'], as: 'track' },
                { method: 'block.setBool', args: ['$track', 'track/automaticallyManageBlockOffsets', false] },
                { method: 'scene.getCurrentPage', args: [], as: 'page' },
                { method: 'block.appendChild', args: ['$page', '$track'] },
                { method: 'block.create', args: ['text'], as: 'title' },
                { method: 'block.replaceText', args: ['$title', 'Made by the model'] },
                { method: 'block.appendChild', args: ['$track', '$title'] },
              ],
            },
          },
          {
            id: '3',
            name: 'edit',
            input: { note: 'Bad call', calls: [{ method: 'editor.undo', args: [] }] },
          },
          { id: '4', name: 'look', input: { time: 0 } },
        ],
      },
      { text: 'Added a title.', toolCalls: [] },
    ];
    const agent = new Agent(editor.engine.store, editor.tools, new Providers(), {
      model: async ({ messages }) => {
        seen.push(structuredClone(messages.at(-1)));
        return script[seen.length - 1];
      },
    });
    const n = B.findByType('text').length;
    await agent.run('Add a title');
    const added = B.findByType('text').length - n;
    editor.engine.editor.undo();
    return {
      added,
      left: B.findByType('text').length - n,
      results: seen[2].results.map((x) => [x.isError ?? false, x.content[0].type]),
      log: agent.log.value.map((l) => l.role),
    };
  });
  assert.deepEqual(r, {
    added: 1,
    left: 0,
    results: [
      [false, 'text'],
      [true, 'text'],
      [false, 'image'],
    ],
    log: ['user', 'step', 'step', 'assistant'],
  });
});
await craft({ test, open, ev, near, drag, clip, shot, page: () => page });
await handoff({ test, open, ev, near, clip, shot, page: () => page, out });
await connected({ browser, url: URL_, test, watch, shots });
await presets({ test, open, ev, clip, shot, page: () => page, browser, url: URL_, watch });
await pro({ test, open, ev, clip, near, drag, shot, page: () => page });
await parity({ test, open, ev, clip, near, drag, shot, page: () => page, out });
await gaps({ test, open, ev, clip, near, drag, shot, page: () => page, out });
await start({ test, open, ev, clip, near, drag, shot, page: () => page, out });
await home({ test, open, ev, shot, page: () => page });
await dialogue({ test, open, ev, shot, page: () => page });
await listening({ test, open, ev, shot, page: () => page });
await vector({ test, open, ev, shot, page: () => page });
await reported({ test, open, ev, clip, page: () => page });
await effects({ test, open, ev, shot, page: () => page });
await shaders({ test, open, ev, shot, page: () => page });
await rows({ test, open, ev, shot, page: () => page });
await more({ test, open, ev, shot, page: () => page });
await reuse({ test, open, ev, shot, page: () => page });
await theme({ test, open, ev, shot, page: () => page });
await tools({ test, open, ev, shot, page: () => page });
await selecting({ test, open, ev, shot, page: () => page });
await perspective({ test, open, ev, shot, page: () => page });
await suite({ browser, url: URL_, test, watch });
await image({ browser, url: URL_, test, watch, near });
await phone({ browser, url: URL_, test, watch, shots });
await browser.close();
if (server) {
  process.kill(-server.pid);
}
console.log(failed ? `${failed} failed; pictures in ${shots ?? out}` : 'all passed');
process.exit(failed ? 1 : 0);
