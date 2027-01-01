/** The renderer for servers, from the built package: `npm run build && npm run test:render`. Needs Chrome and ffprobe. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createRenderer } from '../../dist/server.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const media = join(root, 'demo/public');
const out = mkdtempSync(join(tmpdir(), 'render-'));
const cli = join(root, 'dist/cli.js');
let failed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL  ${name}\n      ${String(e.stack ?? e)
        .split('\n')
        .slice(0, 8)
        .join('\n      ')}`,
    );
  }
};
const probe = (f) =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f]).toString()).streams;
/** Average color of a box of the picture at a time, from ffmpeg. */
const color = (f, t, crop) => [
  ...execFileSync('ffmpeg', [
    '-v',
    'error',
    '-ss',
    String(t),
    '-i',
    f,
    '-frames:v',
    '1',
    '-vf',
    `${crop},scale=1:1:flags=area`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-',
  ]),
];
const white = { r: 1, g: 1, b: 1, a: 1 };
const scene = (o = {}) => {
  let n = 1;
  const blocks = [];
  const add = (type, x = {}) => {
    const id = n++;
    blocks.push({ id, uuid: `u${id}`, type, ...x });
    return id;
  };
  const s = add('scene', { props: { 'scene/frameRate': 25 } });
  const page = add('page', { parent: s, props: { width: 640, height: 360 } });
  const track = add('track', { parent: page, props: { 'track/automaticallyManageBlockOffsets': false } });
  const g = add('graphic', { parent: track, props: { width: 640, height: 360, 'playback/duration': 1 } });
  const f = add(o.uri ? 'fill/image' : 'fill/color', {
    props: o.uri ? { 'fill/image/imageFileURI': o.uri } : { 'fill/color/value': white },
    meta: o.uri ? {} : { 'bind:fill/color/value': 'paint' },
  });
  const sh = add('shape/rect');
  blocks.find((b) => b.id === s).children = [page];
  blocks.find((b) => b.id === page).children = [track];
  blocks.find((b) => b.id === track).children = [g];
  Object.assign(
    blocks.find((b) => b.id === g),
    { fill: f, shape: sh },
  );
  return JSON.stringify({
    format: 'nle-scene',
    version: 1,
    scene: s,
    variables: o.uri ? {} : { paint: { type: 'Color', value: white } },
    markers: [],
    blocks,
  });
};

