/** Picking several clips on the timeline, and moving, grouping, copying and deleting them together. */
import assert from 'node:assert/strict';

export async function selecting({ test, open, ev, shot, browser, url, watch, page: P }) {
  const wait = (ms = 150) => P().waitForTimeout(ms);
  const names = () =>
    ev(() =>
      B.findAllSelected()
        .map((id) => editor.utils.generateBlockName(id))
        .sort(),
    );
  /** Six plain clips on three picture tracks and one with sound, at known times. */
  const film = () =>
    ev(async () => {
      const put = (name, start, length, track) => {
        const g = B.create('graphic', true);
        const f = B.createFill('color', true);
        B.setShape(g, B.createShape('rect', true));
        B.setFill(g, f);
        B.setSize(g, 300, 200);
        B.setName(g, name);
        B.setDuration(g, length);
        B.appendChild(track, g);
        E.startAt(g, start);
        return g;
      };
      const [t1, t2, t3] = [E.newTrack(), E.newTrack(), E.newTrack()];
      window.t = [t1, t2, t3];
      window.c = {
        a: put('a', 0, 1, t1),
        b: put('b', 2, 1, t1),
        c: put('c', 1, 1, t2),
        d: put('d', 4, 1, t2),
        e: put('e', 0.5, 1, t3),
        f: put('f', 6, 1, t3),
      };
      window.surf = await editor.commands.run('clip.media', {
        uri: 'surf.mp4',
        kind: 'video',
        start: 8,
        duration: 2,
      });
      engine.store.select([]);
      editor.edits.tidy();
      engine.editor.addUndoStep();
      engine.store.clearHistory();
    });
  const at = (n) =>
    P()
      .locator('.timeline .clip', { hasText: new RegExp(`^${n}$`) })
      .first();
  const place = () =>
    ev(() =>
      Object.fromEntries(
        Object.entries(c)
          .filter(([, id]) => B.isValid(id))
          .map(([k, id]) => [
            k,
            [Math.round(engine.runtime.evaluator.start(id) * 100) / 100, t.indexOf(B.getParent(id))],
          ]),
      ),
    );
  const box = async (from, to, keys = []) => {
    for (const k of keys) {
      await P().keyboard.down(k);
    }
    await P().mouse.move(...from);
    await P().mouse.down();
    await P().mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await P().mouse.move(...to, { steps: 4 });
    await wait(60);
  };
  const drop = async (keys = []) => {
    await P().mouse.up();
    for (const k of keys) {
      await P().keyboard.up(k);
    }
    await wait();
  };
  const rect = async (n) => at(n).boundingBox();
  const scale = async () => {
    const [a, b] = [await rect('a'), await rect('b')];
    return (b.x - a.x) / 2;
  };

  await test('selecting: a box picks what it touches, with its sound; Shift adds', async () => {
    await open('?empty&ui=default');
    await film();
    await wait(300);
    const a = await rect('a');
    const e = await rect('e');
    const c = await rect('c');
    const k = await scale();
    // From empty space right of c, up and left over c and b's row edge.
    const b = await rect('b');
    const start = [b.x + b.width + k * 0.6, a.y + a.height / 2];
    await box(start, [b.x + 6, c.y + c.height / 2]);
    assert.ok(await P().locator('.lasso').isVisible());
    await shot('select-box');
    await drop();
    assert.deepEqual(await names(), ['b']);
    assert.equal(await P().locator('.lasso').count(), 0);
    assert.equal(await ev(() => B.getPlaybackTime(E.page())), 0, 'the playhead stays');
    await box(
      [b.x + b.width + k * 0.6, c.y + c.height / 2],
      [c.x + c.width - 8, c.y + c.height / 2 - 2],
      ['Shift'],
    );
    await drop(['Shift']);
    assert.deepEqual(await names(), ['b', 'c'], 'Shift adds');
    const f = await rect('f');
    await box([f.x + f.width + k * 0.4, e.y + 5], [e.x + 4, a.y + a.height - 4]);
    await drop();
    assert.deepEqual(await names(), ['a', 'b', 'c', 'd', 'e', 'f']);
    // Picture and sound are picked together.
    const s = await P().locator('.timeline .row.picture .clip', { hasText: 'surf' }).boundingBox();
    await box([s.x + s.width + 20, s.y + s.height / 2], [s.x + s.width - 10, s.y + s.height / 2 + 3]);
    await drop();
    assert.equal(await ev(() => B.findAllSelected().length), 2);
    assert.deepEqual(
      await ev(() =>
        B.findAllSelected()
          .map((x) => B.getType(x).split('/').pop())
          .sort(),
      ),
      ['audio', 'graphic'],
    );
    // A plain click still clears, and moves the playhead.
    await P().mouse.click(b.x + b.width + k * 0.5, a.y + a.height / 2);
    await wait();
    assert.deepEqual(await names(), []);
    assert.ok(Math.abs((await ev(() => B.getPlaybackTime(E.page()))) - 3.5) < 0.1);
  });
  await test('selecting: Shift-click adds and takes away', async () => {
    await open('?empty&ui=default');
    await film();
    await at('a').click();
    await at('d').click({ modifiers: ['Shift'] });
    await at('f').click({ modifiers: ['Shift'] });
    assert.deepEqual(await names(), ['a', 'd', 'f']);
    await at('d').click({ modifiers: ['Shift'] });
    assert.deepEqual(await names(), ['a', 'f']);
    await at('f').click();
    assert.deepEqual(await names(), ['f'], 'a plain click picks one again');
    await P()
      .locator('.row.audio .clip')
      .first()
      .click({ modifiers: ['Shift'] });
    assert.equal(await ev(() => B.findAllSelected().length), 3, 'its picture came along');
  });
  await test('selecting: several clips move together, in time and across tracks', async () => {
    await open('?empty&ui=default');
    await film();
    await wait(300);
    const k = await scale();
    await at('a').click();
    await at('b').click({ modifiers: ['Shift'] });
    await at('d').click({ modifiers: ['Shift'] });
    const b = await rect('b');
    const y = b.y + b.height / 2;
    const up = (await rect('d')).y - b.y;
    const was = await place();
    await P().keyboard.down('Alt');
    await box([b.x + b.width / 2, y], [b.x + b.width / 2 + k * 3, y]);
    await drop();
    await P().keyboard.up('Alt');
    let now = await place();
    for (const n of 'abd') {
      assert.ok(Math.abs(now[n][0] - was[n][0] - 3) < 0.06, `${n} went ${now[n][0] - was[n][0]}`);
      assert.equal(now[n][1], was[n][1]);
    }
    for (const n of 'cef') {
      assert.deepEqual(now[n], was[n]);
    }
    await P().keyboard.press('Control+z');
    await wait();
    assert.deepEqual(await place(), was, 'one undo step');
    // One track up: a and b from the first to the second, d from the second to the third.
    await at('a').click();
    await at('b').click({ modifiers: ['Shift'] });
    await at('d').click({ modifiers: ['Shift'] });
    await P().keyboard.down('Alt');
    await box([b.x + b.width / 2, y], [b.x + b.width / 2 + k * 7, y + up]);
    await shot('select-move');
    await drop();
    await P().keyboard.up('Alt');
    now = await place();
    assert.deepEqual([now.a[1], now.b[1], now.d[1]], [1, 1, 2]);
    assert.ok(Math.abs(now.d[0] - 11) < 0.06);
    // No further than the first moment.
    await box([(await rect('b')).x + 8, (await rect('b')).y + 10], [0, (await rect('b')).y + 10]);
    await drop();
    now = await place();
    assert.equal(Math.min(now.a[0], now.b[0], now.d[0]), 0);
    assert.ok(Math.abs(now.b[0] - now.a[0] - 2) < 0.06);
  });
  await test('selecting: a group is picked, moved, copied and deleted as one, on its own tracks', async () => {
    await open('?empty&ui=default');
    await film();
    await wait(300);
    await at('a').click();
    await at('d').click({ modifiers: ['Shift'] });
    await P().keyboard.press('Control+g');
    await wait();
    assert.equal(await P().locator('.clip.grouped').count(), 2);
    assert.deepEqual((await place()).a, [0, 0]);
    await shot('select-group');
    await at('f').click();
    await at('d').click();
    assert.deepEqual(await names(), ['a', 'd']);
    await at('d').click({ modifiers: ['Alt'] });
    assert.deepEqual(await names(), ['d'], 'Alt picks one');
    await at('a').click();
    const k = await scale();
    const a = await rect('a');
    await box([a.x + a.width / 2, a.y + 8], [a.x + a.width / 2 + k * 7, a.y + 8]);
    await drop();
    const now = await place();
    assert.ok(now.a[0] > 6 && Math.abs(now.d[0] - now.a[0] - 4) < 0.06);
    await P().keyboard.press('Control+z');
    await wait();
    await at('a').click();
    await ev(async () => {
      await editor.actions.run('selection.duplicate');
      engine.editor.addUndoStep();
    });
    await wait();
    assert.equal(await P().locator('.clip.grouped').count(), 4);
    assert.equal(
      await ev(() => E.cuts.family(B.findAllSelected()[0]).length),
      2,
      'the copy is a group of its own',
    );
    await P().keyboard.press('Delete');
    await wait();
    assert.equal(await P().locator('.clip.grouped').count(), 2);
    await at('d').click();
    await P().keyboard.press('Control+Shift+g');
    await wait();
    assert.equal(await P().locator('.clip.grouped').count(), 0);
    await at('a').click();
    assert.deepEqual(await names(), ['a']);
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(await P().locator('.clip.grouped').count(), 2);
    // The menu offers it too.
    await at('a').click({ button: 'right' });
    await P().locator('[role=menuitem]', { hasText: 'Ungroup' }).click();
    await wait();
    assert.equal(await P().locator('.clip.grouped').count(), 0);
  });
  await test('selecting: several clips are cut and pasted, and deleted', async () => {
    await open('?empty&ui=default');
    await film();
    await wait(300);
    await at('b').click();
    await at('c').click({ modifiers: ['Shift'] });
    await P().keyboard.press('Control+x');
    await wait();
    assert.equal(await at('b').count(), 0);
    await ev(() => B.setPlaybackTime(E.page(), 9));
    await P().keyboard.press('Control+v');
    await wait();
    const got = await ev(() =>
      B.findAllSelected()
        .map((id) => [
          B.getName(id),
          Math.round(engine.runtime.evaluator.start(id) * 100) / 100,
          t.indexOf(B.getParent(id)),
        ])
        .sort(),
    );
    assert.deepEqual(
      got,
      [
        ['b', 10, 0],
        ['c', 9, 1],
      ],
      'with their distance, on their own tracks',
    );
    const n = await P().locator('.timeline .clip').count();
    await P().keyboard.press('Delete');
    await wait();
    assert.equal(await P().locator('.timeline .clip').count(), n - 2);
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(await P().locator('.timeline .clip').count(), n);
    await at('a').click();
    await P().keyboard.press('Control+a');
    await P().keyboard.press('Delete');
    await wait();
    assert.equal(await P().locator('.timeline .clip').count(), 0);
  });
  await test('selecting: locked tracks stay out of it', async () => {
    await open('?empty&ui=default');
    await film();
    await wait(300);
    await ev(() => {
      B.setBool(t[1], 'selectionEnabled', false);
      for (const x of B.getChildren(t[1])) {
        B.setBool(x, 'selectionEnabled', false);
      }
      engine.editor.addUndoStep();
    });
    await wait();
    const f = await rect('f');
    const a = await rect('a');
    const k = await scale();
    await box([f.x + f.width + k * 0.4, f.y + 5], [a.x + 4, a.y + a.height - 4]);
    await drop();
    assert.deepEqual(await names(), ['a', 'b', 'e', 'f']);
  });
}
