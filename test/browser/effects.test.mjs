/** The core effects and transitions against the numbers they should give. */
import assert from 'node:assert/strict';

export async function effects({ test, open, ev, shot, page: P }) {
  const wait = (ms = 200) => P().waitForTimeout(ms);
  const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} instead of ${b}`);
  const svg = (inner, w = 1920, h = 1080) =>
    `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inner}</svg>`)}`;
  /** A picture filling the frame, called `pic`, with one effect on it, called `fx`. */
  const put = (inner, effect, props = {}, w = 1920, h = 1080) =>
    ev(
      async ([uri, effect, props, w, h]) => {
        for (const t of B.getChildren(E.page())) {
          B.destroy(t);
        }
        const id = await editor.commands.run('clip.media', {
          uri,
          kind: 'image',
          start: 0,
          duration: 5,
          width: w,
          height: h,
        });
        B.setSize(id, w, h);
        B.setPosition(id, (1920 - w) / 2, (1080 - h) / 2);
        if (effect) {
          const e = B.createEffect(effect, true);
          for (const [k, v] of Object.entries(props)) {
            engine.asset.setAny(e, `effect/${effect}/${k}`, v);
          }
          B.appendEffect(id, e);
          window.fx = e;
        }
        window.pic = id;
        B.setPlaybackTime(E.page(), 0);
      },
      [svg(inner, w, h), effect, props, w, h],
    );
  const see = (points, time = 0) =>
    ev(
      async ([points, time]) => {
        const b = await createImageBitmap(
          await B.export(E.page(), { mimeType: 'image/png', time, targetHeight: 1080 }),
        );
        const c = new OffscreenCanvas(b.width, b.height);
        const x = c.getContext('2d');
        x.drawImage(b, 0, 0);
        return points.map(([u, v]) => [...x.getImageData(u, v, 1, 1).data].slice(0, 3));
      },
      [points, time],
    );
  /** Mean and spread of brightness in a box. */
  const stats = (x, y, w, h) =>
    ev(
      async ([x, y, w, h]) => {
        const b = await createImageBitmap(
          await B.export(E.page(), { mimeType: 'image/png', time: 0, targetHeight: 1080 }),
        );
        const c = new OffscreenCanvas(b.width, b.height);
        const g = c.getContext('2d');
        g.drawImage(b, 0, 0);
        const d = g.getImageData(x, y, w, h).data;
        const l = [];
        for (let i = 0; i < d.length; i += 4) {
          l.push((d[i] + d[i + 1] + d[i + 2]) / 3);
        }
        const m = l.reduce((a, v) => a + v, 0) / l.length;
        return [m, Math.sqrt(l.reduce((a, v) => a + (v - m) ** 2, 0) / l.length)];
      },
      [x, y, w, h],
    );
  const half =
    '<rect width="960" height="1080" fill="#000"/><rect x="960" width="960" height="1080" fill="#fff"/>';
  const white = '<rect width="1920" height="1080" fill="#fff"/>';
  const erf = (x) => {
    const t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y =
      1 -
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
        t *
        Math.exp(-x * x);
    return x < 0 ? -y : y;
  };

  await test('effects: Gaussian blur is one, at every size', async () => {
    await open('?empty&ui=advanced');
    for (const b of [6, 30, 120, 300]) {
      await put(half, 'gaussian-blur', { blurriness: b });
      const s = b / 2;
      const at = [-2, -1, -0.5, 0, 0.5, 1, 2].map((k) => Math.round(k * s));
      const got = await see(at.map((d) => [960 + d, 540]));
      at.forEach((d, i) =>
        near(got[i][0], 127.5 * (1 + erf((d + 0.5) / s / Math.SQRT2)), 4, `blur ${b}, ${d} px from the edge`),
      );
    }
    await put(half, 'gaussian-blur', { blurriness: 60, direction: 'Vertical' });
    const [l, r] = await see([
      [955, 540],
      [965, 540],
    ]);
    near(l[0], 0, 2, 'vertical only');
    near(r[0], 255, 2, 'vertical only');
    // A smaller clip fades out at its edge, or keeps it.
    await put('<rect width="600" height="400" fill="#fff"/>', 'gaussian-blur', { blurriness: 60 }, 600, 400);
    near((await see([[660, 540]]))[0][0], 128, 8, 'soft edge');
    await ev(() => B.setBool(fx, 'effect/gaussian-blur/keepEdges', true));
    const [a, o] = await see([
      [664, 540],
      [655, 540],
    ]);
    near(a[0], 255, 3, 'kept edge');
    near(o[0], 0, 3, 'kept edge');
  });
  await test('effects: unsharp mask adds contrast at edges and leaves flat areas alone', async () => {
    await put(
      '<rect width="960" height="1080" fill="#505050"/><rect x="960" width="960" height="1080" fill="#b0b0b0"/>',
      'unsharp-mask',
      { amount: 1, radius: 10 },
    );
    const [far, dark, light, far2] = await see([
      [500, 540],
      [956, 540],
      [964, 540],
      [1400, 540],
    ]);
    near(far[0], 80, 1, 'flat');
    near(far2[0], 176, 1, 'flat');
    assert.ok(dark[0] < 55 && light[0] > 200, `${dark} ${light}`);
    await put(
      '<rect width="960" height="1080" fill="#7c7c7c"/><rect x="960" width="960" height="1080" fill="#848484"/>',
      'unsharp-mask',
      { amount: 3, radius: 10, threshold: 0.1 },
    );
    near((await see([[958, 540]]))[0][0], 124, 2, 'under the threshold');
  });
  await test('effects: crop, feather and letterbox follow the clip, not the frame', async () => {
    await put(white, 'crop', { left: 0.25, bottom: 0.5 });
    let g = await see([
      [478, 200],
      [483, 200],
      [1900, 200],
      [1000, 537],
      [1000, 543],
      [1918, 3],
    ]);
    assert.deepEqual(
      g.map((c) => c[0] > 128),
      [false, true, true, true, false, true],
    );
    await shot('effect-crop');
    // The same on a clip that is smaller, moved partly out of the frame and turned.
    await ev(() => {
      B.setSize(pic, 1000, 1000);
      B.setPosition(pic, -300, 40);
      B.setRotation(pic, Math.PI / 2);
    });
    await wait(); // Turned a quarter: its left is up, its bottom is left.
    g = await see([
      [600, 280],
      [600, 300],
      [190, 700],
      [210, 700],
    ]);
    assert.deepEqual(
      g.map((c) => c[0] > 128),
      [false, true, false, true],
    );
    await put(white, 'crop', { left: 0.25, feather: 200 });
    near((await see([[580, 540]]))[0][0], 128, 4, 'half way through the feather');
    await put(white, 'feather-edges', { amount: 150 });
    g = await see([
      [2, 540],
      [40, 540],
      [960, 540],
    ]);
    assert.ok(g[0][0] < 12 && g[1][0] > 40 && g[1][0] < 235, String(g));
    near(g[2][0], 255, 1, 'middle');
    await put(white, 'letterbox', {});
    const edge = Math.round((1080 - 1920 / 2.39) / 2);
    g = await see([
      [960, edge - 3],
      [960, edge + 3],
      [960, 1080 - edge - 4],
      [960, 1080 - edge + 3],
      [2, 540],
    ]);
    assert.deepEqual(
      g.map((c) => c[0] > 128),
      [false, true, true, false, true],
    );
    await ev(() => B.setEnum(fx, 'effect/letterbox/ratio', '1.00'));
    g = await see([
      [417, 540],
      [424, 540],
      [1495, 540],
      [1503, 540],
    ]);
    assert.deepEqual(
      g.map((c) => c[0] > 128),
      [false, true, true, false],
    );
  });
  await test('effects: chroma key takes the backdrop out and leaves the person', async () => {
    const skin = [224, 172, 140];
    const hair = [40, 30, 26];
    const shirt = [90, 110, 160];
    const scene = `<defs><linearGradient id="g"><stop offset="0" stop-color="#0a9a34"/><stop offset="1" stop-color="#14c24a"/></linearGradient></defs><rect width="1920" height="1080" fill="url(#g)"/><circle cx="960" cy="400" r="200" fill="rgb(${skin})"/><rect x="760" y="640" width="400" height="440" fill="rgb(${shirt})"/><rect x="860" y="180" width="200" height="60" fill="rgb(${hair})"/><rect x="300" y="700" width="200" height="200" fill="#888"/><rect x="1400" y="200" width="200" height="200" fill="rgb(120,190,130)"/>`;
    await put(scene, 'chroma-key', {});
    await ev(async () => {
      const g = B.create('graphic', true);
      const f = B.createFill('color', true);
      B.setShape(g, B.createShape('rect', true));
      B.setFill(g, f);
      B.setSize(g, 1920, 1080);
      engine.asset.setAny(f, 'fill/color/value', { r: 1, g: 0, b: 1, a: 1 });
      B.setDuration(g, 5);
      const t = E.newTrack(0);
      B.appendChild(t, g);
    });
    const [left, right, face, coat, dark, grey] = await see([
      [60, 500],
      [1860, 900],
      [960, 420],
      [960, 800],
      [960, 210],
      [400, 800],
    ]);
    for (const [c, n] of [
      [left, 'left'],
      [right, 'right'],
    ]) {
      near(c[0], 255, 6, `${n} is gone`);
      near(c[1], 0, 6, `${n} is gone`);
    }
    for (const [c, want, n] of [
      [face, skin, 'skin'],
      [coat, shirt, 'shirt'],
      [dark, hair, 'hair'],
      [grey, [136, 136, 136], 'grey'],
    ]) {
      c.forEach((v, i) => near(v, want[i], 10, n));
    }
    await shot('effect-key');
    await ev(() => B.setBool(fx, 'effect/chroma-key/showMatte', true));
    const m = await see([
      [60, 500],
      [960, 420],
    ]);
    near(m[0][0], 0, 4, 'matte');
    near(m[1][0], 255, 4, 'matte');
    await ev(() => B.setBool(fx, 'effect/chroma-key/showMatte', false));
    // Another backdrop, picked in the picture.
    await put(
      '<rect width="1920" height="1080" fill="#1a4fd0"/><circle cx="960" cy="540" r="200" fill="#e0ac8c"/>',
      'chroma-key',
      {},
    );
    await ev(() => {
      B.select(pic);
      editor.ui.setGlobalStateValue('nle.side', 'design');
      editor.ui.setGlobalStateValue('nle.inspector.tab', 'effects');
      engine.editor.addUndoStep();
    });
    await wait(300);
    await P().getByRole('button', { name: 'Pick the backdrop' }).first().click();
    const s = await P().locator('.stage').boundingBox();
    await P().mouse.click(s.x + s.width * 0.1, s.y + s.height * 0.1);
    await wait(500);
    const key = await ev(() => B.getColor(fx, 'effect/chroma-key/key'));
    near(key.r, 0x1a / 255, 0.02, 'picked');
    near(key.b, 0xd0 / 255, 0.02, 'picked');
    assert.equal(await ev(() => B.getBool(fx, 'effect/enabled')), true);
    const [out, inn] = await see([
      [100, 100],
      [960, 540],
    ]);
    assert.deepEqual(
      out.map((v) => v < 8),
      [true, true, true],
    );
    near(inn[0], 224, 8, 'kept');
    await P().keyboard.press('Control+z');
    await wait();
    near(await ev(() => B.getColor(fx, 'effect/chroma-key/key').g), 0.69, 0.01, 'undone');
  });
  await test('effects: noise goes, edges stay', async () => {
    const noisy =
      '<defs><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3"/><feColorMatrix values="0.35 0 0 0 0.32  0 0.35 0 0 0.32  0 0 0.35 0 0.32  0 0 0 0 1"/></filter></defs><rect width="1920" height="1080" filter="url(#n)"/><rect x="960" width="960" height="1080" fill="#fff" opacity=".55"/>';
    await put(noisy, null);
    const before = await stats(300, 300, 200, 200);
    const edge = await see([
      [950, 540],
      [970, 540],
    ]);
    await put(noisy, 'denoise', { amount: 0.6, color: 0.6, radius: 5 });
    const after = await stats(300, 300, 200, 200);
    const e2 = await see([
      [950, 540],
      [970, 540],
    ]);
    assert.ok(after[1] < before[1] * 0.5, `${before[1]} to ${after[1]}`);
    near(after[0], before[0], 2, 'as bright as before');
    const flat = await stats(1400, 300, 200, 200);
    near(e2[1][0] - e2[0][0], flat[0] - after[0], 6, 'the step is as sharp and as high');
  });
  await test('effects: limiter, black and white, vignette and glow', async () => {
    await put(
      '<rect width="640" height="1080" fill="#fff"/><rect x="640" width="640" height="1080" fill="#000"/><rect x="1280" width="640" height="1080" fill="#f00"/>',
      'limiter',
      { ceiling: 0.9, floor: 0.05 },
    );
    let g = await see([
      [300, 500],
      [900, 500],
      [1500, 500],
    ]);
    assert.ok(g[0][0] <= 231 && g[0][0] > 215, String(g));
    near(g[1][0], 13, 2, 'floor');
    assert.ok(Math.max(...g[2]) <= 231 && Math.min(...g[2]) >= 11 && g[2][0] > g[2][1] + 60, String(g[2]));
    await put(
      '<rect width="960" height="1080" fill="#f00"/><rect x="960" width="960" height="1080" fill="#00f"/>',
      'black-white',
    );
    g = await see([
      [300, 500],
      [1500, 500],
    ]);
    near(g[0][0], 54, 2, 'red');
    near(g[1][2], 18, 2, 'blue');
    assert.equal(new Set(g[0]).size, 1);
    await ev(() => B.setFloat(fx, 'effect/black-white/reds', 1));
    assert.ok((await see([[300, 500]]))[0][0] > 80);
    await put('<rect width="1920" height="1080" fill="#ccc"/>', 'edge-vignette', { amount: -0.8 });
    g = await see([
      [960, 540],
      [10, 10],
      [1910, 1070],
    ]);
    near(g[0][0], 204, 1, 'middle');
    assert.ok(g[1][0] < 90 && Math.abs(g[1][0] - g[2][0]) < 3, String(g));
    await shot('effect-vignette');
    await put(
      '<rect width="1920" height="1080" fill="#000"/><rect x="860" y="440" width="200" height="200" fill="#fff"/>',
      'bloom',
      { amount: 1, radius: 80 },
    );
    g = await see([
      [960, 540],
      [840, 540],
      [300, 540],
    ]);
    near(g[0][0], 255, 1, 'light');
    assert.ok(g[1][0] > 40 && g[1][0] < 200, String(g));
    near(g[2][0], 0, 1, 'far away');
  });
  await test('effects: dissolves have the right middle', async () => {
    const mid = async (type) => {
      await ev(async (type) => {
        for (const t of B.getChildren(E.page())) {
          B.destroy(t);
        }
        const t = E.newTrack();
        const one = (v, start) => {
          const g = B.create('graphic', true);
          const f = B.createFill('color', true);
          B.setShape(g, B.createShape('rect', true));
          B.setFill(g, f);
          B.setSize(g, 1920, 1080);
          engine.asset.setAny(f, 'fill/color/value', { r: v, g: v, b: v, a: 1 });
          B.setDuration(g, 3);
          B.appendChild(t, g);
          E.startAt(g, start);
          return g;
        };
        const a = one(0.8, 0);
        one(0.2, 3);
        E.transition(a, type);
        E.setTransitionDuration(a, 1);
      }, type);
      const at = await ev(() => {
        const l = E.cuts.clips(E.cuts.tracks()[0]);
        return (engine.runtime.evaluator.start(l[1]) + engine.runtime.evaluator.end(l[0])) / 2;
      });
      return (await see([[960, 540]], at))[0][0];
    };
    near(await mid('cross-fade'), 127.5, 4, 'dissolve');
    near(await mid('film-dissolve'), 255 * ((0.8 ** 2.2 + 0.2 ** 2.2) / 2) ** (1 / 2.2), 4, 'film dissolve');
    near(await mid('additive-dissolve'), 255, 2, 'additive dissolve');
  });
  await test('effects: the shelf holds the core, and the rest on request', async () => {
    await open('?ui=advanced');
    await P().locator('.dock [data-id="effects"]').click();
    await wait(500);
    const cards = () => P().locator('.panel.left .card').allInnerTexts();
    let l = (await cards()).map((s) => s.trim());
    await shot('effect-shelf');
    for (const n of [
      'Color correction',
      'Gaussian blur',
      'Unsharp mask',
      'Chroma key',
      'Crop',
      'Vignette',
      'Glow',
      'Mosaic',
      'Reduce noise',
    ]) {
      assert.ok(l.includes(n), `${n} is there: ${l}`);
    }
    for (const n of ['VHS', 'Strobe', 'Kaleidoscope', 'Glitch', 'Light leak']) {
      assert.ok(!l.includes(n), `${n} is not`);
    }
    assert.equal(new Set(l).size, l.length, 'nothing twice');
    await ev(() => editor.ui.setFeature?.('extraEffects', true) ?? editor.feature.enable('extraEffects'));
    await wait(500);
    l = (await cards()).map((s) => s.trim());
    assert.ok(l.includes('VHS'));
  });
  await test('effects: every core effect draws in the player as in an export', async () => {
    await open('?empty&ui=advanced');
    const ids = await ev(() =>
      engine.asset
        .findAssets('ly.img.effect', { page: 0, perPage: 100 })
        .then((r) =>
          r.assets
            .filter((a) => !a.meta.extra && a.payload.effects[0][0] !== 'color')
            .map((a) => a.payload.effects[0][0]),
        ),
    );
    for (const id of ids) {
      await put(
        '<defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#e84"/><stop offset="1" stop-color="#248"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/><circle cx="500" cy="300" r="160" fill="#fff"/><rect x="800" y="420" width="260" height="260" fill="#1a4"/>',
        id,
        {},
        1200,
        800,
      );
      await ev(() => B.setRotation(pic, 0.2));
      const off = await ev(async () => {
        const W = 96;
        const H = 54;
        const read = (s) => {
          const c = document.createElement('canvas');
          c.width = W;
          c.height = H;
          const x = c.getContext('2d');
          x.imageSmoothingQuality = 'high';
          x.drawImage(s, 0, 0, W, H);
          return x.getImageData(0, 0, W, H).data;
        };
        const want = read(
          await createImageBitmap(
            await B.export(E.page(), { mimeType: 'image/png', time: 0, targetHeight: 1080 }),
          ),
        );
        let least = 1e9;
        for (let i = 0; i < 12 && least > 6; i++) {
          const live = await new Promise((ok) => {
            const stop = engine.runtime.watchFrames((c) => {
              const d = read(c);
              setTimeout(() => stop(), 0);
              ok(d);
            });
          });
          let s = 0;
          for (let k = 0; k < live.length; k++) {
            s += Math.abs(live[k] - want[k]);
          }
          least = Math.min(least, s / live.length);
          await new Promise((r) => setTimeout(r, 60));
        }
        return [least, String(engine.runtime.lastError)];
      });
      assert.ok(off[0] < 5 && !/rror/.test(off[1]), `${id}: off by ${off}`);
    }
  });
}
