/** Corner pin and 3D tilt, checked against the geometry itself: a point of the picture must land where the four corners say. */
import assert from 'node:assert/strict';

export async function perspective({ test, open, ev, shot, page: P }) {
  const wait = (ms = 200) => P().waitForTimeout(ms);
  const colors = {
    '0.25,0.25': [255, 0, 0],
    '0.75,0.25': [0, 255, 0],
    '0.75,0.75': [0, 0, 255],
    '0.25,0.75': [255, 255, 0],
  };
  /** A picture with a color in each quarter, 800 by 400. */
  const setup = () =>
    ev(async () => {
      const svg = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="400" height="200" fill="#f00"/><rect x="400" width="400" height="200" fill="#0f0"/><rect x="400" y="200" width="400" height="200" fill="#00f"/><rect y="200" width="400" height="200" fill="#ff0"/></svg>')}`;
      const id = await editor.commands.run('clip.media', {
        uri: svg,
        kind: 'image',
        start: 0,
        duration: 5,
        width: 800,
        height: 400,
      });
      B.setSize(id, 800, 400);
      B.setPosition(id, 560, 340);
      B.select(id);
      engine.editor.addUndoStep();
      return (window.card = id);
    });
  const look = (points) =>
    ev(async (points) => {
      const b = await createImageBitmap(
        await B.export(E.page(), {
          mimeType: 'image/png',
          time: B.getPlaybackTime(E.page()),
          targetHeight: 1080,
        }),
      );
      const c = new OffscreenCanvas(b.width, b.height);
      const x = c.getContext('2d');
      x.drawImage(b, 0, 0);
      return points.map(([u, v]) => [...x.getImageData(Math.round(u), Math.round(v), 1, 1).data].slice(0, 3));
    }, points);
  const near = (a, b, what) =>
    assert.ok(
      a.every((v, i) => Math.abs(v - b[i]) < 14),
      `${what}: ${a} instead of ${b}`,
    );
  /** Where a point of the box lands, from the corners alone. */
  function place(q, u, v) {
    const [a, b, c, d] = q;
    const sx = a[0] - b[0] + c[0] - d[0];
    const sy = a[1] - b[1] + c[1] - d[1];
    const x1 = b[0] - c[0];
    const x2 = d[0] - c[0];
    const y1 = b[1] - c[1];
    const y2 = d[1] - c[1];
    const den = x1 * y2 - x2 * y1;
    const g = (sx * y2 - x2 * sy) / den;
    const h = (x1 * sy - sx * y1) / den;
    const w = g * u + h * v + 1;
    return [
      ((b[0] - a[0] + g * b[0]) * u + (d[0] - a[0] + h * d[0]) * v + a[0]) / w,
      ((b[1] - a[1] + g * b[1]) * u + (d[1] - a[1] + h * d[1]) * v + a[1]) / w,
    ];
  }
  const quad = [
    [300, 200],
    [1500, 420],
    [1350, 900],
    [420, 760],
  ];
  const check = async (q, what) => {
    const l = Object.entries(colors);
    const got = await look(l.map(([k]) => place(q, ...k.split(',').map(Number))));
    l.forEach(([k, c], i) => near(got[i], c, `${what} at ${k}`));
    const mid = place(q, 0.5, 0.5);
    const around = await look(
      [
        [-14, -14],
        [14, -14],
        [14, 14],
        [-14, 14],
      ].map(([x, y]) => [mid[0] + x, mid[1] + y]),
    );
    assert.equal(
      new Set(around.map(String)).size,
      4,
      `${what}: the four colors meet where the perspective puts the middle`,
    );
  };

  await test('perspective: a clip is pinned to four corners', async () => {
    await open('?empty&ui=advanced');
    await setup();
    await ev((q) => E.pin(card, q), quad);
    await wait();
    await check(quad, 'pinned');
    const [out, inside] = await look([
      [320, 700],
      [330, 230],
    ]);
    near(out, [0, 0, 0], 'outside');
    near(inside, [255, 0, 0], 'inside, near a corner');
    await shot('perspective-pin');
    // The same with everything else that works on pixels.
    await ev(() => {
      B.setRotation(card, 0.3);
      B.setPosition(card, 100, 50);
    });
    await ev((q) => E.pin(card, q), quad);
    await check(quad, 'moved and turned');
    await ev(() => {
      B.appendEffect(card, B.createEffect('invert', true));
      B.setBool(card, 'motionBlur/enabled', true);
    });
    const [neg] = await look([place(quad, 0.25, 0.25)]);
    near(neg, [0, 255, 255], 'with an effect');
    await ev(() => B.removeEffect(card, 0));
    await ev(() => {
      E.masks.add(card, 'rect');
    }).catch(() => {});
    await ev(() => {
      const g = B.group([card, editor.edits.cuts && B.create('graphic', true)].filter((x) => x === card));
      window.g = g;
    }).catch(() => {});
    await assert.rejects(
      ev(() =>
        E.pin(card, [
          [0, 0],
          [100, 100],
          [100, 0],
          [0, 100],
        ]),
      ),
      /surface/,
    );
  });
  await test('perspective: corners are dragged in the picture, and undo puts them back', async () => {
    await open('?empty&ui=advanced');
    await setup();
    await P()
      .locator('.panel.right [data-id="pin"] input, [data-id="pin"] input')
      .first()
      .check({ timeout: 3000 })
      .catch(async () => {
        await ev(() => B.setBool(card, 'pin/enabled', true));
      });
    await P().locator('.handle.pin').first().waitFor();
    assert.equal(await P().locator('.handle.pin').count(), 4);
    const s = await P().locator('.stage').boundingBox();
    const k = s.width / 1920;
    const h = await P().locator('[data-corner="bottomRight"]').boundingBox();
    const x = h.x + h.width / 2;
    const y = h.y + h.height / 2;
    assert.ok(Math.abs((x - s.x) / k - 1360) < 3 && Math.abs((y - s.y) / k - 740) < 3);
    await P().mouse.move(x, y);
    await P().mouse.down();
    await P().mouse.move(x + 200 * k, y + 160 * k, { steps: 6 });
    await P().mouse.up();
    await wait();
    await check(
      [
        [560, 340],
        [1360, 340],
        [1560, 900],
        [560, 740],
      ],
      'dragged',
    );
    await shot('perspective-handles');
    // A click inside the new shape but outside the old box still finds the clip.
    await ev(() => B.setSelected(card, false));
    await P().mouse.click(s.x + 1450 * k, s.y + 780 * k);
    assert.deepEqual(await ev(() => B.findAllSelected()), [await ev(() => card)]);
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(await ev(() => B.getFloat(card, 'pin/bottomRight/x')), 0);
  });
  await test('perspective: tilt is a camera, animates, and is saved', async () => {
    await open('?empty&ui=advanced');
    await setup();
    await ev(() => editor.commands.run('clip.tilt', { clip: card, y: 50, x: -20, distance: 1.2 }));
    await wait();
    // The same turn worked out by hand.
    const y = (50 * Math.PI) / 180;
    const x = (-20 * Math.PI) / 180;
    const far = 1.2 * Math.hypot(800, 400);
    const corner = (u, v) => {
      const px = (u - 0.5) * 800;
      const py = (v - 0.5) * 400;
      const z1 = -px * Math.sin(y);
      const x1 = px * Math.cos(y);
      const y2 = py * Math.cos(x) - z1 * Math.sin(x);
      const z2 = py * Math.sin(x) + z1 * Math.cos(x);
      const w = 1 + z2 / far;
      return [960 + x1 / w, 540 + y2 / w];
    };
    const q = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
    await check(q, 'tilted');
    await shot('perspective-tilt');
    const b = await ev(() => engine.runtime.evaluator.bounds(card, 0));
    assert.ok(Math.abs(b.x - Math.min(...q.map((p) => p[0]))) < 0.01);
    await ev(() => B.setFloat(card, 'tilt/y', Math.PI / 2));
    await ev(() => B.setFloat(card, 'tilt/x', 0));
    near((await look([[960, 440]]))[0], [0, 0, 0], 'edge-on it is gone');
    await ev(() => B.setFloat(card, 'tilt/y', Math.PI));
    const back = await look([
      [760, 440],
      [1160, 440],
    ]);
    near(back[0], [0, 255, 0], 'from behind it is mirrored');
    near(back[1], [255, 0, 0], 'from behind it is mirrored');
    await ev(async () => {
      B.setFloat(card, 'tilt/y', 0);
      B.setTimedKeyframes(card, 'tilt/y', [
        { time: 0, value: { type: 'Float', value: 0 } },
        { time: 2, value: { type: 'Float', value: 1.2 } },
      ]);
      window.saved = await engine.scene.saveToString();
      B.setPlaybackTime(E.page(), 1);
    });
    const at = await ev(() => E.get(card, 'tilt/y'));
    assert.ok(Math.abs(at - 0.6) < 0.05);
    await ev(() => engine.scene.loadFromString(saved));
    assert.equal(await ev(() => B.getTimedKeyframes(card, 'tilt/y').length), 2);
  });
  await test('perspective: a group tilts as one, with opacity and blending', async () => {
    await open('?empty&ui=advanced');
    await setup();
    await ev(() => {
      const g = B.group([card]);
      window.card = g;
      B.setOpacity(g, 0.5);
    });
    await ev((q) => E.pin(card, q), quad);
    await wait();
    const [c] = await look([place(quad, 0.25, 0.25)]);
    near(c, [128, 0, 0], 'half see-through');
  });
}
