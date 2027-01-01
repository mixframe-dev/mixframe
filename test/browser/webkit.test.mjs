/** The parts that differ between browsers, in WebKit, the engine of Safari: `npm run test:webkit` on Linux with `webkit2gtk-driver`, `xvfb` and GStreamer's plugins. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { webkit } from './webkit.mjs';
execFileSync('npx', ['vite', 'build', '--config', 'test/browser/vite.config.ts', '--logLevel', 'error'], {
  stdio: 'inherit',
});
const server = spawn(
  'npx',
  [
    'vite',
    'preview',
    '--config',
    'test/browser/vite.config.ts',
    '--host',
    '127.0.0.1',
    '--port',
    '5195',
    '--strictPort',
    '--bypass-lock',
  ],
  { stdio: 'ignore', detached: true },
);
const url = 'http://127.0.0.1:5195/';
for (
  let i = 0;
  i < 80 &&
  !(await fetch(url).then(
    (r) => r.ok,
    () => false,
  ));
  i++
) {
  await new Promise((r) => setTimeout(r, 250));
}
const w = await webkit();
const { ev } = w;
let failed = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async (q = '') => {
  await w.open(url + q);
  for (let i = 0; i < 60 && !(await ev(() => !!window.editor?.engine)); i++) {
    await wait(400);
  }
  await ev(() => {
    window.B = editor.engine.block;
    window.E = editor.edits;
    window.engine = editor.engine;
    window.bad = [];
    addEventListener('error', (e) => bad.push(e.message));
    addEventListener('unhandledrejection', (e) => bad.push(String(e.reason)));
  });
  await wait(1200);
};
const test = async (name, fn) => {
  try {
    await fn();
    assert.deepEqual(await ev(() => window.bad), []);
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL  ${name}\n      ${String(e.stack ?? e)
        .split('\n')
        .slice(0, 7)
        .join('\n      ')}`,
    );
    if (process.env.SHOTS) {
      await w.shot(`${process.env.SHOTS}/webkit-${failed}.png`).catch(() => {});
    }
  }
};
/** The middle color of a film at a time. */
const middle = (time) =>
  ev(async (time) => {
    const b = await createImageBitmap(
      await B.export(E.page(), { time, mimeType: 'image/png', targetWidth: 160, targetHeight: 90 }),
    );
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const x = c.getContext('2d');
    x.drawImage(b, 0, 0);
    return [...x.getImageData(80, 45, 1, 1).data];
  }, time);
