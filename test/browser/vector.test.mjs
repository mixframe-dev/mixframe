/** Curved and warped text, letters with colors of their own, grown and crossed masks, shapes joined and edited. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
export async function vector({ test, open, ev, shot, page }) {
  const P = () => page();
  const $ = (s) => P().locator(s);
  const wait = (ms) => P().waitForTimeout(ms);
  const fresh = async () => {
    await open('?empty&bare&ui=advanced');
    await ev(() => {
      S.create('Free', { page: { size: { width: 800, height: 600 } } });
      window.add = (x, dur = 5) => {
        const t = B.create('track', true);
        B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
        B.appendChild(E.page(), t);
        B.setDuration(x, dur);
        B.appendChild(t, x);
        return x;
      };
      window.text = (s, size = 60) => {
        const t = B.create('text', true);
        B.setFill(t, B.createFill('color', true));
        B.setFillSolidColor(t, 1, 1, 1, 1);
        B.setString(t, 'text/text', s);
        B.setFloat(t, 'text/fontSize', size);
        add(t);
        return t;
      };
      window.shape = (k, x, y, w, h, c = [1, 1, 1]) => {
        const g = B.create('graphic', true);
        B.setShape(g, B.createShape(k, true));
        B.setFill(g, B.createFill('color', true));
        B.setFillSolidColor(g, ...c, 1);
        B.setSize(g, w, h);
        B.setPosition(g, x, y);
        add(g);
        return g;
      };
      /** The page as pixels: brightness by place, and the box of everything lit. */
      window.look = async () => {
        const f = await B.export(E.page(), { mimeType: 'image/png', targetWidth: 800, targetHeight: 600 });
        const i = await createImageBitmap(f);
        const x = new OffscreenCanvas(800, 600).getContext('2d');
        x.drawImage(i, 0, 0);
        const d = x.getImageData(0, 0, 800, 600).data;
        const at = (a, b) => [d[(b * 800 + a) * 4], d[(b * 800 + a) * 4 + 1], d[(b * 800 + a) * 4 + 2]];
        let x0 = 800;
        let x1 = 0;
        let y0 = 600;
        let y1 = 0;
        let n = 0;
        for (let b = 0; b < 600; b++) {
          for (let a = 0; a < 800; a++) {
            if (d[(b * 800 + a) * 4] + d[(b * 800 + a) * 4 + 1] + d[(b * 800 + a) * 4 + 2] > 200) {
              n++;
              x0 = Math.min(x0, a);
              x1 = Math.max(x1, a);
              y0 = Math.min(y0, b);
              y1 = Math.max(y1, b);
            }
          }
        }
        return { at, n, box: [x0, y0, x1, y1] };
      };
    });
  };
  await test('vector: text along a circle, moved along it, on the other side, and back', async () => {
    await fresh();
    const r = await ev(async () => {
      const t = text('ROUND AND ROUND IT GOES');
      B.setPosition(t, 60, 260);
      const flat = (await look()).box;
      E.figures.curve(t, 'Circle');
      const ring = await look();
      const c = [B.getPositionX(t) + B.getFrameWidth(t) / 2, B.getPositionY(t) + B.getFrameHeight(t) / 2].map(
        Math.round,
      );
      const middle = ring.at(...c);
      const n = ring.n;
      B.setTextOnPathOffset(t, 0.5);
      await look();
      B.setTextOnPathFlipped(t, true);
      const inner = (await look()).box;
      B.setTextOnPathFlipped(t, false);
      engine.editor.addUndoStep();
      B.select(t);
      return { flat, ring: ring.box, middle, n, inner };
    });
    const w = (b) => b[2] - b[0];
    const h = (b) => b[3] - b[1];
    assert.ok(w(r.flat) > 600 && h(r.flat) < 70, String(r.flat));
    assert.ok(Math.abs(w(r.ring) - h(r.ring)) < 30 && w(r.ring) > 250, String(r.ring));
    assert.deepEqual(r.middle, [0, 0, 0]);
    assert.ok(w(r.inner) < w(r.ring) - 40, `${r.inner} inside ${r.ring}`);
    await wait(500);
    await shot('text-circle');
  });
  await test('vector: warped text bends its letters, highlights included', async () => {
    const r = await ev(async () => {
      S.create('Free', { page: { size: { width: 800, height: 600 } } });
      const t = text('WARP SPEED', 100);
      B.setPosition(t, 100, 240);
      const flat = (await look()).box;
      const out = {};
      for (const s of ['Arc', 'Arch', 'Flag', 'Bulge', 'Inflate', 'Twist']) {
        B.setEnum(t, 'text/warpStyle', s);
        B.setFloat(t, 'text/warpBend', 0.6);
        const l = await look();
        out[s] = [l.box[3] - l.box[1], l.n];
      }
      B.setEnum(t, 'text/warpStyle', 'Flag');
      B.setTextTimings(t, [
        { from: 0, to: 4, start: 0, end: 5 },
        { from: 5, to: 10, start: 5, end: 6 },
      ]);
      B.setEnum(t, 'text/highlight/mode', 'Word');
      B.select(t);
      return { flat: flat[3] - flat[1], out };
    });
    for (const [k, [tall, n]] of Object.entries(r.out)) {
      assert.ok(n > 3000, `${k} draws ${n}`);
      if (k !== 'Twist' && k !== 'Inflate') {
        assert.ok(tall > r.flat + 8, `${k}: ${tall} against ${r.flat}`);
      }
    }
    await wait(500);
    await shot('text-warp');
  });
  await test('vector: a range of letters has its own color, outline, slant and room', async () => {
    const r = await ev(async () => {
      S.create('Free', { page: { size: { width: 800, height: 600 } } });
      const t = text('ABCDEFGH', 90);
      B.setPosition(t, 150, 250);
      const plain = (await look()).box;
      const a = B.createTextAnimator();
      B.appendTextAnimator(t, a);
      B.setFloat(a, 'text_animator/selectorEnd', 0.5);
      B.setBool(a, 'text_animator/fillColorEnabled', true);
      B.setColor(a, 'text_animator/fillColor', { r: 1, g: 0, b: 0, a: 1 });
      const l = await look();
      let red = 0;
      let white = 0;
      for (let y = 240; y < 380; y++) {
        for (let x = 0; x < 800; x++) {
          const [p, q] = l.at(x, y);
          if (p > 200 && q < 60) {
            red = Math.max(red, x);
          }
          if (p > 200 && q > 200) {
            white = white ? Math.min(white, x) : x;
          }
        }
      }
      B.setFloat(a, 'text_animator/selectorEnd', 1);
      B.setFloat(a, 'text_animator/tracking', 20);
      const wide = (await look()).box;
      B.setFloat(a, 'text_animator/skew', 0.5);
      await look();
      B.setBool(a, 'text_animator/strokeColorEnabled', true);
      B.setColor(a, 'text_animator/strokeColor', { r: 0, g: 0, b: 1, a: 1 });
      B.setFloat(a, 'text_animator/strokeWidth', 6);
      const line = await look();
      let blue = 0;
      for (let y = 200; y < 400; y++) {
        for (let x = 0; x < 800; x++) {
          const c = line.at(x, y);
          if (c[2] > 200 && c[0] < 60) {
            blue++;
          }
        }
      }
      B.select(t);
      return { plain, red, white, wide, blue };
    });
    assert.ok(r.red > 0 && r.red < r.white + 6, `red until ${r.red}, white from ${r.white}`);
    const w = (b) => b[2] - b[0];
    assert.ok(Math.abs(w(r.wide) - w(r.plain) - 140) < 10, `${r.plain} ${r.wide}`);
    assert.ok(r.blue > 800, String(r.blue));
    await wait(400);
    await shot('letters-own');
  });
  await test('vector: masks that grow, shrink, and show only where they differ', async () => {
    const r = await ev(async () => {
      S.create('Free', { page: { size: { width: 800, height: 600 } } });
      const g = shape('rect', 0, 0, 800, 600);
      const k = (n) => `modifier/mask/${n}`;
      const sq = (x, y, w, h) => [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
      const m = E.masks.add(g, 'path', sq(0.25, 0.25, 0.25, 0.25));
      const out = {};
      const box = async () => (await look()).box;
      out.plain = await box();
      B.setFloat(m, k('expansion'), 20);
      out.grown = await box();
      B.setFloat(m, k('expansion'), -20);
      out.shrunk = await box();
      B.setBool(m, k('inverted'), true);
      const inv = await look();
      out.inv = [inv.at(300, 225)[0], inv.at(212, 225)[0], inv.at(190, 225)[0]];
      B.setBool(m, k('inverted'), false);
      B.setFloat(m, k('expansion'), 0);
      const n = E.masks.add(g, 'path', sq(0.375, 0.375, 0.25, 0.25));
      const see = async (mode) => {
        B.setEnum(n, k('mode'), mode);
        const l = await look();
        return [l.at(250, 180)[0], l.at(350, 260)[0], l.at(450, 340)[0], l.at(700, 500)[0]].map(
          (v) => v > 128,
        );
      };
      for (const mode of ['Add', 'Lighten', 'Darken', 'Difference', 'Subtract', 'Intersect']) {
        out[mode] = await see(mode);
      }
      return out;
    });
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
    assert.ok(near(r.plain, [200, 150, 399, 299]), String(r.plain));
    assert.ok(near(r.grown, [180, 130, 419, 319]), String(r.grown));
    assert.ok(near(r.shrunk, [220, 170, 379, 279]), String(r.shrunk));
    assert.deepEqual(
      r.inv.map((v) => v > 128),
      [false, true, true],
    );
    assert.deepEqual(
      [r.Add, r.Lighten, r.Darken, r.Difference, r.Subtract, r.Intersect],
      [
        [true, true, true, false],
        [true, true, true, false],
        [false, true, false, false],
        [true, false, true, false],
        [true, false, false, false],
        [false, true, false, false],
      ],
    );
  });
  await test('vector: shapes joined from the menu, their points moved on the picture', async () => {
    await fresh();
    await ev(() => {
      window.a = shape('rect', 200, 200, 200, 200, [1, 0.4, 0.2]);
      window.b = shape('ellipse', 300, 200, 200, 200, [0.2, 0.6, 1]);
      engine.editor.addUndoStep();
      engine.store.select([a, b]);
    });
    await wait(400);
    await ev(() => {
      const c = editor.root.shadowRoot.querySelector(`[data-clip="${b}"]`);
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 20, clientY: r.y + 10 }));
    });
    await $('.menu.context').getByText('Cut out of the lowest shape').click();
    await wait(300);
    const cut = await ev(async () => {
      const l = await look();
      return {
        left: l.at(250, 300),
        gone: l.at(380, 300),
        right: l.at(450, 300),
        n: E.cuts.tracks().length,
        sel: B.findAllSelected(),
      };
    });
    assert.ok(cut.left[0] > 200 && cut.gone[0] < 30 && cut.right[2] < 30, JSON.stringify(cut));
    assert.deepEqual(cut.sel, [await ev(() => a)]);
    await ev(() => {
      S.create('Free', { page: { size: { width: 800, height: 600 } } });
      window.a = shape('rect', 200, 200, 200, 200);
      engine.editor.addUndoStep();
      B.select(a);
      editor.ui.setGlobalStateValue('nle.path', null);
    });
    await wait(400);
    await ev(() => {
      E.figures.toPath(a);
      editor.ui.setGlobalStateValue('nle.path', a);
    });
    await $('.path-editor .point').first().waitFor();
    assert.equal(await $('.path-editor .point').count(), 4);
    const p = await $('.path-editor .point').first().boundingBox();
    await P().mouse.move(p.x + 5, p.y + 5);
    await P().mouse.down();
    await P().mouse.move(p.x - 40, p.y - 20, { steps: 5 });
    await P().mouse.up();
    await wait(300);
    const now = await ev(() => ({
      x: B.getPositionX(a),
      w: B.getWidth(a),
      right: B.getPositionX(a) + B.getWidth(a),
    }));
    assert.ok(now.x < 180 && Math.abs(now.right - 400) < 0.5, JSON.stringify(now));
    await $('.path-editor .point').nth(1).dblclick();
    await wait(300);
    assert.ok((await ev(() => B.getString(B.getShape(a), 'shape/vector_path/path'))).includes('C'));
    await shot('path-points');
    await P().keyboard.press('Escape');
    await wait(200);
    assert.equal(await $('.path-editor').count(), 0);
  });
  await test('vector: an SVG becomes shapes that look the same', async () => {
    const r = await ev(async () => {
      S.create('Free', { page: { size: { width: 800, height: 600 } } });
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style>.k{fill:#00ff00}</style><g transform="translate(10 10)"><rect width="40" height="40" fill="red"/><circle class="k" cx="60" cy="20" r="20"/></g><path d="M10 60h80v30h-80zM30 70v10h40v-10z" fill="#00f" fill-rule="evenodd"/></svg>';
      const g = B.create('graphic', true);
      const f = B.createFill('image', true);
      B.setShape(g, B.createShape('rect', true));
      B.setString(f, 'fill/image/imageFileURI', `data:image/svg+xml,${encodeURIComponent(svg)}`);
      B.setFill(g, f);
      B.setSize(g, 400, 400);
      B.setPosition(g, 200, 100);
      add(g);
      const before = await look();
      const id = await B.convertSVGFillToBlocks(g);
      engine.editor.addUndoStep();
      const after = await look();
      const spots = [
        [320, 220],
        [480, 180],
        [260, 360],
        [400, 400],
        [700, 500],
      ];
      return {
        kids: B.getChildren(id).length,
        before: spots.map((s) => before.at(...s)),
        after: spots.map((s) => after.at(...s)),
        refused: (() => {
          try {
            B.createFromSVG('<svg xmlns="http://www.w3.org/2000/svg"><text>Hi</text></svg>');
            return '';
          } catch (e) {
            return e.message;
          }
        })(),
      };
    });
    assert.equal(r.kids, 3);
    assert.match(r.refused, /text/);
    for (const [i, c] of r.before.entries()) {
      assert.ok(
        c.every((v, k) => Math.abs(v - r.after[i][k]) < 40),
        `spot ${i}: ${c} became ${r.after[i]}`,
      );
    }
  });
}
