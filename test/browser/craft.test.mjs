/** Editing, color, motion, sound and masks, on the finished component. */
import assert from 'node:assert/strict';

export async function craft({ test, open, ev, near, drag, clip, shot, page }) {
  const P = () => page();
  const cuts = (fn, arg) => ev(fn, arg);
  const info = (n) =>
    ev((n) => {
      const id = byName(n);
      const e = editor.engine.runtime.evaluator;
      return { start: e.start(id), duration: B.getDuration(id), trim: B.getTrimOffset(B.getFill(id)) };
    }, n);
  const scale = () => ev(() => editor.ui.getGlobalStateValue('nle.timeline.fitted'));
  const free = () =>
    ev(() => {
      const t = byName('Footage');
      B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
      editor.engine.editor.addUndoStep();
    });

  await open();
  await test('ripples, rolls, slips and slides by hand', async () => {
    const px = await scale();
    await clip('Ember').click();
    await P().keyboard.press('b');
    await drag(clip('Dawn').locator('.trim.end'), -60, 0, {
      hold: async () => {
        assert.match(await P().locator('.hint').textContent(), /−/);
      },
    });
    const dawn = await info('Dawn');
    const tide = await info('Tide');
    near(dawn.duration, 4 - 60 / px, 0.12);
    near(tide.start, dawn.start + dawn.duration, 0.9);
    await P().keyboard.press('Control+z');
    await P().keyboard.press('n');
    await drag(clip('Tide').locator('.trim.start'), -40, 0);
    const rolled = await info('Tide');
    near(rolled.duration, 4, 1.1);
    near((await info('Ember')).start + 0, (await info('Tide')).start + rolled.duration, 1);
    await P().keyboard.press('Control+z');
    await ev(() => {
      const f = B.getFill(byName('Tide'));
      B.setTrimOffset(f, 1);
      editor.engine.editor.addUndoStep();
    });
    await P().keyboard.press('y');
    await drag(clip('Tide'), 30, 0);
    const slipped = await info('Tide');
    near(slipped.trim, 1 - 30 / px, 0.1);
    near(slipped.duration, 4, 0.01);
    await P().keyboard.press('c');
    const n = await clip('Ember').count();
    const b = await clip('Ember').boundingBox();
    await P().mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await P().waitForTimeout(80);
    assert.equal(await clip('Ember').count(), n + 1);
    await P().keyboard.press('v');
    await shot('tools');
  });
  await test('marks a range, extracts it and closes a gap', async () => {
    await open();
    await free();
    await clip('Ember').click();
    await ev(() => {
      B.setPlaybackTime(S.getCurrentPage(), 1);
    });
    await P().keyboard.press('i');
    await ev(() => {
      B.setPlaybackTime(S.getCurrentPage(), 2);
    });
    await P().keyboard.press('o');
    await P().locator('.scale .range').waitFor();
    const before = await ev(() => B.getDuration(S.getCurrentPage()));
    await P().keyboard.press(';');
    await P().waitForTimeout(80);
    near(await ev(() => B.getDuration(S.getCurrentPage())), before, 0.01, 'lift keeps the length');
    await P().keyboard.press('Control+z');
    await P().keyboard.press("'");
    await P().waitForTimeout(80);
    near(await ev(() => B.getDuration(S.getCurrentPage())), before - 1, 0.05, 'extract shortens');
  });
  await test('previews and inserts from the source monitor', async () => {
    await open();
    await ev(() =>
      editor.ui.setGlobalStateValue('nle.source', {
        uri: B.getString(B.getFill(byName('Dawn')), 'fill/video/fileURI'),
        kind: 'video',
        name: 'Dawn source',
      }),
    );
    await P().locator('.source video').waitFor();
    await P().waitForTimeout(900);
    const seek = await P().locator('.source .seek').boundingBox();
    await P().mouse.click(seek.x + seek.width * 0.25, seek.y + 8);
    await P().waitForTimeout(150);
    await P().locator('.source').press('i');
    await P().mouse.click(seek.x + seek.width * 0.5, seek.y + 8);
    await P().waitForTimeout(150);
    await P().locator('.source').press('o');
    await shot('source');
    const before = await ev(() => B.getDuration(S.getCurrentPage()));
    await P().locator('[data-id=insert]').click();
    await P().waitForTimeout(500);
    const added = await ev(() => {
      const id = byName('Dawn source');
      return [B.getDuration(id), B.getTrimOffset(B.getFill(id)), B.getName(B.getParent(id))];
    });
    assert.equal(added[2], 'Footage');
    assert.ok(added[1] > 0.5);
    near(await ev(() => B.getDuration(S.getCurrentPage())), before + added[0], 0.1);
  });
  await test('ramps speed, frozen frames included, and exports it', async () => {
    await open();
    const r = await ev(async () => {
      const id = byName('Dawn');
      const page = S.getCurrentPage();
      B.setTimedKeyframes(B.getFill(id), 'playback/speed', [
        { time: 0, value: { type: 'Float', value: 2 }, easing: { type: 'Hold' } },
        { time: 1, value: { type: 'Float', value: 0 }, easing: { type: 'Hold' } },
        { time: 2, value: { type: 'Float', value: 1 }, easing: { type: 'Hold' } },
      ]);
      editor.engine.editor.addUndoStep();
      for (const t of B.findByType('text')) {
        B.setVisible(t, false);
      }
      const E = editor.engine.runtime;
      const at = E.evaluator.remap(B.getFill(id));
      B.setPlaybackTime(page, 1.2);
      await new Promise((r) => setTimeout(r, 700));
      const blob = await B.exportVideo(page, {
        targetWidth: 320,
        targetHeight: 180,
        framerate: 10,
        timeOffset: 0,
        duration: 3,
      });
      return { mapped: [at.at(1), at.at(2), at.at(3)], size: blob.size };
    });
    r.mapped.forEach((v, i) => near(v, [2, 2, 3][i], 0.02));
    assert.ok(r.size > 5000);
  });

  /** Colors on the page at some points (0 to 1), from a still. */
  const pixels = (points, time) =>
    ev(
      async ([points, time]) => {
        const blob = await B.export(S.getCurrentPage(), {
          mimeType: 'image/png',
          targetWidth: 320,
          targetHeight: 180,
          ...(time === undefined ? {} : { time }),
        });
        const bmp = await createImageBitmap(blob);
        const c = new OffscreenCanvas(320, 180).getContext('2d');
        c.drawImage(bmp, 0, 0);
        return points.map(([x, y]) => [
          ...c.getImageData(Math.round(x * 319), Math.round(y * 179), 1, 1).data.slice(0, 3),
        ]);
      },
      [points, time],
    );
  /** An empty page with one flat color per tile. */
  const tiles = async (colors) => {
    await open('?empty');
    await ev((colors) => {
      const p = S.getCurrentPage();
      const w = B.getWidth(p) / colors.length;
      const t = editor.edits.newTrack();
      window.tiles = colors.map((c, i) => {
        const g = B.create('graphic', true);
        B.setShape(g, B.createShape('rect', true));
        const f = B.createFill('color', true);
        B.setFill(g, f);
        B.setColor(f, 'fill/color/value', { r: c[0] / 255, g: c[1] / 255, b: c[2] / 255, a: 1 });
        B.setSize(g, w, B.getHeight(p));
        B.setPosition(g, i * w, 0);
        B.setDuration(g, 5);
        B.appendChild(i ? editor.edits.newTrack() : t, g);
        return g;
      });
      editor.engine.editor.addUndoStep();
    }, colors);
  };
  const GRAY = [
    [128, 128, 128],
    [40, 40, 40],
    [220, 220, 220],
    [200, 60, 50],
  ];
  const AT = [
    [0.1, 0.5],
    [0.35, 0.5],
    [0.6, 0.5],
    [0.9, 0.5],
  ];
  await test('color correction does what each control says', async () => {
    await tiles(GRAY);
    const all = (v) =>
      ev((v) => {
        for (const t of tiles) {
          editor.edits.color(t, v, true);
        }
      }, v);
    const show = () => pixels(AT);
    await all({});
    (await show()).forEach((c, i) => c.forEach((v, k) => near(v, GRAY[i][k], 2, 'neutral')));
    await all({ exposure: 1 });
    let p = await show();
    near(p[0][0], 128 * 2 ** (1 / 2.2), 3, 'one stop');
    near(p[0][0], p[0][2], 1);
    await all({ temperature: 0.5 });
    p = await show();
    assert.ok(p[0][0] > p[0][2] + 25, 'warmer');
    await all({ shadows: 1 });
    p = await show();
    assert.ok(p[1][0] > 60 && Math.abs(p[2][0] - 220) < 4, 'only shadows');
    await all({ saturation: -1 });
    p = await show();
    near(p[3][0], p[3][1], 1);
    await all({
      'curve/master': [
        { x: 0, y: 1 },
        { x: 1, y: 0 },
      ],
    });
    p = await show();
    near(p[1][0], 215, 2, 'inverted by a curve');
    await all({ 'gain/x': 0.5 });
    p = await show();
    assert.ok(p[2][0] > p[2][1] + 30, 'red highlights');
    await all({ 'key/enabled': true, 'key/hue': 0, 'key/shiftHue': 2 / 3 });
    p = await show();
    near(p[0][0], 128, 2, 'gray untouched');
    assert.ok(p[3][0] < p[3][1] || p[3][0] < p[3][2], 'red moved');
    await all({
      'curve/hueSaturation': [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5 },
      ],
    });
    p = await show();
    assert.ok(p[3][0] - p[3][1] < 60, 'less red');
  });
  await test('applies .cube files, 3D and 1D, blended and before or after', async () => {
    await tiles(GRAY);
    const r = await ev(() => {
      // Swaps red and blue, and halves green.
      let cube = 'TITLE "Swap"\n# note\nLUT_3D_SIZE 5\n';
      for (let b = 0; b < 5; b++) {
        for (let g = 0; g < 5; g++) {
          for (let r = 0; r < 5; r++) {
            cube += `${b / 4} ${g / 8} ${r / 4}\n`;
          }
        }
      }
      const one = 'LUT_1D_SIZE 2\n1 1 1\n0 0 0\n';
      const file = (s) => URL.createObjectURL(new Blob([s]));
      window.cubes = [file(cube), file(one)];
      for (const t of tiles) {
        editor.edits.color(t, { 'lut/fileURI': cubes[0] }, true);
      }
      return cubes;
    });
    let p = await pixels(AT);
    near(p[3][0], 50, 2);
    near(p[3][1], 30, 2);
    near(p[3][2], 200, 2);
    near(p[0][1], 64, 2);
    await ev(() => {
      for (const t of tiles) {
        editor.edits.color(t, { 'lut/intensity': 0.5 });
      }
    });
    p = await pixels(AT);
    near(p[3][0], 125, 2);
    await ev(() => {
      for (const t of tiles) {
        editor.edits.color(t, { 'lut/fileURI': cubes[1], 'lut/intensity': 1 });
      }
    });
    p = await pixels(AT);
    near(p[1][0], 215, 2);
    assert.equal(r.length, 2);
  });
  await test('an adjustment layer changes what is below it and nothing above', async () => {
    await tiles(GRAY);
    await ev(() => {
      const a = editor.edits.adjustment(0, 5);
      window.layer = a;
      editor.edits.color(a, { saturation: -1, exposure: 1 });
      const g = B.duplicate(tiles[3]);
      B.setSize(g, 200, 200);
      B.setPosition(g, 0, 0);
      B.appendChild(editor.edits.newTrack(), g);
    });
    let p = await pixels([...AT, [0.05, 0.05]]);
    near(p[3][0], p[3][1], 1, 'gray below');
    assert.ok(p[0][0] > 165);
    near(p[4][0], 200, 2, 'untouched above');
    await ev(() => B.setOpacity(layer, 0.5));
    p = await pixels(AT);
    near(p[0][0], (128 + 175) / 2, 4, 'half strength');
    await ev(() => {
      B.setBlur(layer, B.createBlur('uniform', true));
      B.setOpacity(layer, 1);
    });
    p = await pixels([[0.25, 0.5]]);
    assert.ok(p[0][0] > 90 && p[0][0] < 170, `blurred edge ${p[0][0]}`);
  });
  await test('grades from the panel, with scopes', async () => {
    await open();
    await clip('Dawn').click();
    await P().getByRole('tab', { name: 'Color' }).click();
    await P().getByRole('button', { name: 'Correct color' }).click();
    await P().getByRole('tab', { name: 'Wheels' }).click();
    await P().locator('.wheel[data-id=gain] .disc').scrollIntoViewIfNeeded();
    await drag(P().locator('.wheel[data-id=gain] .disc'), 40, -20);
    assert.ok((await ev(() => B.getFloat(B.getEffects(byName('Dawn'))[0], 'effect/color/gain/y'))) < -0.1);
    await P().locator('[data-id="nle.timeline.scopes"]').click();
    await P().waitForTimeout(600);
    await shot('wheels');
    await P().getByRole('tab', { name: 'Curves' }).click();
    await P().locator('.tone svg').scrollIntoViewIfNeeded();
    await drag(P().locator('.tone svg'), 0, -30);
    assert.equal(
      await ev(() => B.getStruct(B.getEffects(byName('Dawn'))[0], 'effect/color/curve/master').length),
      3,
    );
    const dot = await P().locator('.plot > b').nth(1).boundingBox();
    await P().mouse.dblclick(dot.x + 5, dot.y + 5);
    assert.equal(
      await ev(() => B.getStruct(B.getEffects(byName('Dawn'))[0], 'effect/color/curve/master').length),
      2,
      'double-click removes a point',
    );
    await P().locator('.scopes [data-id=vector]').click();
    await P().waitForTimeout(300);
    const lit = await P()
      .locator('.scopes canvas')
      .evaluate((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] + d[i + 1] + d[i + 2] > 60) {
            n++;
          }
        }
        return n;
      });
    assert.ok(lit > 300, 'scope drawn');
    await shot('curves');
    await P().keyboard.press('Control+z');
  });

  /** One white square on black, moved by `setup`. */
  const box = async (setup) => {
    await open('?empty');
    await ev(() => {
      const g = B.create('graphic', true);
      B.setShape(g, B.createShape('rect', true));
      B.setFill(g, B.createFill('color', true));
      B.setColor(B.getFill(g), 'fill/color/value', { r: 1, g: 1, b: 1, a: 1 });
      B.setSize(g, 200, 200);
      B.setPosition(g, 860, 440);
      B.setDuration(g, 4);
      B.appendChild(editor.edits.newTrack(), g);
      window.g = g;
    });
    await ev(setup);
    await ev(() => editor.engine.editor.addUndoStep());
  };
  /** Brightness across one row of the frame. */
  const row = (time, y = 0.5) =>
    ev(
      async ([time, y]) => {
        const b = await createImageBitmap(
          await B.export(S.getCurrentPage(), { targetWidth: 960, targetHeight: 540, time }),
        );
        const c = new OffscreenCanvas(960, 540).getContext('2d');
        c.drawImage(b, 0, 0);
        const d = c.getImageData(0, Math.round(540 * y), 960, 1).data;
        return Array.from({ length: 960 }, (_, i) => d[i * 4]);
      },
      [time, y],
    );
  await test('motion blur follows the real path and keeps the light', async () => {
    const key = (t, v) => ({
      time: t,
      value: { type: 'Float', value: v },
      easing: { type: 'Preset', preset: 'Linear' },
    });
    void key;
    await box(() => {
      const k = (time, value) => ({
        time,
        value: { type: 'Float', value },
        easing: { type: 'Preset', preset: 'Linear' },
      });
      B.setTimedKeyframes(g, 'position/x', [k(0, 0), k(2, 1720)]);
    });
    const sharp = await row(1);
    await ev(() => B.setBool(g, 'motionBlur/enabled', true));
    const soft = await row(1);
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const mid = (a) => a.filter((v) => v > 15 && v < 240).length;
    // 860 px a second, half a frame open at 30 fps: a 14 px trail, 7 px at this size.
    near(sum(soft) / sum(sharp), 1, 0.02);
    assert.ok(mid(sharp) <= 3, 'sharp edges');
    near(mid(soft), 13, 5, 'trail');
    assert.ok(soft[480] > 250, 'solid middle');
    await box(() => {
      B.setBool(g, 'motionBlur/enabled', true);
      B.setSize(g, 800, 40);
      B.setPosition(g, 560, 520);
      const k = (time, value) => ({
        time,
        value: { type: 'Float', value },
        easing: { type: 'Preset', preset: 'Linear' },
      });
      B.setTimedKeyframes(g, 'rotation', [k(0, 0), k(1, 6.283)]);
    });
    const turned = await row(1.999, 0.5);
    near(turned[480], 255, 6, 'still at the hub');
    await ev(() => B.setBool(g, 'motionBlur/enabled', false));
    await ev(() => {
      B.setBool(g, 'motionBlur/enabled', true);
      B.removeKeyframes(g, 'rotation');
    });
    assert.ok(mid(await row(1)) <= 3, 'no movement, no blur');
  });
  await test('every built-in effect and transition compiles and draws', async () => {
    await open();
    await ev(() => {
      for (const t of B.findByType('text')) {
        B.setVisible(t, false);
      }
      B.setVisible(byName('Ring'), false);
    });
    const r = await ev(async () => {
      const shot = async (time) => {
        const b = await createImageBitmap(
          await B.export(S.getCurrentPage(), { targetWidth: 96, targetHeight: 54, time }),
        );
        const c = new OffscreenCanvas(96, 54).getContext('2d');
        c.drawImage(b, 0, 0);
        return c.getImageData(0, 0, 96, 54).data;
      };
      const diff = (a, b) => {
        let n = 0;
        for (let i = 0; i < a.length; i++) {
          n += Math.abs(a[i] - b[i]);
        }
        return n / a.length;
      };
      const level = (a) => {
        let n = 0;
        for (let i = 0; i < a.length; i++) {
          if (i % 4 < 3) {
            n += a[i];
          }
        }
        return n / (a.length * 0.75);
      };
      const d = byName('Dawn');
      const plain = await shot(1.47);
      const out = {};
      for (const { id } of testing.library.effects) {
        const e = B.createEffect(id, true);
        B.appendEffect(d, e);
        if (id === 'corner-pin') {
          B.setFloat(e, 'effect/corner-pin/topLeftX', 0.3);
        }
        if (id === 'unsharp-mask') {
          B.setFloat(e, 'effect/unsharp-mask/radius', 60);
        }
        if (id === 'levels') {
          B.setFloat(e, 'effect/levels/rgbGamma', 2);
        }
        if (id === 'limiter') {
          B.setFloat(e, 'effect/limiter/ceiling', 0.5);
        }
        const s = await shot(1.47);
        out[id] = [diff(plain, s), level(s)];
        B.removeEffect(d, 0);
      }
      const cuts = {};
      const at = editor.engine.runtime.evaluator;
      const start = at.start(byName('Tide'));
      const span = at.end(d) - start;
      B.setTransition(d, B.createTransition('cross-fade', true));
      const edge = [await shot(start - 0.05), await shot(start + span + 0.05)];
      for (const { id } of testing.library.transitions) {
        const t = B.createTransition(id, true);
        B.setDuration(t, span);
        B.setTransition(d, t);
        const a = await shot(start + 0.002);
        const m = await shot(start + span * 0.5);
        const z = await shot(start + span * 0.995);
        cuts[id] = [diff(edge[0], a), level(m), diff(edge[1], z)];
      }
      return { out, cuts };
    });
    const still = [];
    for (const [id, [d, l]] of Object.entries(r.out)) {
      assert.ok(l > 1 || ['luma-key', 'edges'].includes(id), `${id} drew nothing (${l})`);
      if (!(d > 0.05) && !['sharpen', 'scanlines', 'outline', 'denoise', 'chroma-key', 'crop'].includes(id)) {
        still.push(id);
      }
    }
    assert.deepEqual(
      still,
      ['shift_channels', 'linear_wipe', 'radial_wipe', 'venetian_blinds', 'displacement_map'],
      'only these wait for a setting or a picture',
    );
    for (const [id, [a, m, z]] of Object.entries(r.cuts)) {
      assert.ok(a < 14, `${id} jumps at its start: ${a}`);
      assert.ok(m > 3 || id === 'fade', `${id} is empty halfway`);
      assert.ok(z < 14, `${id} jumps at its end: ${z}`);
    }
  });
  await test('animates text letter by letter', async () => {
    await open('?empty');
    const look = (time) =>
      ev(async (time) => {
        const b = await createImageBitmap(
          await B.export(S.getCurrentPage(), { targetWidth: 960, targetHeight: 540, time }),
        );
        const c = new OffscreenCanvas(960, 540).getContext('2d');
        c.drawImage(b, 0, 0);
        const d = c.getImageData(0, 0, 960, 540).data;
        const x = [0, 0];
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) {
          const px = (i / 4) % 960;
          x[px < 480 ? 0 : 1] += d[i];
          sum += d[i];
        }
        return {
          left: x[0],
          right: x[1],
          sum,
          data: [...d.filter((_, i) => i % 4 === 0)].map((v) => (v > 128 ? 1 : 0)),
        };
      }, time);
    await ev(() => {
      const t = B.create('text', true);
      B.replaceText(t, 'AVALANCHE');
      B.setTextFontSize(t, 200);
      B.setFillSolidColor(t, 1, 1, 1, 1);
      B.setDuration(t, 4);
      B.appendChild(editor.edits.newTrack(), t);
      B.setPosition(t, (1920 - B.getFrameWidth(t)) / 2, 420);
      window.t = t;
    });
    const whole = await look(2);
    await ev(() => {
      const a = B.createAnimation('letters_text', true);
      B.setDuration(a, 1);
      B.setInAnimation(t, a);
    });
    const half = await look(0.5);
    const after = await look(2);
    assert.ok(half.left > half.right * 1.4, 'left letters first');
    assert.equal(after.sum, whole.sum, 'at rest it is the plain text');
    // Held letters with nothing moved must sit exactly where the whole text puts them, kerning included.
    await ev(() => {
      B.setInAnimation(t, null);
    }).catch(() => {});
    await ev(() => {
      const m = B.createModifier('text', true);
      B.appendModifier(t, m);
      B.setFloat(m, 'modifier/text/opacity', 1);
      window.m = m;
    });
    const split = await look(2);
    let off = 0;
    for (let i = 0; i < split.data.length; i++) {
      off += split.data[i] !== whole.data[i];
    }
    assert.ok(off < (whole.sum / 255) * 0.03, `letters shifted: ${off}`);
    await ev(() => {
      B.setFloat(m, 'modifier/text/opacity', 0);
      B.setFloat(m, 'modifier/text/end', 0.5);
      B.setFloat(m, 'modifier/text/softness', 0);
    });
    const swept = await look(2);
    assert.ok(swept.right > swept.left * 2, 'first half hidden');
  });
  await test('nests clips, edits inside, and takes them apart again', async () => {
    await open();
    await ev(() => editor.engine.store.select([...B.getChildren(byName('Footage')), byName('Ring')]));
    const before = await ev(() => B.getDuration(S.getCurrentPage()));
    const look = () =>
      pixels(
        [
          [0.2, 0.5],
          [0.5, 0.2],
          [0.8, 0.8],
        ],
        1.5,
      );
    const was = await look();
    const id = await ev(() => editor.commands.run('clip.nest', { name: 'Scene one' }));
    near(await ev(() => B.getDuration(S.getCurrentPage())), before, 0.01);
    (await look()).forEach((c, i) => c.forEach((v, k) => near(v, was[i][k], 3, 'same picture')));
    await clip('Scene one').dblclick();
    await P().locator('.inside .out').waitFor();
    assert.equal(await P().locator('.clip.video').count(), 3);
    await shot('nested');
    await ev((id) => {
      editor.commands.run('timeline.open', {});
      editor.edits.trimStart(editor.edits.capture(id), 1);
    }, id);
    (await pixels([[0.2, 0.5]], 1.5))[0].forEach((v, k) =>
      near(v, was[0][k], 4, 'trimmed head keeps its pictures in place'),
    );
    await ev((id) => {
      B.setFloat(id, 'transform/scale/x', 0.5);
      B.setFloat(id, 'transform/scale/y', 0.5);
    }, id);
    const [corner, middle] = await pixels(
      [
        [0.05, 0.05],
        [0.4, 0.5],
      ],
      1.5,
    );
    assert.deepEqual(corner, [0, 0, 0]);
    assert.ok(middle.some((v) => v > 20));
    await ev((id) => editor.commands.run('clip.unnest', { clip: id }), id);
    assert.equal(await ev(() => B.findByType('group').length), 0);
    assert.ok(await ev(() => editor.engine.runtime.evaluator.start(byName('Tide')) > 2));
  });

  await test('links, unlinks and groups from the right-click menu', async () => {
    await open();
    const links = (n) => ev((n) => editor.edits.cuts.linked(byName(n)).length, n);
    await clip('Ring').click();
    await P().keyboard.down('Shift');
    await clip('Low hum').click();
    await P().keyboard.up('Shift');
    await clip('Ring').click({ button: 'right' });
    await shot('menu');
    await P().getByRole('menuitem', { name: 'Link', exact: false }).first().click();
    await P().waitForTimeout(80);
    assert.equal(await links('Ring'), 2);
    await ev(() => editor.engine.store.select([]));
    await clip('Ring').click();
    assert.equal(await ev(() => B.findAllSelected().length), 2, 'selected together');
    await P().keyboard.press('Control+l');
    assert.equal(await links('Ring'), 1);
    await P().keyboard.press('Control+z');
    assert.equal(await links('Ring'), 2);
    await ev(() => editor.engine.store.select([byName('Ring'), B.findByType('text')[0], byName('Low hum')]));
    await ev(() => editor.actions.run('selection.combine'));
    assert.equal(
      await ev(() => editor.edits.cuts.linked(B.findByType('group')[0]).length),
      2,
      'sound follows the group',
    );
    await clip('Dawn').click();
    await clip('Dawn').click({ button: 'right' });
    await P().getByRole('menuitem', { name: 'Add an adjustment layer above' }).click();
    await P().waitForTimeout(80);
    const [layer, dawn] = await ev(() => {
      const e = editor.engine.runtime.evaluator;
      const a = B.findByType('adjustment')[0];
      const d = byName('Dawn');
      return [
        [e.start(a), e.duration(a)],
        [e.start(d), e.duration(d)],
      ];
    });
    assert.deepEqual(layer, dawn);
  });

  /** Test tones on tracks of their own: [name, start, seconds, [[hz, level, from, to]…]]. */
  const tones = async (list) => {
    await open('?empty');
    await ev(async (list) => {
      const wav = (seconds, parts) => {
        const n = Math.round(seconds * 48000);
        const v = new DataView(new ArrayBuffer(44 + n * 2));
        const t = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
        t(0, 'RIFF');
        v.setUint32(4, 36 + n * 2, true);
        t(8, 'WAVEfmt ');
        v.setUint32(16, 16, true);
        v.setUint16(20, 1, true);
        v.setUint16(22, 1, true);
        v.setUint32(24, 48000, true);
        v.setUint32(28, 96000, true);
        v.setUint16(32, 2, true);
        v.setUint16(34, 16, true);
        t(36, 'data');
        v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) {
          let x = 0;
          for (const [hz, level, a = 0, b = seconds] of parts) {
            if (i / 48000 >= a && i / 48000 < b) {
              x += level * Math.sin((2 * Math.PI * hz * i) / 48000);
            }
          }
          v.setInt16(44 + i * 2, x * 32767, true);
        }
        return URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }));
      };
      window.clips = {};
      window.lanes = {};
      for (const [name, start, seconds, parts] of list) {
        const id = await editor.commands.run('clip.media', {
          uri: wav(seconds, parts),
          kind: 'audio',
          start,
        });
        B.setName(id, name);
        clips[name] = id;
        lanes[name] = B.getParent(id);
        B.setName(lanes[name], name);
      }
      editor.engine.editor.addUndoStep();
      /** Level in dB of one frequency in a stretch of the mix. */
      window.heard = async (asks, o = {}) => {
        const c = new OfflineAudioContext(2, 48000, 48000);
        const buffer = await c.decodeAudioData(
          await (await B.exportAudio(S.getCurrentPage(), o)).arrayBuffer(),
        );
        return asks.map(([hz, from, to, side = 0]) => {
          const d = buffer.getChannelData(side);
          const a = Math.round(from * 48000);
          const n = Math.round((to - from) * 48000);
          let re = 0;
          let im = 0;
          for (let i = 0; i < n; i++) {
            const w = (2 * Math.PI * hz * i) / 48000;
            const h = 1 - Math.cos((2 * Math.PI * i) / n);
            re += d[a + i] * h * Math.cos(w);
            im += d[a + i] * h * Math.sin(w);
          }
          return 20 * Math.log10((2 * Math.hypot(re, im)) / n + 1e-9);
        });
      };
    }, list);
  };
  await test('music ducks by itself under dialogue in the finished file', async () => {
    await tones([
      ['Music', 0, 8, [[440, 0.25]]],
      ['Track 2', 1, 6, [[1500, 0.25, 2, 4]]],
    ]);
    const ask = [
      [440, 0.5, 1.5],
      [440, 3.4, 4.6],
      [440, 6.6, 7.6],
    ];
    let [a, b, c] = await ev((q) => heard(q), ask);
    near(a, -12, 0.2);
    near(b, a, 0.2, 'nothing is dialogue yet');
    await ev(() => editor.commands.run('audio.duck', { dialogue: [lanes['Track 2']], amount: 15 }));
    [a, b, c] = await ev((q) => heard(q), ask);
    near(a, -12, 0.2, 'before');
    near(b, -27, 0.3, 'under the words');
    near(c, -12, 0.2, 'after');
    await ev(() => B.setTimeOffset(clips['Track 2'], 3));
    const [moved, under] = await ev(() =>
      heard([
        [440, 3.2, 4.4],
        [440, 5.4, 6.6],
      ]),
    );
    near(moved, -12, 0.2, 'the dip moved with the line');
    near(under, -27, 0.3);
    await clip('Music').first().click();
    await ev(() => editor.ui.openPanel('nle.panel.mixer', { position: 'left', payload: { title: 'Mixer' } }));
    await P().locator('.strip').first().waitFor();
    await shot('mixer');
    assert.deepEqual(
      await ev(() =>
        [...editor.root.shadowRoot.querySelectorAll('.mixer .strip')].flatMap((s) => {
          const o = s.getBoundingClientRect();
          return [...s.children]
            .filter((c) => {
              const r = c.getBoundingClientRect();
              return r.top < o.top || r.bottom > o.bottom || r.right > o.right;
            })
            .map((c) => c.className);
        }),
      ),
      [],
      'everything is inside its own track',
    );
    await P().locator('.strip', { hasText: 'Music' }).locator('[data-id=duck]').click();
    const [off] = await ev(() => heard([[440, 5.4, 6.6]]));
    near(off, -12, 0.2, 'switched off on the strip');
  });
  await test('ducking follows the words and is switched clip by clip', async () => {
    const dip = () =>
      ev(() =>
        heard([
          [440, 0.2, 0.9],
          [440, 1.3, 1.9],
          [440, 2.35, 2.75],
          [440, 3.2, 3.8],
          [440, 4.6, 5.4],
        ]),
      );
    // Two words with a gap, the second one much quieter.
    await tones([
      ['Music', 0, 6, [[440, 0.25]]],
      [
        'Voice',
        0,
        6,
        [
          [1500, 0.3, 1.1, 2],
          [1500, 0.06, 3, 4],
        ],
      ],
    ]);
    const [before, loud, gap, soft, after] = await dip();
    near(before, -12, 0.2);
    near(after, -12, 0.2);
    near(loud, -24, 2, 'just under the word');
    if (!(gap > loud + 6)) {
      throw new Error(`stays down in the gap: ${gap} after ${loud}`);
    }
    if (!(soft > loud + 2 && soft < -14)) {
      throw new Error(`a quiet word dips less: ${soft}, loud ${loud}`);
    }
    await clip('Music').first().click();
    await shot('duck-inspector');
    await P().getByLabel('Duck this clip').uncheck();
    near((await dip())[1], -12, 0.2, 'switched off on the clip');
    await P().getByLabel('Duck this clip').check();
    near((await dip())[1], loud, 0.2, 'and on again');
    await ev(() => editor.edits.duck([clips.Music], { amount: 20 }));
    near((await dip())[1], -32, 0.3, 'an amount of its own');
    await P().getByText('Back to automatic').click();
    near((await dip())[1], loud, 0.2);
    await clip('Voice').first().click({ button: 'right' });
    await shot('duck-menu');
    await P().getByText('Stop ducking others under this').click();
    near((await dip())[1], -12, 0.2, 'the voice no longer leads');
    await clip('Voice').first().click({ button: 'right' });
    await P().getByText('Duck others under this').click();
    near((await dip())[1], loud, 0.2);
  });
  await test('equalizer, compressor, pan, gain and the ceiling do what they say', async () => {
    await tones([
      [
        'Tone',
        0,
        4,
        [
          [80, 0.1],
          [1000, 0.1],
          [9000, 0.1],
        ],
      ],
    ]);
    const ask = [
      [80, 1, 3],
      [1000, 1, 3],
      [9000, 1, 3],
    ];
    const go = (v, on) =>
      ev(
        async ([v, on, ask]) => {
          editor.edits.sound(
            on === 'track' ? lanes.Tone : on === 'page' ? S.getCurrentPage() : clips.Tone,
            v,
            true,
          );
          return heard(ask);
        },
        [v, on, ask],
      );
    const [l, m, h] = await go({});
    near(l, -20, 0.1);
    near(m, -20, 0.1);
    near(h, -20, 0.1);
    let r = await go({ 'eq/enabled': true });
    r.slice(1).forEach((v) => near(v, -20, 0.3, 'flat'));
    r = await go({ 'eq/enabled': true, 'eq/lowCut': 400, 'eq/high/gain': 6, 'eq/high/frequency': 4000 });
    assert.ok(r[0] < -40);
    near(r[2], -14, 0.8);
    await go({});
    r = await go({ gain: 6, pan: 1 }, 'track');
    const [left] = await ev(() => heard([[1000, 1, 3, 0]]));
    const [right] = await ev(() => heard([[1000, 1, 3, 1]]));
    assert.ok(left < -80, 'left empty');
    assert.ok(right > -14, 'right full');
    await ev(() => {
      for (const k of ['gain', 'pan']) {
        B.setFloat(lanes.Tone, `sound/${k}`, 0);
      }
    });
    // Far under the threshold a compressor must leave the level alone.
    await tones([['Tone', 0, 4, [[1000, 0.01]]]]);
    r = await ev(async () => {
      editor.edits.sound(clips.Tone, {
        'compressor/enabled': true,
        'compressor/threshold': -20,
        'compressor/ratio': 4,
      });
      return heard([[1000, 1, 3]]);
    });
    near(r[0], -40, 0.7, 'untouched when quiet');
    await tones([['Tone', 0, 4, [[1000, 0.5]]]]);
    r = await ev(async () => {
      editor.edits.sound(clips.Tone, {
        'compressor/enabled': true,
        'compressor/threshold': -20,
        'compressor/ratio': 4,
      });
      return heard([[1000, 1, 3]]);
    });
    near(r[0], -20 + 14 / 4, 1.2, 'four to one');
    await ev(() => {
      editor.edits.sound(clips.Tone, {}, true);
      B.setFloat(clips.Tone, 'sound/gain', 24);
    });
    const top = await ev(async () => {
      const b = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(
        await (await B.exportAudio(S.getCurrentPage())).arrayBuffer(),
      );
      return b.getChannelData(0).reduce((x, y) => Math.max(x, y), 0);
    });
    assert.ok(top <= 0.892, `ceiling ${top}`);
  });
  await test('mixes in chunks without a seam, and matches loudness', async () => {
    await tones([
      [
        'Tone',
        0,
        12,
        [
          [300, 0.2],
          [2000, 0.1, 5, 7],
        ],
      ],
    ]);
    const r = await ev(async () => {
      editor.edits.sound(lanes.Tone, {
        'eq/enabled': true,
        'eq/lowCut': 200,
        'compressor/enabled': true,
        'compressor/threshold': -25,
      });
      const read = async (o) =>
        (
          await new OfflineAudioContext(2, 1, 48000).decodeAudioData(
            await (await B.exportAudio(S.getCurrentPage(), o)).arrayBuffer(),
          )
        ).getChannelData(0);
      const whole = await read({});
      const part = await read({ timeOffset: 6, duration: 2 });
      let worst = 0;
      for (let i = 0; i < part.length; i++) {
        worst = Math.max(worst, Math.abs(part[i] - whole[6 * 48000 + i]));
      }
      await editor.commands.run('audio.normalize', { target: -16 });
      return { worst, n: part.length, after: await editor.commands.run('audio.loudness') };
    });
    assert.equal(r.n, 96000);
    assert.ok(r.worst < 0.002, `seam ${r.worst}`);
    near(r.after.integrated, -16, 0.15);
  });
  await test('the preview plays through the same desk, with meters', async () => {
    await tones([
      ['Music', 0, 8, [[440, 0.25]]],
      ['Voice', 0, 8, [[1500, 0.4, 2, 6]]],
    ]);
    await ev(() => editor.ui.openPanel('nle.panel.mixer', { position: 'left', payload: { title: 'Mixer' } }));
    const level = async (at) => {
      await ev((at) => {
        const p = S.getCurrentPage();
        B.setPlaying(p, false);
        B.setPlaybackTime(p, at);
        B.setPlaying(p, true);
      }, at);
      await P().waitForTimeout(900);
      const v = await ev(() =>
        [...Array(6)]
          .map(() => Math.max(...editor.engine.runtime.soundLevel(lanes.Music)))
          .reduce((a, b) => Math.max(a, b)),
      );
      await ev(() => B.setPlaying(S.getCurrentPage(), false));
      return 20 * Math.log10(v);
    };
    const open_ = await level(0.2);
    const down = await level(3);
    near(open_, -12, 1, 'music alone');
    near(down, -20, 1.5, 'music 12 dB under the voice');
  });

  await test('masks cut, soften, combine and limit adjustment layers', async () => {
    await tiles([[255, 255, 255]]);
    const g = 'tiles[0]';
    const look = (points) => pixels(points);
    void g;
    await ev(() => {
      window.m = editor.edits.masks.add(tiles[0], 'rectangle');
    });
    let p = await look([
      [0.5, 0.5],
      [0.1, 0.5],
      [0.24, 0.5],
      [0.26, 0.5],
    ]);
    assert.deepEqual(
      p.map((c) => c[0]),
      [255, 0, 0, 255],
      'inside only',
    );
    await ev(() => B.setBool(m, 'modifier/mask/inverted', true));
    p = await look([
      [0.5, 0.5],
      [0.02, 0.02],
    ]);
    assert.deepEqual(
      p.map((c) => c[0]),
      [0, 255],
      'inverted, solid to the corner',
    );
    await ev(() => {
      B.setBool(m, 'modifier/mask/inverted', false);
      B.setFloat(m, 'modifier/mask/feather', 200);
    });
    p = await look([
      [0.5, 0.5],
      [0.25, 0.5],
      [0.22, 0.5],
      [0.28, 0.5],
    ]);
    near(p[1][0], 128, 14, 'half on the edge');
    assert.ok(p[2][0] < p[1][0] - 10 && p[3][0] > p[1][0] + 10);
    assert.ok(p[0][0] > 245);
    await ev(() => {
      B.setFloat(m, 'modifier/mask/feather', 0);
      window.m2 = editor.edits.masks.add(
        tiles[0],
        'rectangle',
        [
          { x: 0.4, y: 0 },
          { x: 0.6, y: 0 },
          { x: 0.6, y: 1 },
          { x: 0.4, y: 1 },
        ],
        { mode: 'Subtract' },
      );
    });
    p = await look([
      [0.5, 0.5],
      [0.3, 0.5],
      [0.5, 0.1],
    ]);
    assert.deepEqual(
      p.map((c) => c[0]),
      [0, 255, 0],
      'subtract',
    );
    await ev(() => B.setEnum(m2, 'modifier/mask/mode', 'Intersect'));
    p = await look([
      [0.5, 0.5],
      [0.3, 0.5],
      [0.5, 0.1],
    ]);
    assert.deepEqual(
      p.map((c) => c[0]),
      [255, 0, 0],
      'intersect',
    );
    await ev(() => B.setEnum(m2, 'modifier/mask/mode', 'Add'));
    p = await look([
      [0.5, 0.5],
      [0.3, 0.5],
      [0.5, 0.1],
      [0.1, 0.1],
    ]);
    assert.deepEqual(
      p.map((c) => c[0]),
      [255, 255, 255, 0],
      'add',
    );
    await ev(() => {
      editor.edits.masks.remove(tiles[0], m);
      editor.edits.masks.remove(tiles[0], m2);
      const a = editor.edits.adjustment(0, 5);
      editor.edits.color(a, { exposure: -5 });
      editor.edits.masks.add(a, 'ellipse');
    });
    p = await look([
      [0.5, 0.5],
      [0.1, 0.5],
    ]);
    assert.ok(p[0][0] < 70, 'darkened inside');
    near(p[1][0], 255, 1, 'untouched outside');
  });
  await test('draws a mask with the pen, moves it, and undoes it', async () => {
    await open();
    await clip('Dawn').click();
    await P().getByRole('tab', { name: 'Effects' }).click();
    await P().locator('[data-component="ly.img.inspector.masks"] .fold').first().click();
    await P().locator('[data-id=pen]').click();
    await P().locator('.mask-editor.drawing').waitFor();
    const s = await P().locator('.stage').boundingBox();
    const spot = (x, y) => [s.x + s.width * x, s.y + s.height * y];
    for (const [x, y] of [
      [0.2, 0.2],
      [0.7, 0.25],
      [0.6, 0.8],
    ]) {
      await P().mouse.click(...spot(x, y));
      await P().waitForTimeout(40);
    }
    await P().mouse.click(...spot(0.2, 0.2));
    await P().waitForTimeout(150);
    assert.equal(await P().locator('.mask-editor.drawing').count(), 0, 'closed');
    const mask = () =>
      ev(() => {
        const m = editor.edits.masks.list(byName('Dawn'))[0];
        const e = editor.engine.runtime.evaluator;
        return { x: B.getFloat(m, 'modifier/mask/x'), n: e.raw(m, 'modifier/mask/path').length };
      });
    assert.equal((await mask()).n, 3);
    const [out, inn] = await pixels(
      [
        [0.1, 0.85],
        [0.5, 0.45],
      ],
      0.1,
    );
    assert.deepEqual(out, [0, 0, 0]);
    assert.ok(inn.some((v) => v > 10));
    const x = (await mask()).x;
    await drag({ x: spot(0.5, 0.4)[0], y: spot(0.5, 0.4)[1] }, 60, 0);
    near((await mask()).x, x + 60 / s.width, 0.01);
    await shot('mask');
    await drag(P().locator('.mask-editor .point').nth(1), 30, 20);
    assert.equal((await mask()).n, 3);
    await P().mouse.dblclick(
      ...(await P()
        .locator('.mask-editor .point')
        .nth(1)
        .boundingBox()
        .then((b) => [b.x + 5, b.y + 5])),
    );
    assert.ok(
      await ev(() =>
        editor.engine.runtime.evaluator
          .raw(editor.edits.masks.list(byName('Dawn'))[0], 'modifier/mask/path')
          .some((p) => p.ox),
      ),
      'curved',
    );
    await P().keyboard.press('Escape');
    assert.equal(await P().locator('.mask-editor').count(), 0);
    await clip('Dawn').click();
    for (let i = 0; i < 9; i++) {
      await P().keyboard.press('Control+z');
    }
    assert.equal(await ev(() => editor.edits.masks.list(byName('Dawn')).length), 0);
  });
  await test('tracks something through real video, then hands a video model the moving mask', async () => {
    await open('?empty');
    const r = await ev(async () => {
      // Film a sign that slides, turns and grows, so the right answer is known.
      const p = S.getCurrentPage();
      const k = (time, value) => ({
        time,
        value: { type: 'Float', value },
        easing: { type: 'Preset', preset: 'Linear' },
      });
      const sign = B.create('text', true);
      B.replaceText(sign, 'EXIT 42\nGATE A7');
      B.setTextFontSize(sign, 120);
      B.setFillSolidColor(sign, 1, 0.9, 0.3, 1);
      B.setDuration(sign, 2);
      B.appendChild(editor.edits.newTrack(), sign);
      B.setPosition(sign, 300, 350);
      const w = B.getFrameWidth(sign);
      const h = B.getFrameHeight(sign);
      B.setTimedKeyframes(sign, 'position/x', [k(0, 300), k(2, 900)]);
      B.setTimedKeyframes(sign, 'rotation', [k(0, 0), k(2, 0.4)]);
      B.setTimedKeyframes(sign, 'transform/scale/x', [k(0, 1), k(2, 1.3)]);
      B.setTimedKeyframes(sign, 'transform/scale/y', [k(0, 1), k(2, 1.3)]);
      const film = await B.exportVideo(p, { targetWidth: 1280, targetHeight: 720, framerate: 30 });
      const uri = URL.createObjectURL(film);
      S.create('Free', { page: { size: { width: 1920, height: 1080 } } });
      B.setPlaybackTime(S.getCurrentPage(), 0);
      const v = await editor.commands.run('clip.media', { uri, kind: 'video', start: 0 });
      window.v = v;
      B.setName(v, 'Film');
      const box = { x: (300 + w / 2) / 1920, y: (350 + h / 2) / 1080 };
      const m = editor.edits.masks.add(
        v,
        'rectangle',
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, b]) => ({ x: box.x + (a * w * 0.55) / 1920, y: box.y + (b * h * 0.55) / 1080 })),
      );
      window.m = m;
      const t = await editor.edits.masks.track(v, m, { from: 0 });
      const e = editor.engine.runtime.evaluator;
      const at = 1.9;
      const n = (q) => e.num(m, `modifier/mask/${q}`, at);
      const back = B.getTimedKeyframes(m, 'modifier/mask/x').length;
      let seen;
      editor.providers.register('video-inpaint', {
        id: 'probe',
        run: async (input) => {
          const read = async (u) => {
            const vid = Object.assign(document.createElement('video'), { src: u, muted: true });
            await new Promise((ok, no) => {
              vid.onloadeddata = ok;
              vid.onerror = no;
            });
            vid.currentTime = 1.8;
            await new Promise((ok) => {
              vid.onseeked = ok;
            });
            const c = new OffscreenCanvas(vid.videoWidth, vid.videoHeight).getContext('2d');
            c.drawImage(vid, 0, 0);
            const px = (x, y) => c.getImageData(Math.round(x), Math.round(y), 1, 1).data[0];
            return { w: vid.videoWidth, h: vid.videoHeight, d: vid.duration, px };
          };
          const q = await read(input.mask.uri);
          const k2 = 1280 / 1920;
          const cx = (300 + 540 + w / 2) * k2;
          const cy = (350 + h / 2) * k2;
          seen = {
            w: q.w,
            h: q.h,
            d: q.d,
            on: q.px(cx, cy),
            off: q.px(40, 40),
            where: q.px((300 + w / 2) * k2 - w * k2 * 0.45, cy),
          };
          return { outputs: [{ blob: film, mimeType: film.type }] };
        },
      });
      const g = await editor.generator.start(
        'video-inpaint',
        { video: v, prompt: 'nothing' },
        { provider: 'probe' },
      );
      await g.done;
      return {
        frames: t.frames,
        lost: t.lostAt,
        keys: back,
        x: n('x') * 1920,
        turn: n('rotation'),
        size: n('scaleX'),
        seen,
        seconds: B.getDuration(v),
      };
    });
    if (process.env.ONLY) {
      console.log(r);
    }
    assert.equal(r.lost, null);
    assert.ok(r.frames >= 58, `${r.frames} frames`);
    near(r.x, 570, 12, 'moved with it');
    near(r.turn, 0.38, 0.03, 'turned with it');
    near(r.size, 1.285, 0.04, 'grew with it');
    assert.ok(r.keys < 20, `thinned to ${r.keys}`);
    assert.deepEqual([r.seen.w, r.seen.h], [1280, 720]);
    near(r.seen.d, r.seconds, 0.1);
    assert.ok(r.seen.on > 230, 'white where the sign is');
    assert.ok(r.seen.off < 20 && r.seen.where < 20, 'black elsewhere, and where it started');
  });

  await test('an exported file starts on its first frame', async () => {
    await box(() => {
      const k = (time, value) => ({
        time,
        value: { type: 'Float', value },
        easing: { type: 'Preset', preset: 'Linear' },
      });
      B.setTimedKeyframes(g, 'position/x', [k(0, 0), k(1, 1500)]);
    });
    const seen = await ev(async () => {
      const film = await B.exportVideo(S.getCurrentPage(), {
        targetWidth: 960,
        targetHeight: 540,
        framerate: 10,
        duration: 1,
      });
      const uri = URL.createObjectURL(film);
      const out = [];
      for await (const f of editor.engine.runtime.readFrames(uri, [0.01, 0.11, 0.21, 0.31], 540)) {
        let x = 0;
        while (x < 960 && f.image.data[(270 * 960 + x) * 4] < 128) {
          x++;
        }
        out.push(x);
      }
      return out;
    });
    // 75 px a frame, taken in the middle of each frame.
    seen.forEach((x, i) => near(x, 37.5 + 75 * i, 4, `frame ${i}`));
    assert.equal(seen.length, 4);
  });
}