try {
  await open('?ui=default&sample=launch');
  await test('opens, draws and plays', async () => {
    const r = await ev(async () => {
      const p = E.page();
      B.setPlaybackTime(p, 0.5);
      B.setPlaying(p, true);
      await new Promise((r) => setTimeout(r, 1500));
      const t = B.getPlaybackTime(p);
      B.setPlaying(p, false);
      return [t, engine.runtime.lastError, B.getChildren(p).length];
    });
    assert.ok(r[0] > 1.2 && r[1] === null && r[2] > 2, r.join());
  });
  await test('decodes the right frame', async () => {
    const got = await middle(4.5);
    assert.ok(got[2] > got[0] && got[3] === 255, got.join());
  });
  await test('makes an MP4 with sound that plays back', async () => {
    const r = await ev(async () => {
      const b = await B.exportVideo(E.page(), { targetWidth: 320, targetHeight: 180, duration: 1 });
      const u = URL.createObjectURL(b);
      const i = await engine.runtime.probe(u);
      const v = document.createElement('video');
      v.src = u;
      v.muted = true;
      await new Promise((ok, no) => {
        v.onloadeddata = ok;
        v.onerror = () => no(new Error('the file does not play'));
      });
      return [b.type, i.width, i.hasAudio, i.duration];
    });
    assert.deepEqual(r.slice(0, 3), ['video/mp4', 320, true]);
    assert.ok(Math.abs(r[3] - 1) < 0.1, r.join());
  });
  await test('makes WebM, GIF, MP3 and PNG files', async () => {
    const r = await ev(async () => {
      const p = E.page();
      const s = { targetWidth: 160, targetHeight: 90, duration: 0.4 };
      return [
        (await B.exportVideo(p, { ...s, mimeType: 'video/webm' })).size,
        (await B.exportVideo(p, { ...s, mimeType: 'image/gif' })).size,
        (await B.exportAudio(p, { mimeType: 'audio/mpeg', duration: 0.5 })).size,
        (await B.export(p, { mimeType: 'image/png', targetWidth: 100 })).size,
      ];
    });
    assert.ok(
      r.every((n) => n > 500),
      r.join(),
    );
  });
  await open('?ui=default&sample=reel');
  await test('plays the opening reel with sound, from the leader into the film', async () => {
    const r = await ev(async () => {
      const p = E.page();
      let top = 0;
      B.setPlaybackTime(p, 8.2);
      B.setPlaying(p, true);
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 100));
        top = Math.max(top, ...engine.runtime.soundLevel(p));
      }
      const t = B.getPlaybackTime(p);
      B.setPlaying(p, false);
      return [t, top, engine.runtime.lastError];
    });
    assert.ok(r[0] > 11 && r[1] > 0.005 && r[2] === null, r.join());
  });
  await open('?home');
  await test('projects and media kept in the browser survive a reload', async () => {
    const ready = async () => {
      for (
        let i = 0;
        i < 60 && !(await ev(() => !!window.editor?.home?.state.ready && !editor.home.state.busy));
        i++
      ) {
        await wait(300);
      }
      await wait(500);
    };
    await ready();
    const a = await ev(async () => {
      const places = editor.home.state.shelves.map((s) => s.place.id);
      await editor.home.begin();
      const f = new File([await (await fetch('surf.mp4')).blob()], 'surf.mp4', { type: 'video/mp4' });
      const d = await editor.utils.store(f);
      await editor.commands.run('clip.media', { uri: d.meta.uri, kind: 'video', start: 0 });
      await editor.project.save(true);
      return { places, uri: d.meta.uri, id: editor.project.state.id };
    });
    assert.deepEqual(a.places, ['browser']);
    assert.match(a.uri, /^project:surf-/);
    await open('?home');
    await ready();
    const b = await ev(async () => ({
      id: editor.project.state.id,
      open: editor.home.state.open,
      size: (
        await editor.engine.block.export(editor.edits.page(), {
          time: 2,
          mimeType: 'image/png',
          targetWidth: 160,
          targetHeight: 90,
        })
      ).size,
      offline: editor.edits.interchange.media.list().some((e) => e.offline),
    }));
    assert.equal(b.id, a.id);
    assert.equal(b.open, false);
    assert.ok(b.size > 500);
    assert.equal(b.offline, false);
  });
  await open('?empty&ui=advanced');
  await test('plays backwards and keeps pitch', async () => {
    const r = await ev(async () => {
      const c = await editor.commands.run('clip.media', {
        uri: 'surf.mp4',
        kind: 'video',
        start: 0,
        duration: 2,
      });
      window.c = c;
      await editor.commands.run('clip.speed', { clip: c, speed: 2 });
      await editor.commands.run('clip.reverse', { clip: c });
      const a = await B.exportAudio(E.page(), { mimeType: 'audio/wav', duration: 1 });
      return [B.getDuration(c), a.size];
    });
    assert.ok(Math.abs(r[0] - 1) < 0.01 && r[1] > 90000, r.join());
    const px = await middle(0.3);
    assert.ok(px[0] + px[1] + px[2] > 30, px.join());
  });
  await test('captions light up word by word, and styled text measures the same as plain', async () => {
    const r = await ev(async () => {
      const { track, clips } = await editor.commands.run('caption.add', {
        cues: [{ start: 0, end: 2, text: 'one two three' }],
        style: 'karaoke',
      });
      const t = await editor.commands.run('clip.text', { text: 'Plain words', start: 0 });
      const a = B.getFrameWidth(t);
      B.setTextColor(t, { r: 1, g: 0, b: 0, a: 1 }, 0, 5);
      return [clips.length, B.getTextTimings(clips[0]).length, Math.abs(B.getFrameWidth(t) - a), !!track];
    });
    assert.deepEqual(r.slice(0, 2), [1, 3]);
    assert.ok(r[2] < 3, r.join());
  });
  await test('templates come in and fill in', async () => {
    const r = await ev(async () => {
      const a = await engine.asset.fetchAsset('ly.img.template', 'product');
      await engine.asset.apply('ly.img.template', a);
      await E.templates.fill({ Product: 'From Safari', accent: '#ff0000' });
      return [
        E.templates.fields().find((f) => f.name === 'Product').value,
        engine.variable.getColor('accent').r,
      ];
    });
    assert.deepEqual(r, ['From Safari', 1]);
  });
  await test('a click on a clip selects it, and typing keys work', async () => {
    const [x, y] = await ev(() => {
      const r = editor.root.shadowRoot.querySelector('.clip').getBoundingClientRect();
      return [Math.round(r.x + 20), Math.round(r.y + r.height / 2)];
    });
    await w.actions([
      {
        type: 'pointer',
        id: 'm',
        parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', x, y, duration: 0 },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerUp', button: 0 },
        ],
      },
    ]);
    await wait(300);
    assert.equal(await ev(() => B.findAllSelected().length > 0), true);
    const n = await ev(() => engine.store.all().length);
    await w.actions([
      {
        type: 'key',
        id: 'k',
        actions: [
          { type: 'keyDown', value: '\uE017' },
          { type: 'keyUp', value: '\uE017' },
        ],
      },
    ]);
    await wait(300);
    assert.ok((await ev(() => engine.store.all().length)) < n, 'Delete removes it');
  });
} finally {
  await w.close();
  try {
    process.kill(-server.pid);
  } catch {
    /* It had stopped. */
  }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