const renderer = await createRenderer({ engine: process.env.ENGINE, media, concurrency: 2 });
await test('renders a scene, with values filled in', async () => {
  const seen = [];
  const f = await renderer.render(
    { scene: scene(), values: { paint: '#ff0000' } },
    { progress: (v) => seen.push(v) },
  );
  const [v] = probe(f.path);
  assert.deepEqual(
    [v.codec_name, v.width, v.height, v.r_frame_rate, v.nb_frames],
    ['h264', 640, 360, '25/1', '25'],
  );
  const c = color(f.path, 0.5, 'crop=100:100');
  assert.ok(c[0] > 235 && c[1] < 25 && c[2] < 25, c.join());
  assert.equal(seen.at(-1), 1);
  await f.remove();
});
await test('tells what is wrong, and goes on working', async () => {
  await assert.rejects(renderer.render({ scene: 'hello' }), /not a scene file/);
  await assert.rejects(renderer.render({ scene: scene(), values: { pant: 'x' } }), /no "pant"/);
  const f = await renderer.render({ scene: scene(), options: { mimeType: 'image/png' } });
  assert.equal(f.mimeType, 'image/png');
  await f.remove();
});
await test('stops when asked, and frees its place', async () => {
  const a = new AbortController();
  const long = JSON.parse(scene());
  long.blocks.find((b) => b.type === 'graphic').props['playback/duration'] = 600;
  const p = renderer.render(
    { scene: JSON.stringify(long) },
    {
      signal: a.signal,
      progress: (v) => {
        if (v > 0) {
          a.abort(new Error('Enough'));
        }
      },
    },
  );
  await assert.rejects(p, /Enough/);
  const all = await Promise.all(
    [1, 2, 3].map(() => renderer.render({ scene: scene(), options: { mimeType: 'image/png' } })),
  );
  assert.equal(all.length, 3);
  for (const f of all) {
    await f.remove();
  }
});
await test('a scene cannot reach into the network it runs in', async () => {
  let hits = 0;
  const inside = createServer((_q, r) => {
    hits++;
    r.writeHead(200, { 'content-type': 'image/svg+xml' }).end(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    );
  });
  await new Promise((r) => inside.listen(0, '127.0.0.1', r));
  const { port } = inside.address();
  for (const host of [
    `localhost:${port}`,
    `127.0.0.2:${port}`,
    `0.0.0.0:${port}`,
    `[::1]:${port}`,
    '169.254.169.254',
    '10.0.0.1',
    `[::ffff:7f00:1]:${port}`,
  ]) {
    await assert.rejects(
      renderer.render({ scene: scene({ uri: `http://${host}/x.svg` }), options: { mimeType: 'image/png' } }),
      /could not be loaded/,
      host,
    );
  }
  assert.equal(hits, 0);
  await assert.rejects(
    renderer.render({ scene: scene({ uri: '../../package.json' }), options: { mimeType: 'image/png' } }),
    /could not be loaded/,
  );
  const open = await createRenderer({ engine: process.env.ENGINE, allowHosts: ['localhost'] });
  try {
    const f = await open.render({
      scene: scene({ uri: `http://localhost:${port}/x.svg` }),
      options: { mimeType: 'image/png' },
    });
    await f.remove();
    assert.ok(hits > 0);
  } finally {
    await open.close();
    inside.close();
  }
});
await renderer.close();
await test('the command line makes one file for each line of a table', async () => {
  writeFileSync(join(out, 's.json'), scene());
  writeFileSync(join(out, 'rows.csv'), 'filename,paint\nred,#ff0000\n"../blue",#0000ff\n');
  execFileSync('node', [
    cli,
    'render',
    join(out, 's.json'),
    '-o',
    join(out, 'x.mp4'),
    '--values',
    join(out, 'rows.csv'),
    '--height',
    '180',
    '--jobs',
    '2',
  ]);
  const red = color(join(out, 'red.mp4'), 0.2, 'crop=50:50');
  const blue = color(join(out, '-blue.mp4'), 0.2, 'crop=50:50');
  assert.ok(red[0] > 230 && red[2] < 30 && blue[2] > 230 && blue[0] < 30, `${red} ${blue}`);
  assert.equal(probe(join(out, 'red.mp4'))[0].height, 180);
});
await test('a watermark comes from the command line or the environment, not from the scene', async () => {
  const png = join(out, 'mark.png');
  const plain = join(out, 'plain.mp4');
  const to = join(out, 'marked.mp4');
  const run = (args, env = {}) =>
    execFileSync('node', [cli, 'render', join(out, 's.json'), '-o', ...args], {
      env: { ...process.env, ...env },
    });
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=red:s=40x20',
    '-frames:v',
    '1',
    png,
  ]);
  writeFileSync(join(out, 's.json'), scene());
  run([plain]);
  const corner = 'crop=60:30:564:320';
  const clean = color(plain, 0.2, corner);
  run([to, '--watermark', png, '--watermark-opacity', '1']);
  const c = color(to, 0.2, corner);
  assert.ok(c[0] > 200 && c[1] < 60, `${c}`);
  assert.deepEqual(color(to, 0.2, 'crop=60:30:10:10'), color(plain, 0.2, 'crop=60:30:10:10'));
  run([to], { NLE_WATERMARK: JSON.stringify({ image: png, position: 'top-left', opacity: 1 }) });
  const l = color(to, 0.2, 'crop=60:30:16:16');
  assert.ok(l[0] > 200 && l[1] < 60, `${l}`);
  assert.deepEqual(color(to, 0.2, corner), clean);
  const shot = join(out, 'words.png');
  run([shot], { NLE_WATERMARK: 'Made with Acme', NLE_WATERMARK_POSITION: 'tile' });
  copyFileSync(shot, '/tmp/shots/watermark.png');
  assert.throws(() => run([to, '--watermark', join(out, 'none.png')], {}));
  const r = await createRenderer({
    engine: process.env.ENGINE,
    watermark: { text: 'X', position: 'center' },
  });
  try {
    const f = await r.run(
      { scene: scene(), options: { mimeType: 'image/png' }, watermark: null },
      { signal: new AbortController().signal, progress: () => {} },
    );
    const g = await r.render({ scene: scene(), options: { mimeType: 'image/png' }, watermark: null });
    assert.notEqual(f.outputs[0].blob.size, readFileSync(g.path).length);
    await g.remove();
  } finally {
    await r.close();
  }
});
await test('the render server answers the editor’s Export button, and nobody else', async () => {
  const token = 'a-secret-for-this-test';
  const port = 8791;
  const server = spawn('node', [cli, 'render-server', '--port', String(port)], {
    env: { ...process.env, RENDER_TOKEN: token, RENDER_ORIGIN: '*' },
    stdio: 'ignore',
  });
  const url = `http://localhost:${port}`;
  const site = createServer((q, r) => {
    const f = q.url === '/' ? null : join(root, 'dist', q.url.slice(1).split('?')[0]);
    if (!f) {
      r.writeHead(200, { 'content-type': 'text/html' }).end(
        '<!doctype html><div id="e" style="height:700px"></div>',
      );
      return;
    }
    try {
      const body = readFileSync(f);
      r.writeHead(200, { 'content-type': 'text/javascript' }).end(body);
    } catch {
      r.writeHead(404).end();
    }
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  let browser;
  try {
    for (
      let i = 0;
      i < 60 &&
      !(await fetch(`${url}/health`).then(
        (r) => r.ok,
        () => false,
      ));
      i++
    ) {
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal((await fetch(`${url}/run`, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await fetch(`${url}/files/../../etc/passwd`)).status, 401);
    browser = await chromium.launch({
      channel: 'chrome',
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${site.address().port}/`);
    const r = await page.evaluate(
      async ([url, token, scene]) => {
        const { default: Mixframe, connectBackend } = await import('/mixframe.standalone.js');
        const ed = await Mixframe.create('#e', {
          ...(await connectBackend(url, { headers: { authorization: `Bearer ${token}` } })),
        });
        await ed.loadFromString(scene);
        const { blobs } = await ed.export({ mimeType: 'video/mp4', targetHeight: 180 });
        return [
          blobs[0].type,
          blobs[0].size,
          ed.exports.items[0].status,
          (await ed.engine.runtime.probe(URL.createObjectURL(blobs[0]))).height,
        ];
      },
      [url, token, scene()],
    );
    assert.deepEqual([r[0], r[2], r[3]], ['video/mp4', 'done', 180]);
    assert.ok(r[1] > 1000);
  } finally {
    await browser?.close();
    server.kill();
    site.close();
  }
});
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
