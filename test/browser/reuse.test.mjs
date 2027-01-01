/** Reusable clips by hand: made, copied, changed, spread and let go. */
import assert from 'node:assert/strict';

export async function reuse({ test, open, ev, shot, page: P }) {
  const wait = (ms = 300) => P().waitForTimeout(ms);
  const clip = (id) => P().locator(`.timeline [data-clip="${id}"]`);
  const menu = async (id, what) => {
    await clip(id).click({ button: 'right', position: { x: 60, y: 12 } });
    await P().getByRole('menuitem', { name: what }).click();
    await wait();
  };
  /** A lower third: a bar with a name on it. Leaves `main`. */
  const third = () =>
    ev(async () => {
      const p = E.page();
      const bar = B.create('graphic', true);
      const f = B.createFill('color', true);
      const t = B.create('text', true);
      for (const x of B.getChildren(p)) {
        B.destroy(x);
      }
      B.setShape(bar, B.createShape('rect', true));
      B.setFill(bar, f);
      B.setColor(f, 'fill/color/value', { r: 0.9, g: 0.2, b: 0.2, a: 1 });
      B.setSize(bar, 700, 130);
      B.setPosition(bar, 120, 820);
      B.replaceText(t, 'Your name');
      B.setTextFontSize(t, 64);
      B.setPosition(t, 150, 845);
      B.setFill(t, B.createFill('color', true));
      B.setFillSolidColor(t, 1, 1, 1, 1);
      for (const x of [bar, t]) {
        B.appendChild(p, x);
        B.setDuration(x, 3);
      }
      globalThis.main = B.group([bar, t]);
      B.setName(main, 'Lower third');
      const track = E.newTrack();
      B.appendChild(track, main);
      B.setTimeOffset(main, 0);
      B.setDuration(main, 3);
      engine.editor.addUndoStep();
      return main;
    });
  const pixel = (x, y, time) =>
    ev(
      async ([x, y, time]) => {
        const b = await createImageBitmap(
          await B.export(E.page(), { mimeType: 'image/png', targetHeight: 1080, time }),
        );
        const g = new OffscreenCanvas(b.width, b.height).getContext('2d');
        g.drawImage(b, 0, 0);
        return [...g.getImageData(x, y, 1, 1).data]
          .slice(0, 3)
          .map((v) => (v > 128 ? 1 : 0))
          .join('');
      },
      [x, y, time],
    );

  await test('reuse: make a lower third reusable, add it from the shelf, change the original', async () => {
    await open('?empty&ui=default');
    const main = await third();
    await menu(main, 'Make it reusable');
    assert.equal(await clip(main).locator('.reuse.original').count(), 1);
    await P().locator('.dock [data-id="templates"]').click();
    const card = P().locator('.shelf', { hasText: 'Your reusable clips' }).locator('.card').first();
    await card.waitFor();
    await wait(900);
    assert.match(await card.innerText(), /Lower third/);
    assert.match(await card.locator('img').getAttribute('src'), /^data:image/);
    await shot('reuse-shelf');
    await ev(() => B.setPlaybackTime(E.page(), 4));
    await card.locator('button').first().click();
    await wait();
    await ev(() => B.setPlaybackTime(E.page(), 8));
    await card.locator('button').first().click();
    await wait();
    const copies = await ev(() => (globalThis.copies = engine.components.instances(main)));
    assert.equal(copies.length, 2);
    assert.deepEqual(
      await ev(() => copies.map((c) => Math.round(engine.runtime.evaluator.start(c)))),
      [3, 6],
      'at the playhead, which stops at the end',
    );
    assert.equal(await clip(copies[0]).locator('.reuse.copy').count(), 1);
    // Words on one copy, then a new color for the original.
    await ev(() => {
      B.replaceText(B.getChildren(copies[0])[1], 'Ada Lovelace');
      engine.editor.addUndoStep();
      B.setColor(B.getFill(B.getChildren(main)[0]), 'fill/color/value', { r: 0.1, g: 0.2, b: 0.95, a: 1 });
      engine.editor.addUndoStep();
    });
    await wait();
    assert.deepEqual(
      [await pixel(700, 930, 1), await pixel(700, 930, 4), await pixel(700, 930, 7)],
      ['001', '001', '001'],
      'every copy is blue in the export',
    );
    assert.deepEqual(await ev(() => copies.map((c) => B.getString(B.getChildren(c)[1], 'text/text'))), [
      'Ada Lovelace',
      'Your name',
    ]);
    await wait(900);
    await shot('reuse-timeline');
  });
  await test('reuse: a changed copy can spread its look, go back or stop following', async () => {
    await open('?empty&ui=default');
    await third();
    await ev(async () => {
      await editor.commands.run('component.create', { clip: main });
      globalThis.a = await editor.commands.run('component.add', { component: main, start: 4 });
      globalThis.b = await editor.commands.run('component.add', { component: main, start: 8 });
    });
    const [a, b] = await ev(() => [a, b]);
    await clip(a).click({ position: { x: 60, y: 12 } });
    await ev(() => {
      editor.ui.setGlobalStateValue('nle.inspector', true);
      editor.ui.setGlobalStateValue('nle.side', 'design');
    });
    if (!(await P().locator('.panel.right').count())) {
      await P().getByRole('button', { name: 'Inspector' }).click();
    }
    await wait();
    assert.match(await P().locator('.panel.right').innerText(), /Follows “Lower third”/);
    await ev(() => {
      B.setColor(B.getFill(B.getChildren(a)[0]), 'fill/color/value', { r: 0, g: 1, b: 0, a: 1 });
      B.replaceText(B.getChildren(a)[1], 'Ada');
      engine.editor.addUndoStep();
    });
    await wait();
    await shot('reuse-panel');
    await P().getByRole('button', { name: 'Use this look everywhere' }).click();
    await wait();
    assert.deepEqual(
      await ev(() =>
        [main, a, b].map((c) => [
          B.getColor(B.getFill(B.getChildren(c)[0]), 'fill/color/value').g,
          B.getString(B.getChildren(c)[1], 'text/text'),
        ]),
      ),
      [
        [1, 'Your name'],
        [1, 'Ada'],
        [1, 'Your name'],
      ],
    );
    await ev(() => {
      B.setRotation(b, 0.5);
      engine.editor.addUndoStep();
    });
    await wait();
    await menu(b, 'Undo the changes here');
    assert.equal(await ev(() => B.getRotation(b)), 0);
    await menu(b, 'Stop following');
    assert.equal(await ev(() => B.isInstance(b)), false);
    assert.equal(await clip(b).locator('.reuse').count(), 0);
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(await ev(() => B.isInstance(b)), true);
  });
  await test('reuse: deleting the original keeps the copies, and it can come back', async () => {
    await open('?empty&ui=default');
    const main = await third();
    const a = await ev(async () => {
      await editor.commands.run('component.create', { clip: main });
      return editor.commands.run('component.add', { component: main, start: 4 });
    });
    await wait();
    await clip(main).click({ position: { x: 60, y: 12 } });
    await P().keyboard.press('Delete');
    await wait();
    assert.equal(await clip(main).count(), 0);
    assert.equal(await ev((a) => B.getMainComponent(a), a), main);
    assert.equal(await pixel(700, 930, 5), '100');
    assert.equal(await pixel(700, 930, 1), '000', 'it is off the timeline');
    await menu(a, 'Put the original on the timeline');
    assert.equal(await clip(main).count(), 1);
    await wait(200);
    assert.equal(await ev(() => B.findAllSelected()[0]), main);
    // Copy and paste, and splitting, make copies that follow too.
    await P().keyboard.press('Control+c');
    await ev(() => B.setPlaybackTime(E.page(), 12));
    await P().keyboard.press('Control+v');
    await wait();
    assert.equal(await ev(() => engine.components.instances(main).length), 2);
  });
}
