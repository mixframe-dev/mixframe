/** The tools and keys an editor's hands expect, on the real interface. */
import assert from 'node:assert/strict';

export async function tools({ test, open, ev, shot, page: P }) {
  const wait = (ms = 250) => P().waitForTimeout(ms);
  const clip = (n) => P().locator('.timeline .clip').filter({ hasText: n }).first();
  const press = async (k) => {
    await P().keyboard.press(k);
    await wait(80);
  };
  const at = { position: { x: 90, y: 24 } };
  const focus = () => ev(() => editor.root.shadowRoot.querySelector('.editor').focus());
  const sel = () =>
    ev(() =>
      editor.engine.block
        .findAllSelected()
        .map((i) => editor.utils.generateBlockName(i))
        .sort(),
    );
  const tool = () => ev(() => editor.ui.getGlobalStateValue('nle.tool', 'select'));
  const span = (n) =>
    ev((n) => {
      const B = editor.engine.block;
      const v = editor.engine.runtime.evaluator;
      const i = editor.engine.store
        .all()
        .find(
          (b) =>
            b.parent !== null &&
            editor.root.shadowRoot.querySelector(`[data-clip="${b.id}"]`) &&
            editor.utils.generateBlockName(b.id) === n,
        ).id;
      const m = editor.edits.mediaOf(i);
      return [v.start(i), v.duration(i), m === null ? 0 : v.sourceAt(m, 0)].map(
        (x) => Math.round(x * 1000) / 1000,
      );
    }, n);
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.02, `${a} is not ${b}`));

  await test('tools: double-clicking a clip on the timeline opens it in the clip viewer, marked where it is used', async () => {
    await open('?ui=advanced');
    await clip('Tide').dblclick(at);
    await wait(500);
    const s = await ev(() => editor.ui.getGlobalStateValue('nle.source'));
    const [, long, from] = await span('Tide');
    assert.equal(s.name, 'Tide');
    near([s.from, s.to], [from, from + long]);
    assert.equal(await P().locator('.source video').count(), 1);
    await shot('tools-source');
    // Marks there trim the clip itself, and one undo brings it back.
    await ev(() => {
      const v = editor.root.shadowRoot.querySelector('.source video');
      v.currentTime = 2;
    });
    await wait(400);
    await press('o');
    await wait(200);
    near([(await span('Tide'))[1]], [2 - from]);
    await focus();
    await ev(() => editor.engine.editor.undo());
    near([(await span('Tide'))[1]], [long]);
    // The project keeps its own marks for the file.
    assert.equal(await ev(() => editor.edits.interchange.media.record('tide.mp4').out ?? null), null);
    await clip('Morning').dblclick(at);
    await wait();
    assert.equal(await ev(() => editor.ui.getGlobalStateValue('nle.side')), 'design');
  });
  await test('tools: track select forward and backward, all tracks or one, and dragging them right away', async () => {
    await open('?ui=advanced');
    await focus();
    await press('a');
    assert.equal(await tool(), 'forward');
    await clip('Tide').click(at);
    assert.deepEqual(await sel(), ['Ember', 'Every frame, yours', 'Low hum', 'Tide']);
    await press('Shift+a');
    assert.equal(await tool(), 'backward');
    await clip('Tide').click(at);
    const back = await sel();
    for (const n of ['Dawn', 'Tide', 'Morning light', 'Ring']) {
      assert.ok(back.includes(n), `${n} in ${back}`);
    }
    assert.ok(!back.includes('Ember') && !back.includes('Every frame, yours'));
    await clip('Tide').click({ ...at, modifiers: ['Shift'] });
    assert.deepEqual(await sel(), ['Dawn', 'Tide']);
    await press('a');
    const was = await span('Every frame, yours');
    const b = await clip('Every').boundingBox();
    await P().mouse.move(b.x + 60, b.y + 25);
    await P().mouse.down();
    await P().mouse.move(b.x + 140, b.y + 25, { steps: 5 });
    await P().mouse.up();
    await wait();
    assert.ok((await span('Every frame, yours'))[0] > was[0] + 0.2);
    await ev(() => editor.engine.editor.undo());
    await press('v');
    assert.equal(await tool(), 'select');
  });
  await test('tools: all of them sit beside the timeline, named with their keys', async () => {
    const l = await P()
      .locator('.toolstrip button')
      .evaluateAll((b) => b.map((x) => [x.dataset.tool, x.title, !!x.querySelector('svg')]));
    assert.equal(l.length, 12);
    assert.ok(l.every((x) => x[2]));
    assert.deepEqual(Object.fromEntries(l.map(([i, t]) => [i, /\((.*)\)/.exec(t)?.[1]])), {
      select: 'V',
      forward: 'A',
      backward: 'Shift+A',
      ripple: 'B',
      roll: 'N',
      rate: 'R',
      razor: 'C',
      slip: 'Y',
      slide: 'U',
      hand: 'H',
      zoom: 'Z',
      type: 'T',
    });
    for (const id of ['razor', 'hand', 'select']) {
      await P().locator(`.toolstrip [data-tool="${id}"]`).click();
      assert.equal(await tool(), id);
      assert.equal(await P().locator('.toolstrip [aria-pressed="true"]').getAttribute('data-tool'), id);
    }
  });
  await test('tools: hand, zoom and type', async () => {
    await open('?ui=advanced');
    await focus();
    const scale = () =>
      ev(() => editor.root.shadowRoot.querySelector('[data-clip]').getBoundingClientRect().width);
    const left = () => ev(() => editor.root.shadowRoot.querySelector('.tracks').scrollLeft);
    await press('z');
    const w = await scale();
    await clip('Tide').click(at);
    await wait();
    const w2 = await scale();
    assert.ok(w2 > w * 1.5);
    await clip('Tide').click(at);
    await wait();
    await P()
      .locator('.scale')
      .click({ modifiers: ['Alt'], position: { x: 300, y: 8 } });
    await wait();
    assert.ok(Math.abs((await scale()) - w2) < 3);
    assert.deepEqual(await sel(), []);
    await press('h');
    const l0 = await left();
    const b = await P().locator('.tracks').boundingBox();
    await P().mouse.move(b.x + 700, b.y + 60);
    await P().mouse.down();
    await P().mouse.move(b.x + 500, b.y + 60, { steps: 5 });
    await P().mouse.up();
    assert.ok(Math.abs((await left()) - l0 - 200) < 6);
    await press('t');
    const s = await P().locator('.stage').boundingBox();
    await P().mouse.click(s.x + 60, s.y + 40);
    await wait(400);
    await P().keyboard.type('Hello there');
    await P().keyboard.press('Escape');
    await wait();
    assert.equal(
      await ev(() => editor.engine.store.all().filter((b) => b.props['text/text'] === 'Hello there').length),
      1,
    );
    assert.equal(await tool(), 'select');
  });
  await test('keys: nudge, trim, slip, slide, extend, on and off, by hand', async () => {
    await open('?ui=advanced');
    await clip('Every').click(at);
    const f = 1 / 30;
    const a = await span('Every frame, yours');
    await press('Alt+ArrowLeft');
    near(await span('Every frame, yours'), [a[0] - f, a[1], 0]);
    await press('Alt+Shift+ArrowRight');
    near(await span('Every frame, yours'), [a[0] + 4 * f, a[1], 0]);
    await ev(() => editor.engine.block.setPlaybackTime(editor.edits.page(), 8.4));
    await press('e');
    near([(await span('Every frame, yours'))[0]], [8.4]);
    await press('Control+ArrowRight');
    near([(await span('Every frame, yours'))[0]], [8.4 + f]);
    await press('Shift+e');
    const seen = () => ev(() => editor.engine.block.isVisible(editor.engine.block.findAllSelected()[0]));
    assert.equal(await seen(), false);
    await press('Shift+e');
    assert.equal(await seen(), true);
    await clip('Ember').click(at);
    const e = await span('Ember');
    await press('Control+Alt+Shift+ArrowLeft');
    near(await span('Ember'), [e[0], e[1], e[2] + 5 * f]);
    await press('d');
    assert.ok((await sel()).length > 0);
    await press('/');
    assert.ok(await ev(() => editor.edits.cuts.range !== null));
    await press('Control+Shift+x');
    assert.equal(await ev(() => editor.edits.cuts.range), null);
  });
  await test('keys: speed and duration, and audio gain', async () => {
    await open('?ui=advanced');
    await clip('Ember').click(at);
    const [, long] = await span('Ember');
    await press('Control+r');
    await P().locator('.quick [data-id="speed"]').waitFor();
    await P().keyboard.type('200');
    await wait();
    assert.match(
      await P().locator('.quick [data-id="duration"]').inputValue(),
      new RegExp(`00:0${Math.floor(long / 2)}`),
    );
    await shot('tools-speed');
    await P().keyboard.press('Enter');
    await wait(300);
    near([(await span('Ember'))[1]], [long / 2]);
    assert.equal(await P().locator('.quick').count(), 0);
    const gain = () =>
      ev(() =>
        editor.engine.block.getFloat(
          editor.edits.mediaOf(editor.engine.block.findAllSelected()[0]),
          'sound/gain',
        ),
      );
    await ev(() =>
      editor.engine.store.select([
        editor.engine.store.all().find((b) => b.name === 'Low hum' && b.parent !== null).id,
      ]),
    );
    await focus();
    await press('g');
    await P().locator('.quick [data-id="gain"]').fill('-6');
    await P().keyboard.press('Enter');
    await wait();
    assert.equal(await gain(), -6);
    await press(']');
    assert.equal(await gain(), -5);
    await press('[');
    await press('[');
    assert.equal(await gain(), -7);
    await press('g');
    await P().keyboard.press('Escape');
    await wait();
    assert.equal(await P().locator('.quick').count(), 0);
    assert.equal(await gain(), -7);
  });
  await test('keys: Final Cut Pro 7 takes T once to five times, as it always did', async () => {
    await open('?ui=advanced');
    await ev(() => editor.shortcuts.setPreset('fcp7'));
    await focus();
    const one = () => ev(() => editor.ui.getGlobalStateValue('nle.tool.one', false));
    const got = [];
    for (const n of [1, 2, 3, 4, 5]) {
      await wait(900);
      for (let i = 0; i < n; i++) {
        await P().keyboard.press('t');
      }
      await wait(150);
      got.push([await tool(), await one()]);
    }
    assert.deepEqual(got, [
      ['forward', true],
      ['backward', true],
      ['track', true],
      ['forward', false],
      ['backward', false],
    ]);
    await wait(900);
    for (let i = 0; i < 3; i++) {
      await P().keyboard.press('t');
    }
    await wait(150);
    await clip('Tide').click(at);
    assert.deepEqual(await sel(), ['Dawn', 'Ember', 'Tide']);
    await ev(() => editor.shortcuts.setPreset('premiere'));
  });
}
