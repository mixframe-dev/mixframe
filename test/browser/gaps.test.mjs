/** The last video calls: several soundtracks, sizes of one file, joining exports, one clip on its own, page length, masks and letters by their other names. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export async function gaps({ test, open, ev, clip, near, shot, page, out }) {
  const $ = (s) => page().locator(s);
  const P = () => page();
  const wait = (ms = 150) => P().waitForTimeout(ms);
  const at = (s) => P().locator(s);
  /** A file made with ffmpeg, as an address in the page. */
  const file = async (name, type, ...args) => {
    const to = join(out, name);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args, to]);
    return ev(
      ([b64, type]) =>
        URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type })),
      [readFileSync(to).toString('base64'), type],
    );
  };
  const color = (c, size, seconds = 4) => ['-f', 'lavfi', '-i', `color=${c}:s=${size}:r=30:d=${seconds}`];
  const tone = (hz, seconds = 4) => ['-f', 'lavfi', '-i', `sine=f=${hz}:r=48000:d=${seconds}`];
  const H264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30'];
  const levels = () =>
    ev(async () => {
      const c = new OfflineAudioContext(2, 48000, 48000);
      const b = await c.decodeAudioData(await (await B.exportAudio(E.page(), {})).arrayBuffer());
      const d = b.getChannelData(0);
      return [300, 700, 1500].map((hz) => {
        let re = 0;
        let im = 0;
        const n = 48000;
        for (let i = 0; i < n; i++) {
          const w = (2 * Math.PI * hz * i) / 48000;
          const h = 1 - Math.cos((2 * Math.PI * i) / n);
          re += d[24000 + i] * h * Math.cos(w);
          im += d[24000 + i] * h * Math.sin(w);
        }
        return Math.round(20 * Math.log10((2 * Math.hypot(re, im)) / n + 1e-6));
      });
    });
  /** The middle pixel of the live preview. */
  const pixel = (x = 0.5, y = 0.5) =>
    ev(
      ([x, y]) =>
        new Promise((ok) => {
          const off = engine.runtime.watchFrames((c) => {
            const o = new OffscreenCanvas(c.width, c.height).getContext('2d');
            o.drawImage(c, 0, 0);
            ok([...o.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data.slice(0, 3)]);
            setTimeout(() => off());
          });
        }),
      [x, y],
    );

  await test('several soundtracks: each on its own track, heard, and chosen in the inspector', async () => {
    await open('?empty&ui=advanced&side=design');
    const uri = await file(
      'tracks.mp4',
      'video/mp4',
      ...color('navy', '320x180'),
      ...tone(300),
      ...tone(700),
      ...tone(1500),
      '-map',
      '0',
      '-map',
      '1',
      '-map',
      '2',
      '-map',
      '3',
      ...H264,
      '-c:a',
      'aac',
      '-metadata:s:a:0',
      'language=eng',
      '-metadata:s:a:1',
      'language=deu',
      '-t',
      '4',
    );
    await ev((uri) => editor.commands.run('clip.media', { uri, kind: 'video', start: 0 }), uri);
    const s = await ev(() => {
      window.sounds = B.findByType('audio');
      const f = engine.store.all().find((b) => b.type === 'fill/video').id;
      return {
        n: sounds.length,
        tracks: new Set(sounds.map((x) => B.getParent(x))).size,
        info: B.getAudioInfoFromVideo(f),
      };
    });
    assert.equal(s.n, 3);
    assert.equal(s.tracks, 3);
    assert.deepEqual(s.info.map((i) => i.language).slice(0, 2), ['eng', 'deu']);
    assert.equal(s.info[0].sampleRate, 48000);
    assert.ok(Math.abs(s.info[0].numAudioPackets - 188) < 6, String(s.info[0].numAudioPackets));
    const all = await levels();
    assert.ok(
      all.every((v) => v > -30),
      all.join(),
    );
    await ev(() => {
      for (const x of sounds) {
        if (B.getInt(x, 'audio/trackIndex') !== 1) {
          B.setMuted(x, true);
        }
      }
      window.one = sounds.find((x) => B.getInt(x, 'audio/trackIndex') === 1);
    });
    let l = await levels();
    assert.ok(l[1] > -30 && l[0] < -60 && l[2] < -60, l.join());
    await ev(() => {
      E.cuts.unlink([one]);
      B.select(one);
    });
    await wait(400);
    const pick = P().getByLabel('Soundtrack');
    await pick.scrollIntoViewIfNeeded();
    await shot('soundtrack');
    await pick.selectOption('2');
    l = await levels();
    assert.ok(l[2] > -30 && l[1] < -60, l.join());
    await ev(() => {
      B.setReversed(one, true);
    });
    l = await levels();
    assert.ok(l[2] > -30 && l[1] < -60, `backwards ${l.join()}`);
  });
  await test('sizes of one file: small in the preview, large in the export', async () => {
    await open('?empty');
    const big = await file('big.mp4', 'video/mp4', ...color('red', '1920x1080', 3), ...H264);
    const small = await file('small.mp4', 'video/mp4', ...color('blue', '320x180', 3), ...H264);
    const png = await file('big.png', 'image/png', ...color('red', '1920x1080', 1), '-frames:v', '1');
    const tiny = await file('tiny.png', 'image/png', ...color('blue', '320x180', 1), '-frames:v', '1');
    await ev(
      async ([big, small]) => {
        window.v = await B.addVideo(big, 1920, 1080);
        await B.addVideoFileURIToSourceSet(v, 'fill/video/sourceSet', small);
        engine.editor.addUndoStep();
      },
      [big, small],
    );
    assert.deepEqual(
      await ev(() => B.getSourceSet(v, 'fill/video/sourceSet').map((s) => s.width)),
      [1920, 320],
    );
    const seen = async () => {
      const c = await pixel();
      return c[0] > 150 ? 'big' : c[2] > 150 ? 'small' : c.join();
    };
    const until = async (what) => {
      for (let i = 0; i < 40; i++) {
        if ((await seen()) === what) {
          return;
        }
        await wait(100);
      }
      assert.fail(`shows ${await seen()}, not ${what}`);
    };
    await ev(() => editor.ui.setGlobalStateValue('nle.quality', 1));
    await until('big');
    await ev(() => editor.ui.setGlobalStateValue('nle.quality', 0.25));
    await until('small');
    const made = await ev(async () => {
      const u = URL.createObjectURL(
        await B.exportVideo(E.page(), { targetWidth: 320, targetHeight: 180, duration: 0.5 }),
      );
      for await (const f of engine.runtime.readFrames(u, [0.2], 40)) {
        return [...f.image.data.slice(3000, 3003)];
      }
    });
    assert.ok(made[0] > 150, `export ${made}`);
    await ev(
      async ([png, tiny]) => {
        B.destroy(v);
        window.i = await B.addImage(png, { timeline: { duration: 3 } });
        await B.addImageFileURIToSourceSet(i, 'fill/image/sourceSet', tiny);
        engine.editor.addUndoStep();
      },
      [png, tiny],
    );
    await until('small');
    await ev(() => editor.ui.setGlobalStateValue('nle.quality', 1));
    await until('big');
  });
  await test('exports made in parts are joined without encoding again', async () => {
    await open('');
    const r = await ev(async () => {
      const p = E.page();
      const o = { targetWidth: 640, targetHeight: 360, framerate: 30 };
      const parts = [];
      for (const t of [0, 1, 2]) {
        parts.push(URL.createObjectURL(await B.exportVideo(p, { ...o, timeOffset: t, duration: 1 })));
      }
      const sound = await B.exportAudio(p, { mimeType: 'audio/mp4', duration: 3 });
      const whole = await B.exportVideo(p, { ...o, duration: 3 });
      const audioURI = engine.editor.createBuffer();
      engine.editor.setBufferData(audioURI, 0, new Uint8Array(await sound.arrayBuffer()));
      const steps = [];
      const film = await B.joinVideos(parts, { audioURI, onProgress: (n, all) => steps.push([n, all]) });
      const u = URL.createObjectURL(film);
      const w = URL.createObjectURL(whole);
      const info = await engine.runtime.describe(u);
      const far = [];
      for (const t of [0.5, 1.02, 1.5, 2.02, 2.9]) {
        const get = async (x) => {
          for await (const f of engine.runtime.readFrames(x, [t], 90)) {
            return f.image.data;
          }
        };
        const [a, b] = [await get(u), await get(w)];
        let s = 0;
        for (let i = 0; i < a.length; i++) {
          s += Math.abs(a[i] - b[i]);
        }
        far.push(s / a.length);
      }
      const other = URL.createObjectURL(
        await B.exportVideo(p, { targetWidth: 320, targetHeight: 180, framerate: 30, duration: 0.5 }),
      );
      const no = await B.joinVideos([parts[0], other]).then(
        () => 'joined',
        (e) => e.message,
      );
      const stop = new AbortController();
      stop.abort();
      const aborted = await B.joinVideos(parts, { abortSignal: stop.signal }).then(
        () => 'joined',
        () => 'stopped',
      );
      return { info, far, no, aborted, last: steps.at(-1), frames: steps.length };
    });
    near(r.info.duration, 3, 0.05);
    near(r.info.fps, 30, 0.1);
    assert.ok(r.info.hasAudio);
    assert.ok(
      r.far.every((d) => d < 4),
      r.far.join(),
    );
    assert.match(r.no, /Part 2/);
    assert.equal(r.aborted, 'stopped');
    assert.equal(r.last[0], r.last[1]);
    assert.ok(r.frames >= 90);
  });
  await test('one clip plays on its own while the rest stands still', async () => {
    await open('?empty');
    const count = (n) =>
      file(
        n,
        'video/mp4',
        '-f',
        'lavfi',
        '-i',
        "color=black:s=320x180:r=30:d=4,geq=lum='16+T*50':cb=128:cr=128",
        ...H264,
      );
    const [a, b] = [await count('ramp-a.mp4'), await count('ramp-b.mp4')];
    await ev(
      async ([a, b]) => {
        window.a = await B.addVideo(a, 960, 1080, { x: 0, y: 0, size: { width: 960, height: 1080 } });
        window.b = await B.addVideo(b, 960, 1080, { x: 960, y: 0, size: { width: 960, height: 1080 } });
        engine.editor.addUndoStep();
        B.setPlaybackTime(E.page(), 1);
      },
      [a, b],
    );
    await wait(900);
    const both = async () => [(await pixel(0.25))[0], (await pixel(0.75))[0]];
    const [a0, b0] = await both();
    assert.ok(a0 > 30 && Math.abs(a0 - b0) < 8, `${a0} ${b0}`);
    await ev(() => {
      B.setSoloPlaybackEnabled(B.getFill(a), true);
      B.setPlaying(B.getFill(a), true);
    });
    await wait(1300);
    const mid = await ev(() => [
      B.isPlaying(B.getFill(a)),
      B.getPlaybackTime(B.getFill(a)),
      B.getPlaybackTime(E.page()),
      B.isSoloPlaybackEnabled(a),
    ]);
    await ev(() => B.setPlaying(B.getFill(a), false));
    await wait(500);
    assert.equal(mid[0], true);
    assert.ok(mid[1] > 1.5, String(mid[1]));
    assert.equal(mid[2], 1);
    assert.equal(mid[3], true);
    const [a1, b1] = await both();
    assert.ok(a1 > a0 + 25, `plays: ${a0} to ${a1}`);
    assert.ok(Math.abs(b1 - b0) < 8, `stands still: ${b0} to ${b1}`);
    await ev(() => B.setPlaybackTime(a, 3));
    await wait(700);
    assert.ok((await both())[0] > a0 + 60, 'goes where it is told');
    await ev(() => B.setSoloPlaybackEnabled(a, false));
    await wait(700);
    const [a2, b2] = await both();
    assert.ok(Math.abs(a2 - a0) < 8 && Math.abs(b2 - b0) < 8, `back where it was: ${a2} ${b2}`);
    await ev(() => {
      B.setSoloPlaybackEnabled(a, true);
      B.setPlaybackTime(a, 3.5);
      B.setPlaying(a, true);
    });
    await wait(1500);
    assert.deepEqual(
      await ev(() => [B.isPlaying(a), B.getPlaybackTime(a), B.getPlaybackTime(E.page())]),
      [false, 0, 1],
      'ends at its end',
    );
    assert.equal(await ev(() => engine.runtime.lastError), null);
  });
  await test('masks and text animators draw what they were given', async () => {
    await open('?empty');
    const r = await ev(async () => {
      const p = E.page();
      const g = B.create('graphic', true);
      B.setShape(g, B.createShape('rect', true));
      B.setFill(g, B.createFill('color', true));
      B.setFillSolidColor(g, 1, 0, 0, 1);
      B.setSize(g, 1920, 1080);
      B.setDuration(g, 3);
      B.appendChild(p, g);
      const look = async (...at) => {
        const b = await createImageBitmap(await B.export(p, { time: 1, mimeType: 'image/png' }));
        const c = new OffscreenCanvas(b.width, b.height).getContext('2d');
        c.drawImage(b, 0, 0);
        return at.map(([x, y]) => c.getImageData(x, y, 1, 1).data[0] > 127);
      };
      const m = B.createMask();
      B.appendMask(g, m);
      const spots = [
        [960, 540],
        [100, 60],
        [960, 60],
      ];
      const none = await look(...spots);
      B.setShape(m, B.createShape('ellipse', true));
      const round = await look(...spots);
      const s = B.createShape('rect', true);
      for (const c of ['TL', 'TR', 'BL', 'BR']) {
        B.setFloat(s, `shape/rect/cornerRadius${c}`, 300);
      }
      B.setShape(m, s);
      const soft = await look(...spots);
      B.setBool(m, 'mask/inverted', true);
      const turned = await look(...spots);
      B.destroy(g);
      const t = B.create('text', true);
      B.replaceText(t, 'II II');
      B.setTextFontSize(t, 300);
      B.setTextColor(t, { r: 1, g: 0, b: 0, a: 1 });
      B.setPosition(t, 200, 400);
      B.setDuration(t, 3);
      B.appendChild(p, t);
      const box = async () => {
        const b = await createImageBitmap(await B.export(p, { time: 1, mimeType: 'image/png' }));
        const c = new OffscreenCanvas(b.width, b.height).getContext('2d');
        c.drawImage(b, 0, 0);
        const d = c.getImageData(0, 0, 1920, 1080).data;
        const top = [1e4, 1e4];
        const w = B.getFrameWidth?.(t) ?? 800;
        const mid = [1e4, 0];
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 127) {
            const x = (i / 4) % 1920;
            mid[0] = Math.min(mid[0], x);
            mid[1] = Math.max(mid[1], x);
          }
        }
        const m = (mid[0] + mid[1]) / 2;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 127) {
            const x = (i / 4) % 1920;
            const y = Math.floor(i / 7680);
            const k = x < m ? 0 : 1;
            top[k] = Math.min(top[k], y);
          }
        }
        return top;
      };
      const rest = await box();
      const an = B.createTextAnimator();
      B.setEnum(an, 'text_animator/selectorBasedOn', 'Words');
      B.setFloat(an, 'text_animator/positionY', -100);
      B.setFloat(an, 'text_animator/selectorEnd', 0.5);
      B.appendTextAnimator(t, an);
      const moved = await box();
      return { none, round, soft, turned, rest, moved };
    });
    assert.deepEqual(r.none, [true, true, true], 'no shape, no mask');
    assert.deepEqual(r.round, [true, false, true]);
    assert.deepEqual(r.soft, [true, false, true]);
    assert.deepEqual(r.turned, [false, true, false]);
    near(r.rest[0] - r.moved[0], 100, 2, 'the first word moves by page units');
    near(r.moved[1], r.rest[1], 1, 'the second stays');
  });
  await test('WebM: the right frame wherever the playhead stands, in stills, the preview and backwards', async () => {
    await open('?empty');
    const frames = [
      '-f',
      'lavfi',
      '-i',
      "nullsrc=s=320x180:r=24:d=3,geq=lum='16+219*mod(floor(N/pow(2,floor(X/40))),2)':cb=128:cr=128",
    ];
    const webm = await file(
      'count.webm',
      'video/webm',
      ...frames,
      ...tone(500, 3),
      '-c:v',
      'libvpx-vp9',
      '-b:v',
      '800k',
      '-g',
      '48',
      '-c:a',
      'libopus',
    );
    const r = await ev(async (uri) => {
      B.setFloat(S.get(), 'scene/frameRate', 24);
      const p = E.page();
      const c = new OffscreenCanvas(320, 180).getContext('2d');
      const read = (i) => {
        c.drawImage(i, 0, 0, 320, 180);
        const d = c.getImageData(0, 90, 320, 1).data;
        let n = 0;
        for (let k = 0; k < 8; k++) {
          if (d[(k * 40 + 20) * 4] > 128) {
            n |= 1 << k;
          }
        }
        return n;
      };
      const wrong = [];
      const id = await editor.commands.run('clip.media', { uri, kind: 'video', start: 0 });
      const still = async (f) =>
        read(
          await createImageBitmap(
            await B.export(p, { time: f / 24, mimeType: 'image/png', targetWidth: 320, targetHeight: 180 }),
          ),
        );
      for (let f = 0; f < 14; f++) {
        const n = await still(f);
        if (n !== f) {
          wrong.push(`still ${f}: ${n}`);
        }
      }
      for (const f of [1, 4, 7, 40]) {
        B.setPlaybackTime(p, f / 24);
        await new Promise((r) => setTimeout(r, 500));
        const n = await new Promise((ok) => {
          const off = engine.runtime.watchFrames((v) => {
            ok(read(v));
            setTimeout(() => off());
          });
        });
        if (n !== f) {
          wrong.push(`preview ${f}: ${n}`);
        }
      }
      return { wrong, sound: B.getAudioInfoFromVideo(engine.edits.mediaOf(id))[0].audioCodec };
    }, webm);
    assert.deepEqual(r, { wrong: [], sound: 'opus' });
  });
  await test('light copies: made for films with few whole frames, exact to the frame, for the picture only, never in exports', async () => {
    await open('?empty');
    const frames = [
      '-f',
      'lavfi',
      '-i',
      "nullsrc=s=1920x1080:r=24:d=11,geq=lum='16+219*mod(floor(N/pow(2,floor(X/240))),2)':cb=128:cr=128",
    ];
    const webm = await file(
      'far.webm',
      'video/webm',
      ...frames,
      ...tone(500, 11),
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-b:v',
      '2M',
      '-g',
      '240',
      '-c:a',
      'libopus',
    );
    const near_ = await file('near.mp4', 'video/mp4', ...color('navy', '320x180', 11), ...H264, '-g', '12');
    await ev(
      async ([a, b]) => {
        B.setFloat(S.get(), 'scene/frameRate', 24);
        window.far = a;
        window.nearby = b;
        await editor.commands.run('clip.media', { uri: a, kind: 'video', start: 0 });
        await editor.commands.run('clip.media', { uri: b, kind: 'video', start: 12 });
      },
      [webm, near_],
    );
    await P().waitForFunction(() => engine.runtime.proxies.has(far) && !editor.copies.now, null, {
      timeout: 90000,
    });
    await wait(1500);
    const r = await ev(async () => {
      const p = E.page();
      const c = new OffscreenCanvas(320, 180).getContext('2d');
      const read = (i) => {
        c.drawImage(i, 0, 0, 320, 180);
        const d = c.getImageData(0, 90, 320, 1).data;
        let n = 0;
        for (let k = 0; k < 8; k++) {
          if (d[(k * 40 + 20) * 4] > 128) {
            n |= 1 << k;
          }
        }
        return n;
      };
      const wrong = [];
      const info = await engine.runtime.probe(engine.runtime.proxies.get(far));
      for (const f of [1, 4, 7, 61, 100, 130, 215]) {
        B.setPlaybackTime(p, f / 24);
        const look = () =>
          new Promise((ok) => {
            const off = engine.runtime.watchFrames((v) => {
              ok(read(v));
              setTimeout(() => off());
            });
          });
        let n = -1;
        for (let k = 0; k < 12; k++) {
          await new Promise((r) => setTimeout(r, 300));
          const now = await look();
          if (now === n) {
            break;
          }
          n = now;
        }
        if (n !== f) {
          wrong.push(`${f}: ${n}`);
        }
      }
      let top = 0;
      B.setPlaybackTime(p, 3);
      B.setPlaying(p, true);
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 100));
        top = Math.max(top, ...engine.runtime.soundLevel(p));
      }
      B.setPlaying(p, false);
      const read_ = [];
      const f0 = window.fetch;
      window.fetch = (u, o) => {
        read_.push(String(u?.url ?? u));
        return f0(u, o);
      };
      await B.exportVideo(p, { targetWidth: 1920, targetHeight: 1080, duration: 0.2 });
      window.fetch = f0;
      return {
        wrong,
        top,
        size: [info.width, info.height, info.hasAudio],
        skipped: !engine.runtime.proxies.has(nearby),
        exports: !read_.includes(engine.runtime.proxies.get(far)),
      };
    });
    assert.deepEqual(r.wrong, []);
    assert.ok(r.top > 0.05, `sound ${r.top}`);
    assert.deepEqual(r.size, [1280, 720, false]);
    assert.ok(r.skipped, 'an easy film is left alone');
    assert.ok(r.exports, 'exports read the original');
    await P().getByRole('button', { name: 'View' }).first().click();
    await $('.menu [data-id="light"], [data-id="light"]').first().click();
    assert.equal(await ev(() => engine.runtime.usesProxies), false);
  });
  await test('a waveform keeps time in a sound longer than seven minutes', async () => {
    await open('?empty');
    const long = await file(
      'long.webm',
      'audio/webm',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='if(between(t,450,460),0.5*sin(3000*t),0)':s=48000:d=500",
      '-c:a',
      'libopus',
      '-b:a',
      '24k',
    );
    const [from, to] = await ev(async (uri) => {
      const id = await editor.commands.run('clip.media', { uri, kind: 'audio', start: 0 });
      const p = await B.getAudioPeaks(id);
      const on = [...p].map((v, i) => (v > 0.2 ? i : -1)).filter((i) => i >= 0);
      return [on[0] / 50, on.at(-1) / 50];
    }, long);
    near(from, 450, 0.1, 'start');
    near(to, 460, 0.1, 'end');
  });
  await test('films play from a server that always sends the whole file', async () => {
    const asked = [];
    await open('?empty');
    await P()
      .context()
      .route('**/tide.mp4', async (r) => {
        asked.push(1);
        await r.fulfill({
          status: 200,
          contentType: 'video/mp4',
          body: readFileSync(new URL('./page/public/tide.mp4', import.meta.url)),
        });
      });
    const r = await ev(async () => {
      const p = E.page();
      await editor.commands.run('clip.media', { uri: 'tide.mp4', kind: 'video', start: 0 });
      const at = async (time) =>
        (await B.export(p, { time, mimeType: 'image/png', targetWidth: 160, targetHeight: 90 })).size;
      return [await at(6), await at(1), await at(5), engine.runtime.lastError];
    });
    assert.ok(
      r.slice(0, 3).every((n) => n > 500),
      r.join(),
    );
    assert.equal(r[3], null);
    assert.equal(asked.length, 1, 'fetched once');
  });
}
