/** Captions, styled text, templates and the rest of the round after 0.13. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function parity({ test, open, ev, clip, near, shot, page, out }) {
  const P = () => page();
  const wait = (ms = 150) => P().waitForTimeout(ms);
  const at = (s) => P().locator(s);
  /** How many pixels of the frame at a time are near a color, in a box given as fractions. */
  const count = (time, rgb, box = [0, 0, 1, 1], slack = 40) =>
    ev(
      async ([time, rgb, box, slack]) => {
        const b = await createImageBitmap(
          await B.export(E.page(), { time, mimeType: 'image/png', targetWidth: 960, targetHeight: 540 }),
        );
        const c = new OffscreenCanvas(b.width, b.height);
        const x = c.getContext('2d');
        x.drawImage(b, 0, 0);
        const d = x.getImageData(
          box[0] * b.width,
          box[1] * b.height,
          (box[2] - box[0]) * b.width,
          (box[3] - box[1]) * b.height,
        ).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (
            Math.abs(d[i] - rgb[0]) < slack &&
            Math.abs(d[i + 1] - rgb[1]) < slack &&
            Math.abs(d[i + 2] - rgb[2]) < slack
          ) {
            n++;
          }
        }
        return n;
      },
      [time, rgb, box, slack],
    );
  const words = (s, from = 0, each = 0.5) =>
    s.split(' ').map((text, i) => ({ text, start: from + i * each, end: from + (i + 0.9) * each }));

  await test('captions: made from sound, styled, retimed and saved', async () => {
    await open('?ui=default');
    await at('.dock [data-id="captions-panel"]').click();
    await at('.captions-panel [data-id="listen"]').click();
    await at('.caption-list li').first().waitFor({ timeout: 20000 });
    const n = await at('.caption-list li').count();
    assert.ok(n >= 2, String(n));
    await at('[data-style="karaoke"]').click();
    await wait();
    await shot('captions-panel');
    assert.equal(
      await ev(() => B.getEnum(E.captions.list(E.captions.current())[0], 'text/highlight/mode')),
      'Spoken',
    );
    await at('.captions-panel [data-id="length"]').selectOption({ label: 'Short' });
    await wait();
    assert.ok((await at('.caption-list li').count()) > n);
    const area = at('.caption-list textarea').first();
    await area.fill('These are really mine');
    await area.press('End');
    await wait();
    assert.equal(await ev(() => B.getTextTimings(E.captions.list(E.captions.current())[0]).length), 4);
    const m = await at('.caption-list li').count();
    await area.evaluate((e) => {
      e.focus();
      e.setSelectionRange(10, 10);
    });
    await area.press('Enter');
    await wait();
    assert.equal(await at('.caption-list li').count(), m + 1);
    assert.deepEqual(
      await at('.caption-list textarea').evaluateAll((l) => l.slice(0, 2).map((x) => x.value)),
      ['These are', 'really mine'],
    );
    await P().keyboard.press('Backspace');
    await wait();
    assert.equal(await at('.caption-list textarea').first().inputValue(), 'These are really mine');
    const save = P().waitForEvent('download');
    await at('.captions-panel [data-id="vtt"]').click();
    const f = readFileSync(await (await save).path(), 'utf8');
    assert.match(f, /^WEBVTT\n\n00:00:00\.000 --> .*\nThese <00:00:/);
    await ev(() => engine.editor.undo());
    await wait();
    assert.equal(await at('.caption-list li').count(), m + 1);
  });
  await test('captions: the word being said lights up, in the picture that is exported', async () => {
    await open('?empty');
    await ev(async (w) => {
      await editor.commands.run('caption.add', {
        cues: [{ start: 0, end: 2, text: 'red green blue gold', words: w }],
        style: 'clean',
      });
      const [c] = E.captions.list(E.captions.current());
      B.setBool(c, 'dropShadow/enabled', false);
      B.setEnum(c, 'text/highlight/mode', 'Word');
      B.setColor(c, 'text/highlight/color', { r: 0, g: 1, b: 0, a: 1 });
    }, words('red green blue gold'));
    const middle = async (t) => {
      const r = [];
      for (let i = 0; i < 4; i++) {
        const [a, z] = await ev(
          ([i]) => {
            const c = E.captions.list(E.captions.current())[0];
            const b = engine.runtime.evaluator.bounds(c, 0.1);
            return [(b.x + (b.width * i) / 4) / 1920, (b.x + (b.width * (i + 1)) / 4) / 1920];
          },
          [i],
        );
        r.push(await count(t, [0, 255, 0], [a, 0.5, z, 1]));
      }
      return r.indexOf(Math.max(...r));
    };
    const seen = [];
    for (const t of [0.2, 0.7, 1.2, 1.7]) {
      seen.push(await middle(t));
    }
    assert.deepEqual(seen, [0, 1, 2, 3]);
    await ev(() => B.setEnum(E.captions.list(E.captions.current())[0], 'text/highlight/mode', 'Spoken'));
    const early = await count(0.2, [0, 255, 0]);
    const late = await count(1.8, [0, 255, 0]);
    assert.ok(late > early * 2.5, `${early} ${late}`);
    await ev(() => B.setEnum(E.captions.list(E.captions.current())[0], 'text/highlight/mode', 'Reveal'));
    assert.equal(await count(0.2, [255, 255, 255], [0.52, 0.5, 1, 1]), 0);
    assert.ok((await count(1.9, [255, 255, 255], [0.5, 0.5, 1, 1])) > 50);
    for (const [i, s] of (await ev(() => E.captions.styles().map((x) => x.id))).entries()) {
      await ev((s) => {
        E.captions.style(s);
        B.setPlaybackTime(E.page(), 0.7);
      }, s);
      await wait(80);
      if (i > 1) {
        await shot(`caption-${s}`);
      }
    }
    assert.ok((await count(0.7, [255, 243, 196], [0, 0.5, 1, 1], 50)) > 30);
  });
  await test('text: styles go to the letters selected on the canvas', async () => {
    await open('?empty&side=design');
    const id = await ev(async () => {
      const t = await editor.commands.run('clip.text', { text: 'Big news today', start: 0, duration: 4 });
      B.setTextFontSize(t, 200);
      B.setPosition(t, 200, 400);
      engine.store.select([t]);
      B.setPlaybackTime(E.page(), 1);
      return t;
    });
    await wait(300);
    const plain = await ev((id) => [B.getFrameWidth(id), B.getFrameHeight(id)], id);
    await ev((id) => B.setTextColor(id, { r: 1, g: 1, b: 1, a: 1 }, 0, 3), id);
    const pieces = await ev((id) => [B.getFrameWidth(id), B.getFrameHeight(id)], id);
    assert.ok(Math.abs(pieces[0] - plain[0]) < 3 && Math.abs(pieces[1] - plain[1]) < 1, `${plain} ${pieces}`);
    const spot = await ev((id) => {
      const b = engine.runtime.evaluator.bounds(id, 1);
      const r = editor.root.shadowRoot.querySelector('.stage').getBoundingClientRect();
      const z = engine.scene.getZoomLevel();
      return [r.x + (b.x + b.width / 2) * z, r.y + (b.y + b.height / 2) * z];
    }, id);
    await P().mouse.dblclick(...spot);
    await at('textarea.typing').waitFor();
    await at('textarea.typing').evaluate((e) => {
      e.setSelectionRange(4, 8);
      e.dispatchEvent(new Event('select'));
    });
    await wait();
    assert.match(await at('.panel.right').innerText(), /Styling “news”/);
    await at('.panel.right [data-id="underline"]').click();
    await at('.panel.right [data-id="caps"]').click();
    await at('.panel.right [data-id="italic"]').click();
    await wait();
    await ev((id) => B.setTextColor(id, { r: 1, g: 0, b: 0, a: 1 }), id);
    await wait();
    await shot('text-styles');
    const runs = await ev(
      (id) =>
        B.getTextRuns(id).map((r) => [r.text, r.fontStyle, r.textCase, r.decoration.lines[0], r.color.g]),
      id,
    );
    assert.deepEqual(
      runs,
      [
        ['Big', 'normal', 'Normal', 'None', 1],
        [' ', 'normal', 'Normal', 'None', 1],
        ['news', 'italic', 'Uppercase', 'Underline', 0],
        [' today', 'normal', 'Normal', 'None', 1],
      ].filter((r) => r[0] !== ' ' || runs.length === 4),
    );
    await ev((id) => {
      B.setTextCursorRange(null);
      B.setTextFontSize(id, 320, {}, 4, 8);
    }, id);
    assert.ok((await count(1, [255, 0, 0])) > 400);
    assert.ok((await count(1, [255, 255, 255])) > 400);
    await ev((id) => {
      const a = B.createAnimation('letters_text', true);
      B.setInAnimation(id, a);
    }, id);
    assert.ok((await count(0.4, [255, 0, 0])) < (await count(2, [255, 0, 0])));
  });
  await test('text: lists hang, and an uploaded font is used and kept', async () => {
    await open('?empty&side=design');
    const id = await ev(async () => {
      const t = await editor.commands.run('clip.text', {
        text: 'First thing to do\nSecond thing',
        start: 0,
        duration: 4,
      });
      B.setPosition(t, 200, 200);
      B.setWidthMode(t, 'Absolute');
      B.setWidth(t, 520);
      engine.store.select([t]);
      B.setPlaybackTime(E.page(), 1);
      return t;
    });
    await wait(300);
    await at('.panel.right [data-id="Ordered"]').click();
    await wait();
    await shot('text-list');
    assert.deepEqual(await ev((id) => [0, 1].map((i) => B.getTextListStyle(id, i)), id), [
      'Ordered',
      'Ordered',
    ]);
    assert.ok((await count(1, [255, 255, 255], [0.1, 0.1, 0.14, 0.8])) > 20, 'numbers are drawn');
    const font = process.env.TEST_FONT ?? '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf';
    let there = true;
    try {
      readFileSync(font);
    } catch {
      there = false;
    }
    if (!there) {
      console.log('      no font file to try');
      return;
    }
    const w = await ev((id) => {
      B.setWidthMode(id, 'Auto');
      return B.getFrameWidth(id);
    }, id);
    const pick = P().waitForEvent('filechooser');
    const box = at('.panel.right [data-id="font"] select, .panel.right select[data-id="font"]').first();
    if (await box.count()) {
      await box.selectOption('upload');
    } else {
      await at('.panel.right [data-id="font"]').first().click();
      await P().getByText('Add a font…').click();
    }
    await (await pick).setFiles(font);
    await wait(700);
    assert.equal(await ev((id) => B.getTypeface(id).name, id), 'DejaVu Serif');
    assert.notEqual(Math.round(await ev((id) => B.getFrameWidth(id), id)), Math.round(w));
  });
  await test('templates: made by one person, filled in by another', async () => {
    await open('?ui=advanced&side=design');
    await clip('Morning light').click();
    await wait();
    await at('.panel.right [role=tab]').first().click();
    if (!(await at('.panel.right').getByText('Others can change this').count())) {
      await P().getByRole('button', { name: 'Template', exact: true }).click();
    }
    await at('.panel.right').getByText('Others can change this').click();
    await wait();
    await ev(() => {
      engine.variable.setColor('ring', { r: 1, g: 0, b: 0, a: 1 });
      B.setVariableBinding(byName('Ring'), 'stroke/color', 'ring');
      E.templates.open(byName('Dawn'));
      engine.editor.addUndoStep();
    });
    await wait();
    await at('.dock [data-id="template"]').click();
    await at('.fill-field').first().waitFor();
    assert.deepEqual(await at('.fill-field').evaluateAll((l) => l.map((x) => x.dataset.field)), [
      'ring',
      'Dawn',
      'Morning light',
    ]);
    await shot('template-maker');
    await at('[data-id="try"]').click();
    await wait(300);
    await shot('template-user');
    assert.equal(await at('.dock [data-id="media"]').count(), 0);
    assert.equal(await at('.dock [data-id="template"]').count(), 1);
    await at('[data-field="Morning light"] textarea').fill('Evening light');
    await at('[data-field="Morning light"] textarea').blur();
    assert.equal(
      await ev(() => B.getString(E.templates.fields().find((f) => f.kind === 'text').clip, 'text/text')),
      'Evening light',
    );
    const x = await ev(() => engine.runtime.evaluator.start(byName('Tide')));
    const b = await clip('Tide').boundingBox();
    await P().mouse.move(b.x + 40, b.y + 20);
    await P().mouse.down();
    await P().mouse.move(b.x + 140, b.y + 20, { steps: 5 });
    await P().mouse.up();
    await wait();
    assert.equal(await ev(() => engine.runtime.evaluator.start(byName('Tide'))), x);
    await ev(() => {
      B.setOpacity(byName('Ring'), 0.1);
      engine.editor.addUndoStep();
    });
    await wait();
    assert.ok((await ev(() => B.getOpacity(byName('Ring')))) > 0.5);
    await at('.toast, .notification, [role=status]')
      .filter({ hasText: 'locked' })
      .first()
      .waitFor({ timeout: 3000 });
    const png = await ev(async () => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d');
      g.fillStyle = '#00ff00';
      g.fillRect(0, 0, 640, 360);
      return c.toDataURL().split(',')[1];
    });
    writeFileSync(join(out, 'green.png'), Buffer.from(png, 'base64'));
    const pick = P().waitForEvent('filechooser');
    await at('[data-field="Dawn"] .fill-media').click();
    await (await pick).setFiles(join(out, 'green.png'));
    await wait(700);
    assert.ok((await count(0.1, [0, 255, 0])) > 50000);
    await at('[data-id="untry"]').click();
    await wait();
    assert.equal(await at('.dock [data-id="media"]').count(), 1);
  });
  await test('templates: each ready-made one draws, and fits any frame', async () => {
    await open('?empty&ui=default');
    await at('.dock [data-id="templates"]').click();
    await wait(300);
    await shot('template-shelf');
    const names = await at('.card.template button[draggable]').evaluateAll((l) =>
      l.map((x) => x.getAttribute('aria-label')),
    );
    assert.equal(names.length, 7);
    for (const [w, h] of [
      [1920, 1080],
      [1080, 1920],
    ]) {
      for (const [i, n] of names.entries()) {
        await ev(
          async ([w, h]) => {
            await editor.createVideoScene({ width: w, height: h });
          },
          [w, h],
        );
        await wait(100);
        await at('.card.template button[draggable]').nth(i).click();
        await P().waitForFunction(() => E.templates.fields().length > 0);
        await ev(() => B.setPlaybackTime(E.page(), 2.5));
        await wait(250);
        await ev(() => engine.store.select([]));
        await wait(60);
        await shot(`starter-${w > h ? 'wide' : 'tall'}-${i}`);
        const out = await ev(() => {
          const ev = engine.runtime.evaluator;
          const p = E.page();
          return E.templates
            .fields()
            .filter((f) => f.clip)
            .flatMap((f) => {
              const b = ev.bounds(f.clip, 2.5);
              return b.x < -1 ||
                b.y < -1 ||
                b.x + b.width > B.getWidth(p) + 1 ||
                b.y + b.height > B.getHeight(p) + 1
                ? [f.name]
                : [];
            });
        });
        assert.deepEqual(out, [], `${n} at ${w}×${h}`);
      }
    }
    await at('.clip').first().click();
    await wait();
  });
  await test('templates: the film leader counts to the frame, pops once and pushes the picture back', async () => {
    for (const rate of [23.976, 25, 30]) {
      await open('?empty&ui=advanced');
      await ev((rate) => B.setFloat(S.get(), 'scene/frameRate', rate), rate);
      await ev(async () => {
        window.film = await editor.commands.run('clip.media', { uri: 'surf.mp4', kind: 'video', start: 0 });
      });
      await at('.dock [data-id="templates"]').click();
      await P().getByRole('button', { name: 'Academy leader' }).first().click();
      await P().waitForFunction(() => B.findByName('2-pop').length > 1);
      await wait(300);
      const n = Math.round(rate);
      const start = await ev(() => engine.runtime.evaluator.start(film));
      assert.ok(Math.abs(start * rate - 8 * n) < 1e-6, `picture starts at frame ${start * rate}`);
      // What is drawn, frame by frame: the shade left and right of the top, black, and which number is up.
      const see = (f) =>
        ev(
          async (t) => {
            const b = await createImageBitmap(
              await B.export(E.page(), {
                time: t,
                mimeType: 'image/png',
                targetWidth: 480,
                targetHeight: 270,
              }),
            );
            const c = new OffscreenCanvas(480, 270).getContext('2d');
            c.drawImage(b, 0, 0);
            const px = (x, y) => c.getImageData(x, y, 1, 1).data[0];
            const ev_ = engine.runtime.evaluator;
            const up = B.findByType('text')
              .filter((x) => /^[2-8]$/.test(B.getName(x)) && ev_.page(x) === E.page() && ev_.isActive(x, t))
              .map((x) => B.getName(x))
              .join();
            return { right: px(450, 40), low: px(450, 230), left: px(30, 230), high: px(30, 40), up };
          },
          (f + 0.5) / rate,
        );
      const light = (v) => v > 150;
      const dark = (v) => v > 100 && v < 145;
      const q = (k, f) => k * n + Math.round(f * n);
      const s = await see(0);
      assert.equal(s.up, '');
      assert.ok(light(s.right), JSON.stringify(s));
      assert.equal((await see(1)).up, '8');
      assert.equal((await see(n - 1)).up, '8');
      assert.equal((await see(n)).up, '7');
      const half = await see(q(3, 0.5));
      assert.equal(half.up, '5');
      assert.ok(
        dark(half.right) && dark(half.low) && light(half.left) && light(half.high),
        `clockwise from the top ${JSON.stringify(half)}`,
      );
      // The edge of the shade hides under the crosshair all the way in: left and right of the line are the two plain greys.
      const edge = await ev(
        async (t) => {
          const b = await createImageBitmap(
            await B.export(E.page(), {
              time: t,
              mimeType: 'image/png',
              targetWidth: 1920,
              targetHeight: 1080,
            }),
          );
          const c = new OffscreenCanvas(1920, 1080).getContext('2d');
          c.drawImage(b, 0, 0);
          const px = (x, y) => c.getImageData(x, y, 1, 1).data[0];
          return [20, 100, 200].map((y) => [px(957, y), px(962, y)]);
        },
        (n + Math.round(n * 0.4) + 0.5) / rate,
      );
      for (const [l, r] of edge) {
        near(l, 170, 2, 'light up to the line');
        near(r, 128, 2, 'shade from the line');
      }
      const middle = await ev(
        async (t) => {
          const b = await createImageBitmap(await B.export(E.page(), { time: t, mimeType: 'image/png' }));
          const W = b.width;
          const H = b.height;
          const c = new OffscreenCanvas(W, H).getContext('2d');
          c.drawImage(b, 0, 0);
          const d = c.getImageData(0, 0, W, H).data;
          let top = 1e9;
          let low = 0;
          for (let y = 0; y < H; y++) {
            let n = 0;
            for (let x = 0; x < W; x++) {
              if (d[(y * W + x) * 4] < 60) {
                n++;
              }
            }
            if (n > H * 0.05 && n < W * 0.5) {
              top = Math.min(top, y);
              low = Math.max(low, y);
            }
          }
          return (top + low) / 2 / H;
        },
        (5 * n + 0.5) / rate,
      );
      near(middle, 0.5, 0.012, 'the number sits in the middle');
      const two = await see(6 * n);
      const after = await see(6 * n + 1);
      const last = await see(8 * n - 1);
      assert.equal(two.up, '2');
      assert.ok(
        two.high > 180 && two.right < 12 && two.left < 12,
        `bars behind the 2 ${JSON.stringify(two)}`,
      );
      const before = await see(6 * n - 1);
      assert.equal(before.up, '3');
      assert.ok(before.high > 100 && before.left > 100, 'no bars before the 2');
      assert.equal(after.up, '');
      assert.ok(after.right < 5 && last.right < 5, 'black until the picture');
      assert.ok(
        (await see(8 * n)).high !== last.high || (await see(8 * n)).right !== last.right,
        'then the picture',
      );
      const pop = await ev(async (rate) => {
        const m = engine.edits.mediaOf(film);
        for (const x of B.findByType('audio')) {
          if (B.getName(x) !== '2-pop') {
            B.setMuted(x, true);
          }
        }
        if (m) {
          B.setMuted(m, true);
        }
        const a = await B.exportAudio(E.page(), { sampleRate: 48000 });
        const c = new OfflineAudioContext(2, 48000, 48000);
        const d = (await c.decodeAudioData(await a.arrayBuffer())).getChannelData(0);
        let from = -1;
        let to = -1;
        let top = 0;
        let turns = 0;
        for (let i = 0; i < d.length; i++) {
          if (Math.abs(d[i]) > 0.002) {
            if (from < 0) {
              from = i;
            }
            to = i;
            top = Math.max(top, Math.abs(d[i]));
          }
        }
        for (let i = from + 1; i <= to; i++) {
          if (d[i - 1] < 0 && d[i] >= 0) {
            turns++;
          }
        }
        return {
          from: (from / 48000) * rate,
          long: ((to - from) / 48000) * rate,
          hz: turns / ((to - from) / 48000),
          db: 20 * Math.log10(top),
        };
      }, rate);
      near(pop.from, 6 * n, 0.06, 'the pop starts with the 2');
      near(pop.long, 1, 0.06, 'one frame');
      near(pop.hz, 1000, 40);
      near(pop.db, -20, 0.5);
      if (n === 24) {
        for (const [f, name] of [
          [0, 'start'],
          [Math.round(5.4 * n), 'count'],
          [6 * n, 'two'],
        ]) {
          await ev(
            (t) => {
              B.setPlaybackTime(E.page(), t);
              engine.store.select([]);
            },
            (f + 0.5) / rate,
          );
          await wait(300);
          await shot(`leader-${name}`);
        }
      }
    }
  });
  await test('reverse: every frame is the right one, in the export too', async () => {
    await open('?empty');
    const id = await ev(async () => {
      const c = await editor.commands.run('clip.media', { uri: 'surf.mp4', kind: 'video', start: 0 });
      const m = E.mediaOf(c);
      B.setTrimLength(m, 2);
      B.setDuration(c, 2);
      engine.editor.addUndoStep();
      return c;
    });
    /** A small picture of the page at a time. */
    const look = (t) =>
      ev(async (t) => {
        const b = await createImageBitmap(
          await B.export(E.page(), { time: t, mimeType: 'image/png', targetWidth: 96, targetHeight: 54 }),
        );
        const c = new OffscreenCanvas(96, 54);
        const x = c.getContext('2d');
        x.drawImage(b, 0, 0);
        return [...x.getImageData(0, 0, 96, 54).data];
      }, t);
    const far = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
    const times = [0.02, 0.5, 1.1, 1.9];
    const ahead = [];
    for (const t of times) {
      ahead.push(await look(t));
    }
    await ev((id) => editor.commands.run('clip.reverse', { clip: id }), id);
    const spread = far(ahead[0], ahead[3]);
    for (const [i, t] of times.entries()) {
      const got = await look(2 - t - 0.001);
      const d = ahead.map((a) => far(a, got));
      assert.equal(d.indexOf(Math.min(...d)), i, `${t}: ${d.map((x) => x.toFixed(2))} spread ${spread}`);
      assert.ok(d[i] < spread * 0.35 + 0.6, `${t}: ${d[i]} of ${spread}`);
    }
    await ev(() => B.setPlaybackTime(E.page(), 1));
    await wait(900);
    await shot('reverse');
    const film = await ev(async () => {
      const b = await B.exportVideo(E.page(), { targetWidth: 320, targetHeight: 180, duration: 2 });
      window.back = URL.createObjectURL(b);
      return engine.runtime.probe(window.back);
    });
    assert.ok(Math.abs(film.duration - 2) < 0.1 && film.hasAudio, JSON.stringify(film));
    const same = await ev(async () => {
      const a = [];
      const b = [];
      for await (const f of engine.runtime.readFrames('surf.mp4', [0.2, 1.8], 54)) {
        a.push(f.image.data);
      }
      for await (const f of engine.runtime.readFrames(window.back, [0.2, 1.8], 54)) {
        b.push(f.image.data);
      }
      const d = (x, y) => {
        let s = 0;
        for (let i = 0; i < x.length; i++) {
          s += Math.abs(x[i] - y[i]);
        }
        return s / x.length;
      };
      return [d(b[0], a[1]), d(b[0], a[0]), d(b[1], a[0]), d(b[1], a[1])];
    });
    assert.ok(same[0] < same[1] && same[2] < same[3], same.join());
    const played = await ev(async () => {
      const p = E.page();
      B.setPlaybackTime(p, 0);
      B.setPlaying(p, true);
      await new Promise((r) => setTimeout(r, 1200));
      const t = B.getPlaybackTime(p);
      const l = engine.runtime.soundLevel(p)[0];
      B.setPlaying(p, false);
      return [t, l, engine.runtime.lastError];
    });
    assert.ok(played[0] > 0.4 && played[2] === null, played.join());
  });
  await test('speed: voices keep their pitch in the finished file', async () => {
    await open('?empty');
    const hz = await ev(async () => {
      const rate = 48000;
      const n = rate * 4;
      const b = new DataView(new ArrayBuffer(44 + n * 2));
      const w = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
      w(0, 'RIFF');
      b.setUint32(4, 36 + n * 2, true);
      w(8, 'WAVEfmt ');
      b.setUint32(16, 16, true);
      b.setUint16(20, 1, true);
      b.setUint16(22, 1, true);
      b.setUint32(24, rate, true);
      b.setUint32(28, rate * 2, true);
      b.setUint16(32, 2, true);
      b.setUint16(34, 16, true);
      w(36, 'data');
      b.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) {
        b.setInt16(44 + i * 2, Math.sin((Math.PI * 2 * 300 * i) / rate) * 12000, true);
      }
      const uri = URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
      const c = await editor.commands.run('clip.media', { uri, kind: 'audio', start: 0 });
      await editor.commands.run('clip.speed', { clip: c, speed: 2 });
      const out = [];
      for (const on of [true, false]) {
        await editor.commands.run('clip.keep-pitch', { clip: c, on });
        const wav = await B.exportAudio(E.page(), {});
        const a = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await wav.arrayBuffer());
        const d = a.getChannelData(0);
        let k = 0;
        for (let i = rate / 2; i < rate * 1.5; i++) {
          if (d[i - 1] < 0 && d[i] >= 0) {
            k++;
          }
        }
        out.push([k, a.duration]);
      }
      return out;
    });
    assert.ok(
      Math.abs(hz[0][0] - 300) < 4 && Math.abs(hz[1][0] - 600) < 4 && Math.abs(hz[0][1] - 2) < 0.05,
      JSON.stringify(hz),
    );
  });
  await test('voiceover: a take lands where it was spoken', async () => {
    await open('?ui=default');
    await ev(() => B.setPlaybackTime(E.page(), 2));
    await at('.controls [data-id="ly.img.video.voiceover"]').click();
    await at('.voiceover [data-id="record"]:not(:disabled)').waitFor({ timeout: 8000 });
    await wait(500);
    await shot('voiceover');
    await at('.voiceover [data-id="record"]').click();
    await wait(2600 + 1500);
    await at('.voiceover [data-id="stop"]').click();
    await P().waitForFunction(() => B.findByName('Voiceover').length === 1, null, { timeout: 10000 });
    const v = await ev(() => {
      const t = B.findByName('Voiceover')[0];
      const c = B.getChildren(t)[0];
      return [engine.runtime.evaluator.start(c), B.getDuration(c), B.getTrimOffset(c)];
    });
    assert.ok(Math.abs(v[0] - 2) < 0.05 && v[1] > 0.8 && v[1] < 3 && v[2] < 1.5, v.join());
    await at('.voiceover [data-id="discard"]').click();
    await wait();
    assert.equal(await ev(() => B.findByName('Voiceover').length), 0);
  });
  await test('Lottie and SVG files become clips that move and export', async () => {
    await open('?empty');
    const doc = {
      v: '5.7.0',
      fr: 30,
      ip: 0,
      op: 60,
      w: 200,
      h: 200,
      nm: 'x',
      ddd: 0,
      assets: [],
      layers: [
        {
          ddd: 0,
          ind: 1,
          ty: 4,
          nm: 's',
          sr: 1,
          ks: {
            o: { a: 0, k: 100 },
            r: { a: 0, k: 0 },
            p: {
              a: 1,
              k: [
                { t: 0, s: [40, 100, 0], e: [160, 100, 0], i: { x: 1, y: 1 }, o: { x: 0, y: 0 } },
                { t: 60, s: [160, 100, 0] },
              ],
            },
            a: { a: 0, k: [0, 0, 0] },
            s: { a: 0, k: [100, 100, 100] },
          },
          shapes: [
            {
              ty: 'gr',
              it: [
                { ty: 'rc', d: 1, s: { a: 0, k: [50, 50] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 } },
                { ty: 'fl', c: { a: 0, k: [0, 1, 0, 1] }, o: { a: 0, k: 100 }, r: 1 },
                {
                  ty: 'tr',
                  p: { a: 0, k: [0, 0] },
                  a: { a: 0, k: [0, 0] },
                  s: { a: 0, k: [100, 100] },
                  r: { a: 0, k: 0 },
                  o: { a: 0, k: 100 },
                },
              ],
            },
          ],
          ip: 0,
          op: 60,
          st: 0,
          bm: 0,
        },
      ],
    };
    writeFileSync(join(out, 'move.json'), JSON.stringify(doc));
    writeFileSync(
      join(out, 'dot.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><circle cx="50" cy="50" r="50" fill="#ff0000"/></svg>',
    );
    const give = (n, type) =>
      ev(
        async ([text, n, type]) => {
          const d = new DataTransfer();
          d.items.add(new File([text], n, { type }));
          editor.root.shadowRoot
            .querySelector('.editor')
            .dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true }));
        },
        [readFileSync(join(out, n), 'utf8'), n, type],
      );
    await give('move.json', 'application/json');
    await P().waitForFunction(() => B.findByKind('lottie').length === 1, null, { timeout: 10000 });
    await wait(500);
    await shot('lottie');
    assert.equal(await ev(() => B.getDuration(B.findByKind('lottie')[0])), 2);
    const left = async (t) => [
      await count(t, [0, 255, 0], [0, 0, 0.5, 1]),
      await count(t, [0, 255, 0], [0.5, 0, 1, 1]),
    ];
    const a = await left(0.05);
    const b = await left(1.95);
    assert.ok(a[0] > 200 && a[1] < a[0] / 4 && b[1] > 200 && b[0] < b[1] / 4, `${a} ${b}`);
    await give('dot.svg', 'image/svg+xml');
    await P().waitForFunction(
      () => B.findByKind('image').length === 1 || engine.store.all().some((x) => x.type === 'fill/image'),
      null,
      { timeout: 10000 },
    );
    await wait(400);
    assert.ok((await count(0.5, [255, 0, 0])) > 1000);
  });
  await test('exports run while editing goes on, from the film as it was', async () => {
    await open('?empty&ui=default');
    await ev(async () => {
      const g = await editor.commands.run('clip.text', { text: 'x', start: 0, duration: 4 });
      window.t = g;
      const r = B.create('graphic', true);
      B.setShape(r, B.createShape('rect', true));
      B.setFill(r, B.createFill('color', true));
      B.setFillSolidColor(r, 0, 1, 0, 1);
      B.setSize(r, 1920, 1080);
      B.setDuration(r, 4);
      B.appendChild(E.newTrack(), r);
      window.r = r;
      engine.editor.addUndoStep();
    });
    await at('.nav [data-id="export"]').click();
    await at('.menu [data-id="go"]').click();
    await at('.export[data-status="running"]').waitFor();
    assert.equal(await at('.backdrop, [role=dialog]').count(), 0, 'nothing in the way');
    const first = P().waitForEvent('download', { timeout: 60000 });
    const during = await ev(async () => {
      B.setFillSolidColor(window.r, 1, 0, 0, 1);
      engine.editor.addUndoStep();
      const gaps = [];
      let last = performance.now();
      for (let i = 0; i < 20; i++) {
        await new Promise((ok) => requestAnimationFrame(ok));
        gaps.push(performance.now() - last);
        last = performance.now();
      }
      return [editor.exports.items[0].status, Math.max(...gaps)];
    });
    assert.equal(during[0], 'running', during.join());
    await shot('export-running');
    const d = await first;
    assert.equal(d.suggestedFilename(), 'Untitled.mp4');
    await at('.export[data-status="done"]').waitFor();
    const c = await ev(async () => {
      const out = [];
      for await (const f of engine.runtime.readFrames(
        URL.createObjectURL(editor.exports.items[0].file),
        [3.5],
        40,
      )) {
        out.push(...f.image.data.slice(0, 3));
      }
      return out;
    });
    assert.ok(c[1] > 200 && c[0] < 60, c.join());
    assert.ok((await count(1, [255, 0, 0])) > 100000, 'the edit stayed');
    await ev(() => {
      void editor.export({ mimeType: 'video/mp4' }).catch(() => {});
      void editor.export({ mimeType: 'audio/mpeg' }).catch(() => {});
    });
    await wait(100);
    assert.deepEqual(await ev(() => editor.exports.items.slice(0, 2).map((i) => i.status)), [
      'waiting',
      'running',
    ]);
    await at('.export [data-id="dismiss"]').nth(1).click();
    await wait(300);
    assert.equal(await ev(() => editor.exports.items[1].status), 'cancelled');
  });
  await test('GIF and MP3 files are what they say', async () => {
    await open('?empty');
    const r = await ev(async () => {
      await editor.commands.run('clip.media', { uri: 'music.mp3', kind: 'audio', start: 0, duration: 2 });
      const t = await editor.commands.run('clip.text', { text: 'GIF', start: 0, duration: 2 });
      B.setTextFontSize(t, 500);
      const gif = await B.exportVideo(E.page(), { mimeType: 'image/gif', targetWidth: 160 });
      const dec = new ImageDecoder({ data: await gif.arrayBuffer(), type: 'image/gif' });
      await dec.tracks.ready;
      await dec.completed;
      let us = 0;
      for (let i = 0; i < dec.tracks.selectedTrack.frameCount; i++) {
        us += (await dec.decode({ frameIndex: i })).image.duration;
      }
      const mp3 = await B.exportAudio(E.page(), { mimeType: 'audio/mpeg' });
      const a = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await mp3.arrayBuffer());
      const m4a = await engine.runtime.probe(
        URL.createObjectURL(await B.exportAudio(E.page(), { mimeType: 'audio/mp4' })),
      );
      return [
        dec.tracks.selectedTrack.frameCount,
        us / 1e6,
        a.duration,
        Math.max(...a.getChannelData(0).slice(0, 48000)),
        m4a.duration,
      ];
    });
    assert.equal(r[0], 24);
    assert.ok(
      Math.abs(r[1] - 2) < 0.03 && Math.abs(r[2] - 2) < 0.1 && r[3] > 0.01 && Math.abs(r[4] - 2) < 0.1,
      r.join(),
    );
  });
  await test('templates: a table makes a video for each line', async () => {
    await open('?empty&ui=advanced');
    await ev(async () => {
      engine.variable.setColor('paint', { r: 1, g: 1, b: 1, a: 1 });
      const r = B.create('graphic', true);
      B.setShape(r, B.createShape('rect', true));
      B.setFill(r, B.createFill('color', true));
      B.setVariableBinding(r, 'fill/solid/color', 'paint');
      B.setSize(r, 1920, 1080);
      B.setDuration(r, 0.5);
      B.appendChild(E.newTrack(), r);
      const t = await editor.commands.run('clip.text', { text: 'Name', start: 0, duration: 0.5 });
      E.templates.open(t);
      B.setName(t, 'Who');
      engine.editor.addUndoStep();
      engine.store.clearHistory();
    });
    await at('.dock [data-id="template"]').click();
    await at('.fill-form [data-id="batch"]').click();
    writeFileSync(join(out, 'rows.csv'), 'name,Who,paint,extra\nada,Ada,#ff0000,1\nbob,Bob,#0000ff,2\n');
    const pick = P().waitForEvent('filechooser');
    await at('.batch [data-id="table"]').click();
    await (await pick).setFiles(join(out, 'rows.csv'));
    await at('.batch-rows li').nth(1).waitFor();
    assert.match(await at('.batch').innerText(), /Not in this template: name, extra/);
    await shot('batch');
    await at('.batch [data-id="make"]').click();
    await at('.batch [data-id="save-all"]').waitFor({ timeout: 60000 });
    await shot('batch-done');
    const c = await ev(async () => {
      const out = {};
      for (const i of editor.exports.items) {
        for await (const f of engine.runtime.readFrames(URL.createObjectURL(i.file), [0.2], 40)) {
          out[i.name] = [...f.image.data.slice(0, 3)];
        }
      }
      return [out, engine.editor.canUndo(), engine.variable.getColor('paint').g];
    });
    assert.ok(
      c[0]['ada.mp4'][0] > 200 && c[0]['ada.mp4'][2] < 60 && c[0]['bob.mp4'][2] > 200,
      JSON.stringify(c),
    );
    assert.deepEqual(c.slice(1), [false, 1], 'the template is untouched');
    const save = P().waitForEvent('download');
    await at('.batch [data-id="save-all"]').click();
    assert.equal((await save).suggestedFilename(), 'videos.zip');
  });
  void clip;
  void writeFileSync;
  void join;
  void out;
}
