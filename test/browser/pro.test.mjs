/** Source and record, the mixer, levels, tooltips, the inspector, the feature list and the keys. Run through editor.test.mjs. */
import assert from 'node:assert/strict';

export async function pro({ test, open, ev, clip, near, drag, shot, page }) {
  const P = () => page();
  const wait = (ms = 150) => P().waitForTimeout(ms);
  const card = (n) => P().locator('.panel.left .card', { hasText: n }).locator('button').first();
  const at = (t) => ev((t) => B.setPlaybackTime(S.getCurrentPage(), t), t);
  const count = () => ev(() => B.findByType('graphic').length);

  await test('pro: the inspector stays away until it is asked for', async () => {
    await open('?ui=default');
    await clip('Dawn').click();
    await wait();
    assert.equal(await P().locator('.panel.right').count(), 0);
    await shot('arranging');
    await clip('Morning').dblclick({ position: { x: 60, y: 20 } });
    await P().locator('.panel.right h2', { hasText: 'Morning light' }).waitFor();
    await P().locator('[data-id="close-side"]').click();
    assert.equal(await P().locator('.panel.right').count(), 0);
    await clip('Dawn').click();
    await wait();
    await P().locator('.canvas-menu [data-id="nle.edit.canvasMenu"]').click();
    assert.equal(await P().locator('.panel.right').count(), 1);
    await P().locator('.nav [data-id="inspector"]').click();
    assert.equal(await P().locator('.panel.right').count(), 0);
    await P().keyboard.press('Shift+7');
    assert.equal(await P().locator('.panel.right').count(), 1);
  });
  await test('pro: features are picked one by one, in Advanced only, and remembered', async () => {
    await open('?ui=default');
    await P().locator('.nav [data-id="preset"]').click();
    assert.equal(await P().locator('.menu [data-id="features"]').count(), 0);
    await P().keyboard.press('Escape');
    await open('?ui=advanced');
    await P().locator('.nav [data-id="preset"]').click();
    await P().locator('.menu [data-id="features"]').click();
    await shot('features');
    const box = (id) => P().locator(`[data-feature="${id}"] input`);
    await box('text').click();
    await box('scopes').click();
    await wait();
    assert.equal(await P().locator('.dock [data-id="text"]').count(), 0);
    assert.equal(await P().locator('.controls [data-id="nle.timeline.scopes"]').count(), 0);
    await P().reload();
    await P().waitForFunction('window.editor?.engine');
    await wait(500);
    assert.equal(await P().locator('.dock [data-id="text"]').count(), 0, 'after a reload');
    await ev(() => editor.ui.setPreset('default'));
    await wait();
    assert.equal(await P().locator('.dock [data-id="text"]').count(), 1, 'simpler presets are not touched');
    await ev(() => {
      editor.ui.setFeature('masks', false);
      editor.ui.setPreset('advanced');
      editor.ui.openPanel('nle.panel.features', { position: 'left' });
    });
    await wait();
    assert.equal(await box('masks').count(), 0, 'what the host turned off is not offered');
    await P().locator('.features [data-id="reset"]').click();
    assert.equal(await P().locator('.dock [data-id="text"]').count(), 1);
  });
  await test('pro: one click adds footage, two open it as the source', async () => {
    await open('?ui=default&media=library');
    const n = await count();
    assert.equal(await P().locator('.pane.from').count(), 0, 'one picture until something is loaded');
    await card('Tide').dblclick();
    await P().locator('.source video').waitFor();
    await wait(500);
    assert.equal(await count(), n, 'nothing was added');
    await wait(300);
    await shot('source');
    const [from, into, pic] = [
      await P().locator('.pane.from').boundingBox(),
      await P().locator('.pane.into').boundingBox(),
      await P().locator('.stage').boundingBox(),
    ];
    assert.ok(
      from.x + from.width <= into.x && Math.abs(from.width - into.width) < 2 && pic.width > 250,
      'both side by side',
    );
    assert.ok(await P().locator('.source video').isVisible());
    await P()
      .locator('.stage')
      .click({ position: { x: 5, y: 5 } });
    assert.ok(await P().locator('.pane.into.active').count());
    await P().keyboard.press('Shift+2');
    assert.ok(await P().locator('.pane.from.active').count());
    await P().locator('[data-id="close-source"]').click();
    assert.equal(await P().locator('.pane.from').count(), 0);
    await card('Tide').click();
    await wait(900);
    assert.equal(await count(), n + 1);
  });
  await test('pro: three points: marks on both sides, then overwrite and undo', async () => {
    await open('?ui=default&media=library');
    await card('Tide').dblclick();
    await P().locator('.source video').waitFor();
    await wait(500);
    const seek = await P().locator('.seek').boundingBox();
    await P().mouse.click(seek.x + seek.width * 0.25, seek.y + 10);
    await wait(250);
    await P().locator('.source').press('i');
    await P().keyboard.press('Shift+2');
    await wait();
    await at(4);
    await P().keyboard.press('i');
    await at(5.5);
    await P().keyboard.press('o');
    await wait();
    assert.ok(await P().locator('.ruler .range').isVisible());
    const before = await ev(() =>
      JSON.stringify(
        B.getChildren(B.getParent(byName('Dawn'))).map((c) => [
          editor.engine.runtime.evaluator.start(c),
          B.getDuration(c),
        ]),
      ),
    );
    await P().keyboard.press('.');
    await wait(700);
    const made = await ev(() => {
      const [id] = B.findAllSelected();
      const f = B.getFill(id);
      const e = editor.engine.runtime.evaluator;
      return [e.start(id), e.duration(id), B.getTrimOffset(f), B.getName(id)];
    });
    near(made[0], 4, 0.02);
    near(made[1], 1.5, 0.02);
    near(made[2], 2, 0.1);
    assert.equal(made[3], 'Tide');
    assert.equal(await P().locator('.ruler .range').count(), 0);
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(
      await ev(() =>
        JSON.stringify(
          B.getChildren(B.getParent(byName('Dawn'))).map((c) => [
            editor.engine.runtime.evaluator.start(c),
            B.getDuration(c),
          ]),
        ),
      ),
      before,
      'one undo step',
    );
  });
  await test('pro: buttons explain themselves', async () => {
    await open('?ui=advanced');
    const snap = P().locator('.controls [data-id="ly.img.video.timeline.snap"]');
    await snap.hover();
    await P().locator('.tip').waitFor();
    const text = await P().locator('.tip').innerText();
    assert.match(text, /Snapping is on/);
    assert.match(text, /stick to cuts/);
    assert.match(text, /S/);
    await shot('tooltip');
    const bare = await P().evaluate(() =>
      [...editor.root.shadowRoot.querySelectorAll('.controls button, .nav button, .canvas-menu button')]
        .filter((b) => !b.innerText.trim() && !b.title && !b.getAttribute('aria-label'))
        .map((b) => b.dataset.id),
    );
    assert.deepEqual(bare, []);
    await P().mouse.move(700, 300);
    await wait();
    assert.equal(await P().locator('.tip').count(), 0);
    assert.match(await snap.getAttribute('title'), /Snapping/, 'the title is back');
  });
  /** Two tracks of steady tone that are too loud together from 2 to 3 seconds. */
  const loud = () =>
    ev(async () => {
      const wav = (parts, s) => {
        const r = 48000;
        const n = r * s;
        const d = new DataView(new ArrayBuffer(44 + n * 2));
        const w = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
        w(0, 'RIFF');
        d.setUint32(4, 36 + n * 2, true);
        w(8, 'WAVEfmt ');
        d.setUint32(16, 16, true);
        d.setUint16(20, 1, true);
        d.setUint16(22, 1, true);
        d.setUint32(24, r, true);
        d.setUint32(28, r * 2, true);
        d.setUint16(32, 2, true);
        d.setUint16(34, 16, true);
        w(36, 'data');
        d.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) {
          const t = i / r;
          const a = parts.find(([x, y]) => t >= x && t < y)?.[2] ?? 0;
          d.setInt16(44 + i * 2, Math.sin(t * 2 * Math.PI * 440) * a * 32767, true);
        }
        return URL.createObjectURL(new Blob([d.buffer], { type: 'audio/wav' }));
      };
      for (const [name, parts] of [
        ['One', [[0, 6, 0.6]]],
        ['Two', [[2, 3, 0.8]]],
      ]) {
        const t = await editor.commands.run('track.add', { name, kind: 'audio' });
        const c = await editor.commands.run('clip.media', {
          uri: wav(parts, 6),
          kind: 'audio',
          start: 0,
          track: t,
        });
        B.setName(c, `${name} clip`);
      }
    });
  await test('pro: places that are too loud show on the timeline, and Fix turns them down', async () => {
    await open('?ui=default&empty');
    await loud();
    await P().locator('.ruler .loud').first().waitFor({ timeout: 15000 });
    const peaks = await ev(() => editor.ui.getGlobalStateValue('nle.peaks', []));
    assert.equal(peaks.length, 1, JSON.stringify(peaks));
    near(peaks[0].start, 2, 0.05);
    near(peaks[0].end, 3, 0.05);
    near(peaks[0].over, 20 * Math.log10(1.4), 0.2);
    assert.equal(peaks[0].id, await ev(() => S.getCurrentPage()));
    await P().locator('.monitor').click();
    await P().locator('.desk').waitFor();
    await shot('mixer-desk');
    assert.deepEqual(await P().locator('.channel header b').allInnerTexts(), ['A1', 'A2', 'Master']);
    await P().locator('.channel.master .jump').click();
    near(await ev(() => B.getPlaybackTime(S.getCurrentPage())), 2, 0.05);
    await P().locator('.channel.master .tame').click();
    await P().waitForFunction(() => editor.ui.getGlobalStateValue('nle.peaks', []).length === 0, null, {
      timeout: 15000,
    });
    assert.equal(await P().locator('.loud').count(), 0);
  });
  await test('pro: a track over full scale is marked on its own row', async () => {
    await open('?ui=default&empty');
    await loud();
    await ev(() => {
      const t = byName('One');
      B.setFloat(t, 'sound/gain', 6);
      editor.engine.editor.addUndoStep();
    });
    await P().locator('.row .loud').first().waitFor({ timeout: 15000 });
    const ids = await ev(() => [...new Set(editor.ui.getGlobalStateValue('nle.peaks', []).map((p) => p.id))]);
    assert.ok(ids.includes(await ev(() => byName('One'))));
    assert.ok(!ids.includes(await ev(() => byName('Two'))));
    await shot('peaks');
  });
  await test('pro: faders, solo and live meters', async () => {
    await open('?ui=default&empty');
    await loud();
    await P()
      .locator('.stage')
      .click({ position: { x: 5, y: 5 } });
    await P().keyboard.press('Shift+6');
    await P().locator('.desk').waitFor();
    await wait(300);
    const strip = P().locator('.channel', { hasText: 'One' });
    const knob = strip.locator('.slot b');
    await drag(knob, 0, 40);
    await wait();
    const v = await ev(() => {
      const t = byName('One');
      return 20 * Math.log10(B.getFloat(t, 'playback/volume'));
    });
    assert.ok(v < -5 && v > -60, `fader went to ${v}`);
    await strip.locator('.slot').dblclick({ position: { x: 11, y: 5 } });
    near(await ev(() => B.getFloat(byName('One'), 'playback/volume')), 1, 0.001);
    await strip.locator('.slot').focus();
    await P().keyboard.press('ArrowUp');
    near(await ev(() => B.getFloat(byName('One'), 'sound/gain')), 1, 0.001);
    await strip.locator('.slot').dblclick({ position: { x: 11, y: 5 } });
    await at(0);
    await ev(() => editor.actions.run('video.playPause'));
    await wait(1100);
    const [l, r] = await strip
      .locator('.vu')
      .evaluate((e) => [Number(e.style.getPropertyValue('--l0')), Number(e.style.getPropertyValue('--l1'))]);
    assert.ok(l > 0.5 && r > 0.5, `meters read ${l} ${r}`);
    await shot('meters');
    await P().waitForTimeout(1500);
    assert.ok(await P().locator('.channel.master .light.on').count(), 'the light came on');
    await strip.locator('.solo').click();
    await wait(400);
    assert.ok(
      await P()
        .locator('.channel', { hasText: 'Two' })
        .locator('.vu')
        .evaluate((e) => Number(e.style.getPropertyValue('--l0')) < 0.7),
    );
    await ev(() => editor.actions.run('video.playPause'));
    await strip.locator('.more').click();
    await P().locator('.panel.left .strip').waitFor();
    assert.equal(await P().locator('.panel.left .strip').count(), 1);
  });
  await test('pro: key sets switch, and any key can be changed', async () => {
    await open('?ui=default');
    const n = () => P().locator('.clip').count();
    await clip('Ring').click();
    await at(1);
    const was = await n();
    await P().keyboard.press('Control+k');
    await wait();
    assert.equal(await n(), was + 1);
    await P().keyboard.press('Control+z');
    await P().keyboard.press('Control+Alt+k');
    await P().locator('.keyboard').waitFor();
    await P().locator('[data-id="view-list"]').click();
    await shot('keys');
    await P().locator('.keyboard [data-id="preset"]').selectOption('fcpx');
    await P().locator('.keyboard footer .accent').click();
    await clip('Ring').click();
    await P().keyboard.press('Control+b');
    await wait();
    assert.equal(await n(), was + 1, 'Final Cut splits with B');
    await P().keyboard.press('Control+z');
    await P().keyboard.press('Control+Alt+k');
    const line = P().locator('[data-key="selection.split"]');
    await line.locator('.plus').click();
    await P().keyboard.press('n');
    await wait();
    assert.match(await P().locator('.keyboard footer .note').innerText(), /Snapping/);
    assert.equal(await P().locator('[data-key="snap.toggle"] .chord').count(), 0);
    await shot('keys-changed');
    await P().locator('.keyboard footer .accent').click();
    await clip('Ring').click();
    await P().keyboard.press('n');
    await wait();
    assert.equal(await n(), was + 1, 'the new key works');
    await P().reload();
    await P().waitForFunction('window.editor?.engine');
    await wait(400);
    assert.deepEqual(
      await ev(() => [editor.shortcuts.getPreset(), editor.shortcuts.label('selection.split')]),
      ['fcpx', 'Ctrl+B'],
    );
    assert.ok(
      await ev(() =>
        editor.shortcuts
          .bindings()
          .find((b) => b.id === 'selection.split')
          .keys.includes('n'),
      ),
    );
    await clip('Ring').click();
    await P().keyboard.press('Control+Alt+k');
    await P().locator('.keyboard').waitFor();
    await P().locator('.keyboard [data-id="find"]').click();
    await P().keyboard.press('w');
    await wait();
    assert.deepEqual(
      await P()
        .locator('.keyboard .line')
        .evaluateAll((l) => l.map((x) => x.dataset.key)),
      ['source.insert'],
    );
    await P().locator('.keyboard [data-id="reset"]').click();
    assert.ok(
      !(await ev(() =>
        editor.shortcuts
          .bindings()
          .find((b) => b.id === 'selection.split')
          .keys.includes('n'),
      )),
    );
  });
  await test('pro: sequences: revisions in tabs, one at a time, and only in Advanced', async () => {
    await open('?ui=default');
    assert.equal(await P().locator('.sequences').count(), 0);
    await open('?ui=advanced');
    const tabs = () => P().locator('.seq [role=tab]').allInnerTexts();
    const menu = async (id) => {
      await P().locator('.seq.on .more').click();
      await P().locator(`.sequence-menu [data-id="${id}"]`).click();
      await wait(250);
    };
    const clips = () => P().locator('.clip').count();
    assert.deepEqual(await tabs(), ['Sequence 1']);
    const n = await clips();
    await P().locator('.seq.on [role=tab]').dblclick();
    await P().locator('.seq input').fill('Trailer');
    await P().keyboard.press('Enter');
    await wait();
    assert.deepEqual(await tabs(), ['Trailer']);
    await menu('duplicate');
    assert.deepEqual(await tabs(), ['Trailer', 'Trailer v2']);
    assert.equal(await clips(), n);
    await clip('Ring').click();
    await P().keyboard.press('Delete');
    await wait();
    assert.equal(await clips(), n - 1);
    await at(5);
    await wait(300);
    await shot('sequences');
    await P()
      .locator('.seq [role=tab]', { hasText: /^Trailer$/ })
      .click();
    await wait(300);
    assert.equal(await clips(), n, 'the first version is untouched');
    near(await ev(() => B.getPlaybackTime(S.getCurrentPage())), 1.6, 0.2);
    await P()
      .locator('.stage')
      .click({ position: { x: 4, y: 4 } });
    await P().keyboard.press('Control+z');
    await wait(300);
    assert.match(await P().locator('.seq.on').innerText(), /v2/, 'undo shows the sequence it changes');
    assert.equal(await clips(), n);
    await P().locator('.sequences .new').click();
    await P().locator('.frame-window [data-id="apply"]').click();
    await wait(500);
    assert.equal(await clips(), 0);
    assert.equal((await tabs()).length, 3);
    await P().locator('.sequences .every').click();
    await shot('sequence-list');
    await P().locator('.sequence-menu [data-id="insert"]').first().click();
    await wait(500);
    assert.equal(await P().locator('.clip.nest').count(), 1);
    await shot('sequence-nested');
    await menu('close');
    assert.equal((await tabs()).length, 2);
    assert.equal(await ev(() => editor.edits.sequences.list().length), 3, 'closing keeps it');
    await menu('delete');
    await P().locator('.dialog .danger').click();
    await wait(300);
    assert.equal(await ev(() => editor.edits.sequences.list().length), 2);
    await ev(() => editor.ui.setPreset('default'));
    await wait(300);
    assert.equal(await P().locator('.sequences').count(), 0);
    assert.equal(
      await ev(() => S.getCurrentPage()),
      await ev(() => S.getPages()[0]),
      'simple modes show the main one',
    );
  });
  await test('pro: exports the sequence that is open', async () => {
    await open('?ui=advanced&empty');
    const size = await ev(async () => {
      await editor.commands.run('clip.shape', { shape: 'rect', start: 0, duration: 2 });
      await editor.commands.run('sequence.create', { name: 'Short', width: 320, height: 240 });
      await editor.commands.run('clip.shape', { shape: 'rect', start: 0, duration: 0.5 });
      const b = await editor.engine.block.exportVideo(S.getCurrentPage(), {});
      const v = document.createElement('video');
      v.src = URL.createObjectURL(b);
      await new Promise((ok, no) => {
        v.onloadedmetadata = ok;
        v.onerror = no;
      });
      return [v.videoWidth, v.videoHeight, v.duration];
    });
    assert.deepEqual(size.slice(0, 2), [320, 240]);
    near(size[2], 0.5, 0.06);
  });
  await test('pro: every menu opens where its button is, in any window', async () => {
    for (const [width, height] of [
      [1920, 1200],
      [1440, 900],
      [1100, 700],
      [900, 600],
      [760, 560],
    ]) {
      for (const ui of ['default', 'advanced']) {
        await open(`?ui=${ui}`);
        await P().setViewportSize({ width, height });
        await wait(300);
        const all = P().locator(
          '.nav button[aria-haspopup], .controls button[aria-haspopup], .canvas-bar button[aria-haspopup]',
        );
        for (let i = 0; i < (await all.count()); i++) {
          const id = await all.nth(i).getAttribute('data-id');
          const b = await all.nth(i).boundingBox();
          assert.ok(b.x >= 0 && b.x + b.width <= width, `${id} is off the edge at ${width}`);
          await P().mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await wait(60);
          await P().evaluate(() =>
            Promise.all(
              (editor.root.shadowRoot.querySelector('.menu')?.getAnimations() ?? []).map((x) => x.finished),
            ),
          );
          const seen = await P().evaluate(() => {
            const m = editor.root.shadowRoot.querySelector('.menu');
            if (!m) {
              return null;
            }
            const r = m.getBoundingClientRect();
            const hit = editor.root.shadowRoot.elementFromPoint(r.left + r.width / 2, r.top + 14);
            return { l: r.left, t: r.top, r: r.right, b: r.bottom, top: m.contains(hit) };
          });
          assert.ok(
            seen && seen.top && seen.l >= 0 && seen.t >= 0 && seen.r <= width && seen.b <= height,
            `${ui} ${width}: ${id} ${JSON.stringify(seen)}`,
          );
          assert.ok(
            Math.min(Math.abs(seen.t - b.y - b.height), Math.abs(b.y - seen.b)) < 12,
            `${ui} ${width}: ${id} is away from its button ${JSON.stringify([seen, b])}`,
          );
          await P().keyboard.press('Escape');
          await P().mouse.click(width / 2, 4);
          await wait(30);
        }
      }
    }
  });
  await test('pro: a file dragged in and out again never leaves the drop zone behind', async () => {
    await open('?ui=advanced');
    const { width } = P().viewportSize();
    const box = await P().locator('.bins').boundingBox();
    const to = await P().context().newCDPSession(P());
    const data = { items: [], files: ['/tmp/one.mp4'], dragOperationsMask: 1 };
    const send = (type, x, y) => to.send('Input.dispatchDragEvent', { type, x, y, data });
    const shown = () => P().locator('.dropzone').count();
    const aimed = () => P().locator('.bins.aimed, .bins .aimed').count();
    for (const end of ['escape', 'nothing']) {
      await send('dragEnter', width / 2, 300);
      for (let n = 0; n < 20; n++) {
        await send('dragOver', width / 2, 300);
        await wait(50);
      }
      assert.equal(await shown(), 1, 'shows while the file is held there');
      if (end === 'escape') {
        await send('dragCancel', width / 2, 300);
      }
      await wait(900);
      assert.equal(await shown(), 0, `gone after ${end}`);
    }
    await send('dragEnter', box.x + 40, box.y + 60);
    await send('dragOver', box.x + 40, box.y + 60);
    await wait(60);
    assert.equal(await aimed(), 1);
    await send('dragCancel', box.x + 40, box.y + 60);
    await wait(900);
    assert.equal(await aimed(), 0);
    await clip('Ring').click();
    assert.ok(await P().locator('.clip.shape.selected').count(), 'the editor still answers');
  });
  await test('pro: dragging from the library ends cleanly, on a clip or on nothing', async () => {
    await open('?ui=advanced&media=library');
    await P().locator('.dock [data-id="transitions"]').click();
    await ev(() => editor.edits.transition(byName('Dawn'), null));
    await wait(200);
    const d = await clip('Dawn').boundingBox();
    await card('Wipe').dragTo(clip('Dawn'), { targetPosition: { x: d.width - 12, y: 14 }, force: true });
    await wait(300);
    assert.equal(await P().locator('.dropzone').count(), 0);
    assert.match(await ev(() => B.getType(B.getTransition(byName('Dawn')))), /wipe/);
    await card('Push').dragTo(P().locator('.row.rest .lane'));
    await wait(200);
    assert.equal(await P().locator('.dropzone').count(), 0);
    assert.match(await P().locator('.toast').innerText(), /Drop it on a clip/);
    await clip('Ring').click();
    assert.ok(await P().locator('.clip.shape.selected').count(), 'the editor still answers');
    await P().locator('.dock [data-id="media"]').click();
    await card('Tide').dragTo(P().locator('.row.rest .lane'), { targetPosition: { x: 300, y: 10 } });
    await wait(700);
    assert.equal(await P().locator('.dropzone').count(), 0);
  });
  await test('pro: transitions sit on clips: drop, drag, select, delete, right-click', async () => {
    await open('?ui=advanced');
    await P().locator('.dock [data-id="transitions"]').click();
    await wait(200);
    const edges = (n) => ev((n) => editor.edits.edges(byName(n)), n);
    const box = await clip('Ring').boundingBox();
    await card('Dissolve').dragTo(clip('Ring'), { targetPosition: { x: box.width - 12, y: 14 } });
    await wait(300);
    near((await edges('Ring')).tail, 1, 0.01);
    assert.equal((await edges('Ring')).head, 0);
    assert.equal(await P().locator('.aim').count(), 0);
    await shot('transition-tail');
    const tail = P().locator('.blend.tail').first();
    const pull = await tail.locator('.pull.left').boundingBox();
    await P().mouse.move(pull.x + 4, pull.y + 10);
    await P().mouse.down();
    await P().mouse.move(pull.x - 60, pull.y + 10, { steps: 6 });
    await P().mouse.up();
    assert.ok((await edges('Ring')).tail > 1.3, 'longer');
    await tail.click();
    assert.equal(await P().locator('.blend.on').count(), 1);
    await P().keyboard.press('Delete');
    await wait();
    assert.equal((await edges('Ring')).tail, 0);
    assert.equal(await clip('Ring').count(), 1, 'only the transition went');
    await P().keyboard.press('Control+z');
    assert.ok((await edges('Ring')).tail > 1);
    await P().locator('.blend.tail').first().click({ button: 'right' });
    await shot('transition-menu');
    await P().locator('.menu.context button', { hasText: 'Dip to black' }).click();
    await wait();
    assert.match(await ev(() => B.getType(B.getEdgeTransition(byName('Ring'), 'tail'))), /black/);
    await P().locator('.blend.tail').first().click({ button: 'right' });
    await P().locator('.menu.context button', { hasText: 'Remove' }).click();
    await wait();
    assert.equal((await edges('Ring')).tail, 0);
    const join = P().locator('.blend.both').first();
    const was = await ev(() => B.getDuration(B.getTransition(byName('Dawn'))));
    const g = await join.locator('.pull.right').boundingBox();
    await P().mouse.move(g.x + 4, g.y + 10);
    await P().mouse.down();
    await P().mouse.move(g.x + 40, g.y + 10, { steps: 5 });
    await P().mouse.up();
    assert.ok((await ev(() => B.getDuration(B.getTransition(byName('Dawn'))))) > was + 0.1);
    await join.dblclick();
    await P().locator('.panel.right h2', { hasText: 'Transition' }).waitFor();
    await P().locator('.panel.right [data-id="remove"]').click();
    await wait();
    assert.equal(await ev(() => B.getTransition(byName('Dawn'))), null);
    const px = await ev(() => editor.ui.getGlobalStateValue('nle.timeline.scale', 0));
    await shot('transition-both');
    assert.equal(px, 0, 'the zoom did not change');
    const dawn = await clip('Dawn').boundingBox();
    await card('Wipe').dragTo(clip('Dawn'), { targetPosition: { x: dawn.width - 8, y: 14 }, force: true });
    await wait(300);
    assert.match(
      await ev(() => B.getType(B.getTransition(byName('Dawn')))),
      /wipe/,
      'shared where clips touch',
    );
    const hum = P().locator('.clip.audio').first();
    await card('Dissolve').dragTo(hum, { targetPosition: { x: 10, y: 14 } });
    await wait(200);
    assert.equal(
      await P().locator('.blend.sound.head').count(),
      1,
      JSON.stringify(
        await ev(() => [
          editor.edits.edges(B.findByType('audio')[0]),
          editor.root.shadowRoot.querySelector('.toasts').innerText,
        ]),
      ),
    );
  });
  await test('pro: a clip alone fades in from what is under it, in every kind of transition', async () => {
    await open('?ui=default&empty');
    const seen = await ev(async () => {
      const { E = editor.edits } = {};
      const page = S.getCurrentPage();
      const W = B.getWidth(page);
      const H = B.getHeight(page);
      const box = (r, g, b) => {
        const id = B.create('graphic', true);
        const t = B.create('track', true);
        B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
        B.appendChild(page, t);
        B.setShape(id, B.createShape('rect', true));
        B.setFill(id, B.createFill('color', true));
        B.setFillSolidColor(id, r, g, b, 1);
        B.setSize(id, W, H);
        B.setDuration(id, 4);
        B.appendChild(t, id);
        return id;
      };
      box(0, 0, 1);
      const top = box(1, 0, 0);
      const out = {};
      const look = async (t) => {
        B.setPlaybackTime(page, t);
        const i = await createImageBitmap(
          await B.export(page, { mimeType: 'image/png', targetWidth: 64, targetHeight: 36 }),
        );
        const c = new OffscreenCanvas(64, 36).getContext('2d');
        c.drawImage(i, 0, 0);
        const d = c.getImageData(0, 0, 64, 36).data;
        let r = 0;
        let b = 0;
        for (let k = 0; k < d.length; k += 4) {
          r += d[k];
          b += d[k + 2];
        }
        return [Math.round(r / (64 * 36)), Math.round(b / (64 * 36))];
      };
      for (const type of [
        'cross-fade',
        'fade-to-black',
        'push',
        'slide',
        'wipe',
        'cross-zoom',
        'iris',
        'dissolve-noise',
        'blinds',
      ]) {
        E.edge(top, 'head', type, 1);
        E.edge(top, 'tail', type, 1);
        out[type] = [await look(0.02), await look(0.5), await look(2), await look(3.5), await look(3.97)];
      }
      return out;
    });
    for (const [type, [a, half, full, half2, z]] of Object.entries(seen)) {
      const s = `${type} ${JSON.stringify([a, half, full, half2, z])}`;
      assert.ok(a[1] > 200 && a[0] < 50, `start ${s}`);
      assert.ok(full[0] > 250 && full[1] < 5, `middle ${s}`);
      assert.ok(z[1] > 200 && z[0] < 50, `end ${s}`);
      assert.ok(half[0] > 20 && half[0] < 235 && half2[0] > 20 && half2[0] < 235, `halfway ${s}`);
    }
  });
  await test('pro: audio tracks have M and S, in Advanced only', async () => {
    await open('?ui=advanced');
    const P = page();
    const row = P.locator('.row.audio').first();
    const state = () =>
      ev(() => {
        const t = editor.edits.cuts.tracks().filter((x) => B.trackKind(x) === 'audio')[0];
        return [B.isMuted(t), B.getBool(t, 'playback/solo')];
      });
    await ev(() => editor.commands.run('track.add', { kind: 'audio' }));
    await row.getByRole('button', { name: 'Solo track' }).click();
    assert.deepEqual(await state(), [false, true]);
    await P.waitForTimeout(300);
    await shot('track-ms');
    assert.equal(
      await P.locator('.row.audio.silent').count(),
      (await P.locator('.row.audio').count()) - 1,
      'the others look silent',
    );
    await ev(() => editor.engine.editor.undo());
    assert.deepEqual(await state(), [false, false]);
    await row.getByRole('button', { name: 'Mute track' }).click();
    assert.deepEqual(await state(), [true, false]);
    await row.getByRole('button', { name: 'Unmute track' }).click();
    assert.deepEqual(await state(), [false, false]);
    await open('?ui=default');
    assert.equal(await page().getByRole('button', { name: 'Solo track' }).count(), 0);
  });
  await test('pro: Ctrl-click on the eye, M or the speaker leaves one track, and again brings the others back', async () => {
    for (const mode of ['advanced', 'default']) {
      await open(`?ui=${mode}`);
      const P = page();
      const rows = P.locator('.row.picture');
      const n = await rows.count();
      const see = () =>
        ev(() =>
          editor.edits.cuts
            .tracks()
            .filter((t) => B.trackKind(t) !== 'audio')
            .map((t) => B.isVisible(t)),
        );
      const eye = async (i, o) => {
        await rows.nth(i).hover();
        await rows.nth(i).locator('button.eye').click(o);
      };
      const ctrl = { modifiers: ['ControlOrMeta'] };
      await eye(1, ctrl);
      await P.waitForTimeout(250);
      if (mode === 'advanced') {
        await shot('solo-eye');
      }
      assert.deepEqual((await see()).filter(Boolean).length, 1);
      assert.equal(await rows.nth(1).locator('button.eye.alone').count(), 1);
      await eye(1, ctrl);
      assert.equal((await see()).filter(Boolean).length, n);
      await eye(0);
      assert.equal((await see()).filter(Boolean).length, n - 1, 'a plain click hides');
      await eye(0);
      await ev(() => editor.commands.run('track.add', { kind: 'audio' }));
      const row = P.locator('.row.audio').first();
      const solo = () =>
        ev(
          () =>
            editor.edits.cuts
              .tracks()
              .filter((t) => B.trackKind(t) === 'audio')
              .map((t) => B.getBool(t, 'playback/solo'))
              .filter(Boolean).length,
        );
      await row.hover();
      const m = row.getByRole('button', { name: 'Mute track' });
      await m.click(ctrl);
      assert.equal(await solo(), 1);
      assert.equal(await P.locator('.row.audio.silent').count(), 1);
      await m.click(ctrl);
      assert.equal(await solo(), 0);
      await m.click();
      assert.equal(await row.getByRole('button', { name: 'Unmute track' }).count(), 1);
    }
  });
  await test('pro: the mixer has a channel for every audio track, in order', async () => {
    await open('?ui=default');
    await P().locator('.monitor').click();
    await wait(400);
    const tags = () => P().locator('.channel header b').allInnerTexts();
    assert.deepEqual(await tags(), ['A1', 'Master'], 'silent footage has no channel');
    await P().locator('.desk > .plus').click();
    await wait();
    assert.deepEqual(await tags(), ['A1', 'A2', 'Master']);
    assert.deepEqual(await P().locator('.row.audio .tag').allTextContents(), ['A1', 'A2']);
    await shot('mixer-tracks');
    const left = await P()
      .locator('.channel')
      .evaluateAll((l) => l.map((x) => Math.round(x.getBoundingClientRect().left)));
    assert.ok(left[0] < left[1] && left[1] < left[2]);
  });
  /** Pick something up and take it somewhere, looking on the way. */
  const lift = async (from, to, look) => {
    const a = await from.boundingBox();
    await P().mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await P().mouse.down();
    await P().mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 3 });
    await P().mouse.move(to.x, to.y, { steps: 6 });
    await wait(80);
    if (look) {
      await look();
    }
    await P().mouse.up();
    await wait(500);
  };
  const load = async (name) => {
    await card(name).dblclick();
    await P().locator('.source .deck').waitFor();
    await wait(600);
  };
  const spot = async (time, row) => {
    const l = await (typeof row === 'string' ? P().locator(row) : row).first().boundingBox();
    const px = await ev(
      () =>
        editor.ui.getGlobalStateValue('nle.timeline.scale', 0) ||
        editor.ui.getGlobalStateValue('nle.timeline.fitted'),
    );
    return { x: l.x + time * px, y: l.y + l.height / 2, px };
  };
  await test('pro: a part of the source is dragged to the timeline at its real length', async () => {
    await open('?ui=advanced&media=library');
    await load('Surf');
    await wait(400);
    const lane = P()
      .locator('.row.picture', { has: clip('Dawn') })
      .locator('.lane');
    const deck = await P().locator('.source .deck').boundingBox();
    await P().mouse.click(deck.x + deck.width * 0.25, deck.y + 8);
    await P().keyboard.press('i');
    await P().mouse.click(deck.x + deck.width * 0.5, deck.y + 8);
    await P().keyboard.press('o');
    await wait();
    let g = await spot(5, lane);
    await lift(P().locator('.source .screen'), g, async () => {
      const b = await P().locator('.ghost').first().boundingBox();
      near(b.width / g.px, 2, 0.12);
      assert.equal(await P().locator('.ghost').count(), 2, 'picture and sound');
      assert.equal(await P().locator('.carried').count(), 0);
      await shot('drag-ghost');
    });
    const made = await ev(() => {
      const id = B.findAllSelected()[0];
      const e = editor.engine.runtime.evaluator;
      const all = editor.edits.cuts.linked(id);
      return {
        start: e.start(id),
        length: e.duration(id),
        trim: B.getTrimOffset(editor.edits.mediaOf(id)),
        same: B.getParent(id) === B.getParent(byName('Dawn')),
        all: all.length,
        name: B.getName(id),
      };
    });
    near(made.start, 5, 0.1);
    near(made.length, 2, 0.05);
    near(made.trim, 2, 0.05);
    assert.equal(made.same, true);
    assert.equal(made.all, 2);
    assert.equal(made.name, 'Surf');
    assert.equal(await P().locator('.ghost, .carried').count(), 0);
    assert.ok(
      await P()
        .locator('.source video')
        .evaluate((v) => v.paused),
      'a drag is not a click',
    );
    await P().keyboard.press('Control+z');
    await wait();
    for (const [take, rows] of [
      ['picture', [1, 0]],
      ['sound', [0, 2]],
    ]) {
      const was = await P().locator('.clip.audio').count();
      const pics = await P().locator('.row.picture .clip').count();
      g = await spot(1, take === 'picture' ? '.ruler .scale' : '.row.audio .lane');
      await lift(P().locator(`[data-take="${take}"]`), g, async () => {
        assert.equal(await P().locator('.ghost').count(), 1);
        await shot(`drag-${take}`);
      });
      assert.deepEqual(
        [
          (await P().locator('.row.picture .clip').count()) - pics,
          (await P().locator('.clip.audio').count()) - was,
        ],
        rows,
        take,
      );
      await P().keyboard.press('Control+z');
      await wait();
    }
    const before = await P().locator('.clip').count();
    await lift(P().locator('[data-take="both"]'), { x: 5, y: 300 }, async () => {
      assert.equal(await P().locator('.carried').count(), 1);
      await shot('drag-label');
    });
    assert.equal(await P().locator('.clip').count(), before, 'nothing was dropped');
    assert.equal(await P().locator('.carried').count(), 0);
    await P().locator('[data-take="sound"]').click();
    await at(12);
    await P().locator('.source [data-id="overwrite"]').click();
    await wait(500);
    assert.match(await ev(() => B.getType(B.findAllSelected()[0])), /audio/, 'Overwrite uses what is chosen');
  });
  await test('pro: sound in the source shows its shape, down to single samples', async () => {
    await open('?ui=advanced&media=library');
    await P().locator('.dock [data-id="audio"]').click();
    await wait(300);
    await load('Low hum');
    await P().locator('.wave canvas').waitFor();
    await wait(900);
    await shot('wave');
    const ink = () =>
      P()
        .locator('.wave canvas')
        .evaluate((c) => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) {
            if (d[i] > 200) {
              n++;
            }
          }
          return n / (c.width * c.height);
        });
    assert.ok((await ink()) > 0.02, `drawn ${await ink()}`);
    const deck = await P().locator('.source .deck').boundingBox();
    await P().mouse.move(deck.x + deck.width * 0.5, deck.y + 40);
    for (let i = 0; i < 14; i++) {
      await P().mouse.wheel(0, -240);
    }
    await wait(900);
    await shot('wave-close');
    assert.ok((await ink()) > 0.001);
    const wide = await P()
      .locator('.source .zoomer i')
      .evaluate((e) => Number.parseFloat(e.style.width));
    assert.ok(wide < 2, `zoomed to ${wide}%`);
    await P().mouse.click(deck.x + deck.width * 0.5, deck.y + 40);
    await P().keyboard.press('i');
    await wait();
    const a = await ev(() => editor.ui.getGlobalStateValue('nle.source.marks').from);
    await P().mouse.click(deck.x + deck.width * 0.5 + 10, deck.y + 40);
    await P().keyboard.press('o');
    await wait();
    const z = await ev(() => editor.ui.getGlobalStateValue('nle.source.marks').to);
    assert.ok(z - a > 0 && z - a < 0.02, `ten pixels are ${z - a} s`);
    const edge = await P().locator('.source .limit.out').boundingBox();
    await P().mouse.move(edge.x + 8, edge.y + 30);
    await P().mouse.down();
    await P().mouse.move(edge.x + 88, edge.y + 30, { steps: 5 });
    await P().mouse.up();
    assert.ok((await ev(() => editor.ui.getGlobalStateValue('nle.source.marks').to)) > z);
    await P()
      .locator('.source .zoomer')
      .dblclick({ position: { x: 3, y: 4 } });
    await wait();
    near(
      await P()
        .locator('.source .zoomer i')
        .evaluate((e) => Number.parseFloat(e.style.width)),
      100,
      0.01,
    );
    await P().locator('.dock [data-id="media"]').click();
    await wait(300);
    await load('Surf');
    await P().locator('.source [data-id="wave"]').click();
    await wait(700);
    assert.ok((await ink()) > 0.02);
    await shot('wave-video');
  });
  await test('pro: markers on the sequence and on a clip: add, move, edit, color, remove', async () => {
    await open('?ui=advanced&media=library');
    await at(2);
    await P()
      .locator('.stage')
      .click({ position: { x: 4, y: 4 } });
    await P().keyboard.press('m');
    await wait();
    const pin = P().locator('.ruler .marker');
    assert.equal(await pin.count(), 1);
    await pin.dblclick();
    await P().locator('.marker-editor').waitFor({ timeout: 4000 });
    await P().keyboard.type('Big finish');
    await P().locator('.marker-editor [data-id="note"]').fill('Hold for the music');
    await P().locator('.marker-editor [data-color="red"]').click();
    await P().locator('.marker-editor [data-id="length"]').fill('1');
    await shot('marker-editor');
    await P().locator('.marker-editor [data-id="save"]').click();
    await wait();
    assert.deepEqual(await ev(() => editor.edits.markers.list()), [
      { name: 'Big finish', time: 2, duration: 1, color: 'red', note: 'Hold for the music' },
    ]);
    const b = await pin.boundingBox();
    await P().mouse.move(b.x + 4, b.y + 5);
    await P().mouse.down();
    await P().mouse.move(b.x + 64, b.y + 5, { steps: 5 });
    await P().mouse.up();
    await wait();
    const moved = (await ev(() => editor.edits.markers.list()))[0];
    assert.ok(moved.time > 2.3 && moved.note, JSON.stringify(moved));
    await P().keyboard.press('Control+z');
    await wait();
    near((await ev(() => editor.edits.markers.list()))[0].time, 2, 0.001);
    await pin.click({ button: 'right' });
    await shot('marker-menu');
    await P().locator('.menu.context [data-color="blue"]').click();
    await wait();
    assert.equal((await ev(() => editor.edits.markers.list()))[0].color, 'blue');
    await pin.click({ button: 'right' });
    await P()
      .locator('.menu.context button', { hasText: /^Remove$/ })
      .click();
    await wait();
    assert.equal(await pin.count(), 0);
    await load('Tide');
    const deck = await P().locator('.source .deck').boundingBox();
    await P().mouse.click(deck.x + deck.width * 0.2, deck.y + 6);
    await P().keyboard.press('m');
    await wait();
    const own = P().locator('.source .deck .marker');
    assert.equal(await own.count(), 1);
    assert.ok((await P().locator('.clip .spot').count()) >= 1, 'it shows on the clip that uses the moment');
    await P().keyboard.press('m');
    await P().locator('.marker-editor').waitFor();
    await P().keyboard.type('Wave breaks');
    await P().keyboard.press('Enter');
    await wait();
    assert.equal(await P().locator('.marker-editor').count(), 0);
    assert.equal(await own.getAttribute('aria-label'), 'Wave breaks');
    const o = await own.boundingBox();
    await P().mouse.move(o.x + 4, o.y + 5);
    await P().mouse.down();
    await P().mouse.move(o.x + 34, o.y + 5, { steps: 5 });
    await P().mouse.up();
    await wait();
    await shot('marker-clip');
    assert.ok(
      (await ev(() => editor.edits.markers.list(editor.ui.getGlobalStateValue('nle.source').uri)))[0].time >
        1.7,
    );
    await P().locator('.clip .spot').first().dblclick();
    await P().locator('.marker-editor').waitFor({ timeout: 4000 });
    await P().locator('.marker-editor [data-id="delete"]').click();
    await wait();
    assert.equal(await own.count(), 0);
    await P()
      .locator('.ruler .scale')
      .click({ button: 'right', position: { x: 200, y: 8 } });
    await P().locator('.menu.context button', { hasText: 'Add a marker here' }).click();
    await wait();
    assert.equal(await P().locator('.ruler .marker').count(), 1);
  });
  await test('pro: bins hold media and sequences, by hand and by drag', async () => {
    await open('?ui=minimal');
    assert.equal(await P().locator('.project').count(), 0, 'Minimal has no bins');
    await open('?ui=default');
    await wait(400);
    await shot('bins-default');
    assert.equal(await P().locator('.bins.list').count(), 1, 'a list to begin with');
    assert.deepEqual(
      await P().locator('.bins .binrow .name b').allInnerTexts(),
      ['Dawn', 'Ember', 'Low hum', 'Surf', 'Tide'],
      'sound too, sequences only in Advanced',
    );
    await P().locator('[data-id="tab-library"]').click();
    await card('Low hum').waitFor();
    await card('Tide').waitFor();
    await shot('library-default');
    assert.ok(
      (await P().locator('.library .search').boundingBox()).height > 28,
      'the search box keeps its height',
    );
    await open('?ui=advanced');
    await P().locator('.binbar [data-id="view"]').click();
    await wait(400);
    await shot('bins');
    const tile = (n) => P().locator('.bins .card', { hasText: n });
    const names = () => P().locator('.bins .card .name').allInnerTexts();
    const rows = () => P().locator('.bins .binrow .name b').allInnerTexts();
    assert.deepEqual((await names()).sort(), ['Dawn', 'Ember', 'Low hum', 'Sequence 1', 'Surf', 'Tide']);
    await P().locator('[data-id="new-bin"]').click();
    await P().keyboard.type('Selects');
    await P().keyboard.press('Enter');
    await wait();
    assert.equal((await names())[0], 'Selects');
    await tile('Dawn').locator('button').first().click();
    await tile('Ember')
      .locator('button')
      .first()
      .click({ modifiers: ['Control'] });
    await tile('Ember').locator('button').first().dragTo(tile('Selects'));
    await wait(300);
    assert.equal((await names()).length, 5);
    await tile('Selects').locator('button').first().dblclick();
    await wait();
    assert.deepEqual(await names(), ['Dawn', 'Ember']);
    await shot('bins-inside');
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal((await names()).length, 0, 'one step to undo');
    await P().keyboard.press('Control+Shift+z');
    await wait();
    assert.equal((await names()).length, 2);
    await tile('Dawn').locator('button').first().click();
    await P().keyboard.press('F2');
    await P().keyboard.type('Hero shot');
    await P().keyboard.press('Enter');
    await wait();
    assert.deepEqual(await names(), ['Ember', 'Hero shot']);
    await P().locator('.binbar [data-id="view"]').click();
    await wait(900);
    assert.deepEqual(await rows(), ['Selects', 'Low hum', 'Sequence 1', 'Surf', 'Tide']);
    await P().locator('.bins .binrow', { hasText: 'Selects' }).dblclick();
    await wait();
    assert.deepEqual((await rows()).slice(0, 3), ['Selects', 'Ember', 'Hero shot']);
    const sash = await P().locator('.panel.left .sash').boundingBox();
    await P().mouse.move(sash.x + 3, 400);
    await P().mouse.down();
    await P().mouse.move(sash.x + 330, 400, { steps: 5 });
    await P().mouse.up();
    await wait();
    await shot('bins-list');
    near(
      await P()
        .locator('.panel.left')
        .evaluate((e) => e.clientWidth),
      300 + 327,
      6,
    );
    assert.equal(await clip('Tide').count(), 1, 'nothing came along');
    await P().locator('[data-column="name"]').click();
    await wait();
    assert.deepEqual((await rows()).slice(0, 3), ['Selects', 'Hero shot', 'Ember']);
    await P().locator('.bins .binrow', { hasText: 'Tide' }).click();
    await P().locator('.bins .binrow', { hasText: 'Tide' }).click({ button: 'right' });
    await shot('bins-menu');
    await P().locator('.menu.context button', { hasText: 'New bin with the selection' }).click();
    await wait(300);
    await P().keyboard.type('Water');
    await P().keyboard.press('Enter');
    await wait();
    assert.equal(await ev(() => editor.edits.bins.list().length), 2);
    assert.equal(await ev(() => [...editor.edits.bins.home()].length), 3);
    await P().locator('.search').fill('hero');
    await wait();
    assert.deepEqual(await rows(), ['Hero shot'], 'search looks in closed bins');
    await P().locator('.search').fill('');
    await clip('Dawn').first().click({ button: 'right' });
    await P().locator('.menu.context button', { hasText: 'Show in the project' }).click();
    await wait(300);
    assert.match(await P().locator('.bins .binrow.on').innerText(), /Hero shot/);
    await P().locator('.bins .binrow', { hasText: 'Selects' }).click({ button: 'right' });
    await P().locator('.menu.context button', { hasText: 'Delete bin' }).click();
    await wait();
    assert.ok((await rows()).includes('Hero shot'), 'its media stays');
    const pics = await P().locator('.row.picture .clip').count();
    await P().locator('.bins .binrow', { hasText: 'Surf' }).click();
    await P()
      .locator('.bins .binrow', { hasText: 'Hero shot' })
      .click({ modifiers: ['Control'] });
    const lane = await P()
      .locator('.row.picture', { has: clip('Every frame') })
      .locator('.lane')
      .boundingBox();
    await P()
      .locator('.bins .binrow', { hasText: 'Hero shot' })
      .dragTo(P().locator('.ruler .scale'), { targetPosition: { x: 30, y: 6 } });
    await wait(900);
    assert.equal(await P().locator('.row.picture .clip').count(), pics + 2, 'both land, one after another');
    assert.ok(lane);
    await shot('bins-dropped');
  });
  await test('pro: a right click unlinks picture and sound, and links them again', async () => {
    for (const ui of ['minimal', 'default', 'advanced']) {
      await open(`?ui=${ui}`);
      await ev(async () => {
        await editor.commands.run('timeline.edit', {
          uri: new URL('surf.mp4', location.href).href,
          kind: 'video',
          name: 'Surf',
          recordIn: 0,
          sourceIn: 0,
          sourceOut: 3,
          take: 'both',
        });
      });
      await wait(400);
      const pic = P().locator('.row.picture .clip', { hasText: 'Surf' });
      const snd = P().locator('.row.audio .clip', { hasText: 'Surf' });
      const say = (n) => P().locator('.menu.context button', { hasText: n });
      const on = () => P().locator('.clip.selected').count();
      await pic.click({ button: 'right' });
      await say('Unlink audio and video').click();
      await wait();
      assert.equal(await on(), 1, ui);
      assert.equal(await ev(() => editor.edits.cuts.linked(B.findAllSelected()[0]).length), 1);
      await snd.click({ button: 'right' });
      if (ui === 'default') {
        await shot('link-menu');
      }
      await say('Link to its video').click();
      await wait();
      assert.equal(await on(), 2);
      assert.equal(await ev(() => editor.edits.cuts.linked(B.findAllSelected()[0]).length), 2);
      await snd.click({ button: 'right' });
      await say('Unlink audio and video').click();
      await wait();
      await pic.click();
      await snd.click({ modifiers: ['Shift'] });
      await pic.click({ button: 'right' });
      await say('Link audio and video').click();
      await wait();
      await P().keyboard.press('Control+z');
      await wait();
      assert.equal(await ev(() => editor.edits.cuts.linked(B.findAllSelected()[0]).length), 1);
    }
  });
  await test('pro: project items show the frame they are parked on, and what is written about them', async () => {
    await open('?ui=default');
    await wait(600);
    const row = (n) => P().locator('.bins .binrow', { hasText: n });
    const drawn = () =>
      P().waitForFunction(
        () =>
          [...editor.root.shadowRoot.querySelectorAll('.bins .poster')].filter(
            (e) => e.dataset.drawn === 'true',
          ).length >= 4,
        null,
        { timeout: 30000 },
      );
    const dot = (n) =>
      row(n)
        .locator('.poster canvas')
        .evaluate((c) => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          const t = [0, 0, 0];
          d.forEach((v, i) => {
            if (i % 4 < 3) {
              t[i % 4] += v * ((i >> 2) % 97);
            }
          });
          return t;
        });
    await drawn();
    await shot('fields-default');
    assert.deepEqual(await P().locator('.titles button').allInnerTexts(), ['Name', 'Length']);
    const before = await dot('Dawn');
    await row('Dawn').dblclick();
    await P().locator('.deck').waitFor();
    await wait(500);
    const deck = await P().locator('.deck').boundingBox();
    await P().mouse.click(deck.x + deck.width * 0.6, deck.y + 8);
    await wait(1500);
    assert.notDeepEqual(await dot('Dawn'), before, 'the picture follows the playhead');
    await P().keyboard.press('i');
    await wait(400);
    await row('Tide').dblclick();
    await wait(500);
    await row('Dawn').dblclick();
    await wait(700);
    near(
      await P()
        .locator('.source video')
        .evaluate((v) => v.currentTime),
      4.8,
      0.05,
      'it opens where it was left',
    );
    near((await ev(() => editor.ui.getGlobalStateValue('nle.source.marks'))).from, 4.8, 0.05);
    await P().locator('[data-id="close-source"]').click();
    await P().locator('[data-id="fields"]').click();
    for (const f of [
      'label',
      'good',
      'tags',
      'comment',
      'fps',
      'size',
      'fileSize',
      'channels',
      'sampleRate',
      'added',
    ]) {
      await P().locator(`[data-pick="${f}"] input`).click();
    }
    await shot('fields-choose');
    await P().locator('[data-id="new-field"]').fill('Mood');
    await P().keyboard.press('Enter');
    await wait();
    await P().keyboard.press('Escape');
    await P()
      .locator('.bins')
      .click({ position: { x: 60, y: 250 } });
    assert.equal(await P().locator('.menu.fields').count(), 0);
    const sash = await P().locator('.panel.left .sash').boundingBox();
    await P().mouse.move(sash.x + 3, 500);
    await P().mouse.down();
    await P().mouse.move(sash.x + 900, 500, { steps: 6 });
    await P().mouse.up();
    await wait(900);
    const cell = (n, f) => row(n).locator(`[data-field="${f}"]`);
    assert.match(await cell('Surf', 'channels').innerText(), /Stereo/);
    assert.match(await cell('Surf', 'sampleRate').innerText(), /48000 Hz/);
    assert.match(await cell('Surf', 'fileSize').innerText(), /\d+ KB/);
    assert.match(await cell('Surf', 'fps').innerText(), /30 fps/);
    assert.match(await cell('Surf', 'added').innerText(), /20\d\d/);
    await cell('Surf', 'good').click();
    await cell('Tide', 'good').click();
    await cell('Tide', 'good').click();
    await cell('Surf', 'tags').dblclick();
    await P().keyboard.type('ocean, blue');
    await P().keyboard.press('Enter');
    await cell('Surf', 'own1').dblclick();
    await P().keyboard.type('Calm');
    await P().keyboard.press('Enter');
    await wait();
    await cell('Tide', 'label').click();
    await P().locator('.menu.context [data-color="rose"]').click();
    await wait();
    await shot('fields-many');
    const notes = await ev(() =>
      Object.fromEntries(Object.entries(editor.edits.bins.notes()).map(([k, v]) => [k.split('/').pop(), v])),
    );
    assert.deepEqual(notes, {
      'surf.mp4': { good: true, tags: ['ocean', 'blue'], own: { own1: 'Calm' } },
      'tide.mp4': { good: false, label: 'rose' },
    });
    assert.ok(await P().locator('.clip.labeled', { hasText: 'Tide' }).count(), 'the label colors its clips');
    await P().locator('.search').fill('ocean');
    await wait();
    assert.equal(await P().locator('.bins .binrow').count(), 2, 'search reads tags');
    await P().locator('.search').fill('');
    await row('Dawn').click();
    await row('Ember').click({ modifiers: ['Control'] });
    await row('Ember').click({ button: 'right' });
    await shot('item-menu');
    await P().locator('.menu.context button', { hasText: 'Details' }).click();
    await P().locator('.item-editor [data-id="comment"]').fill('Use both');
    await P().locator('.item-editor [data-good="true"]').click();
    await P().locator('.item-editor [data-id="save"]').click();
    await wait();
    assert.equal(
      await ev(
        () =>
          Object.values(editor.edits.bins.notes()).filter((n) => n.comment === 'Use both' && n.good).length,
      ),
      2,
    );
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(
      await ev(() => Object.values(editor.edits.bins.notes()).filter((n) => n.comment).length),
      0,
      'one step to undo',
    );
    await row('Surf').click({ button: 'right' });
    await P().locator('.menu.context button', { hasText: 'Details' }).click();
    await shot('item-details');
    await P().keyboard.press('Escape');
    await open('?ui=advanced');
    await wait(400);
    await P().waitForFunction(
      () =>
        [...editor.root.shadowRoot.querySelectorAll('.bins .binrow')]
          .find((r) => r.innerText.includes('Sequence 1'))
          ?.querySelector('.poster').dataset.drawn === 'true',
      null,
      { timeout: 40000 },
    );
    await shot('sequence-poster');
  });
  await test('pro: the record side has the same controls as the source, in Advanced', async () => {
    await open('?ui=default');
    assert.equal(await P().locator('.program').count(), 0);
    await open('?ui=advanced');
    await wait(400);
    await shot('program');
    const deck = await P().locator('.program .deck').boundingBox();
    const now = () => ev(() => B.getPlaybackTime(S.getCurrentPage()));
    const length = await ev(() => B.getDuration(S.getCurrentPage()));
    await P().mouse.click(deck.x + deck.width * 0.5, deck.y + 8);
    await wait();
    near(await now(), length / 2, 0.05);
    await P().locator('.program [data-id="in"]').click();
    await P().mouse.click(deck.x + deck.width * 0.8, deck.y + 8);
    await wait();
    await P().locator('.program [data-id="out"]').click();
    await wait();
    const r = await ev(() => editor.edits.cuts.range);
    near(r.start, length / 2, 0.05);
    near(r.end, length * 0.8, 0.05);
    const out = await P().locator('.program .limit.out').boundingBox();
    await P().mouse.move(out.x + 6, out.y + 12);
    await P().mouse.down();
    await P().mouse.move(out.x + 66, out.y + 12, { steps: 5 });
    await P().mouse.up();
    await wait();
    assert.ok((await ev(() => editor.edits.cuts.range)).end > r.end + 0.2);
    await P().locator('.program .timecode').first().click();
    await P().keyboard.type('00:00:02:15');
    await P().keyboard.press('Enter');
    await wait();
    near(await now(), 2.5, 0.001);
    await P().locator('.program [data-id="forward"]').click();
    await wait();
    near(await now(), 2.5 + 1 / 30, 0.001);
    await P().locator('.program .timecode').first().click();
    await P().keyboard.type('-16');
    await P().keyboard.press('Enter');
    await wait();
    near(await now(), 2, 0.001);
    await P().locator('.program [data-id="marker"]').click();
    await wait();
    assert.equal(await P().locator('.program .marker').count(), 1);
    assert.equal(await P().locator('.ruler .marker').count(), 1);
    await P().locator('.program [data-id="overlays"]').click();
    await P().locator('.overlay-menu [data-id="safe"]').check();
    await P().keyboard.press('Escape');
    await wait();
    assert.equal(await P().locator('.overlay path.under[data-overlay="safe"]').count(), 1);
    await shot('program-marked');
    await P().locator('.program select.extra').selectOption('0.25');
    await wait(500);
    const half = await P()
      .locator('.stage > canvas')
      .evaluate((c) => [c.width, c.clientWidth]);
    assert.ok(half[0] < half[1] / 2, JSON.stringify(half));
    await shot('program-quarter');
    await P().locator('.program select.extra').selectOption('1');
    const n = await P().locator('.clip').count();
    await P().locator('.program [data-id="lift"]').click();
    await wait(300);
    assert.notEqual(await P().locator('.clip').count(), n);
    const saved = P().waitForEvent('download');
    await P().locator('.program [data-id="frame"]').click();
    assert.match((await saved).suggestedFilename(), /\.png$/);
    await card('Surf').count();
    await ev(() =>
      editor.ui.setGlobalStateValue('nle.source', {
        uri: new URL('surf.mp4', location.href).href,
        kind: 'video',
        name: 'Surf',
      }),
    );
    await wait(900);
    await shot('program-split');
    await P().locator('[data-face="wave"]').click();
    await wait(900);
    assert.ok(await P().locator('.source .deck.tall canvas').isVisible());
    assert.ok(!(await P().locator('.source .screen').isVisible()));
    await shot('face-wave');
    await P().locator('[data-face="picture"]').click();
    await wait();
    assert.ok(await P().locator('.source .screen').isVisible());
  });
  await test('pro: Effect Controls: values, keyframes, effects', async () => {
    await open('?ui=advanced');
    await clip('Dawn').click();
    await at(1);
    await P().keyboard.press('Shift+5');
    await P().locator('.controls-pane').waitFor();
    await wait(300);
    await shot('effect-controls');
    const line = (n) => P().locator(`.controls-pane [data-row="${n}"]`);
    const dawn = () =>
      ev(() => {
        const id = byName('Dawn');
        return { x: B.getTimedKeyframes(id, 'opacity').map((k) => [k.time, k.value.value]) };
      });
    const type = async (n, v) => {
      const i = line(n).locator('.number input').first();
      await i.click();
      await P().keyboard.press('Control+a');
      await P().keyboard.type(String(v));
      await P().keyboard.press('Enter');
      await wait();
    };
    await type('opacity.Opacity', 40);
    near(await ev(() => B.getFloat(byName('Dawn'), 'opacity')), 0.4, 0.001);
    await line('opacity.Opacity').locator('.watch').click();
    await wait();
    await at(2.5);
    await type('opacity.Opacity', 100);
    let k = (await dawn()).x;
    assert.equal(k.length, 2);
    near(k[0][0], 1, 0.02);
    near(k[1][0], 2.5, 0.02);
    near(k[1][1], 1, 0.001);
    assert.equal(await line('opacity.Opacity').locator('.fx-key').count(), 2);
    const one = await line('opacity.Opacity').locator('.fx-key').first().boundingBox();
    await P().mouse.move(one.x + 5, one.y + 5);
    await P().mouse.down();
    await P().mouse.move(one.x - 25, one.y + 5, { steps: 6 });
    await P().mouse.up();
    await wait();
    k = (await dawn()).x;
    assert.ok(k[0][0] < 0.9, `moved to ${k[0][0]}`);
    await line('opacity.Opacity').locator('.fx-key').first().click({ button: 'right' });
    await P().locator('.menu.context button', { hasText: 'Ease in and out' }).click();
    await wait();
    assert.equal(
      await ev(() => B.getTimedKeyframes(byName('Dawn'), 'opacity')[0].easing.preset),
      'EaseInOut',
    );
    await line('opacity.Opacity').locator('.twist').click();
    await wait();
    assert.ok(
      await line('opacity.Opacity').locator('xpath=following-sibling::div[1]').locator('.curve').isVisible(),
    );
    await shot('effect-keys');
    await line('opacity.Opacity').locator('[aria-label="Previous keyframe"]').click();
    await wait();
    near(await ev(() => B.getPlaybackTime(S.getCurrentPage())), k[0][0], 0.02);
    await line('opacity.Opacity').locator('.fx-key').first().click();
    await P().keyboard.press('Control+c');
    await at(3.2);
    await P().keyboard.press('Control+v');
    await wait();
    assert.equal((await dawn()).x.length, 3, 'copied');
    await P().keyboard.press('Control+a');
    await P().keyboard.press('Delete');
    await wait();
    assert.equal((await dawn()).x.length, 0);
    assert.equal(await clip('Dawn').count(), 1, 'the clip stays');
    await P().locator('.dock [data-id="effects"]').click();
    await wait(200);
    await card('Glow').dragTo(P().locator('.controls-pane .fx-scroll'));
    await wait(300);
    const g = P().locator('.fx-group', { hasText: 'Glow' });
    assert.equal(await g.count(), 1);
    await g.locator('[data-id="on"]').click();
    await wait();
    assert.equal(await ev(() => B.getBool(B.getEffects(byName('Dawn')).at(-1), 'effect/enabled')), false);
    await shot('effect-glow');
    await g.hover();
    await g.locator('[data-id="remove"]').click();
    await wait();
    assert.equal(await g.count(), 0);
    await clip('Low hum').click();
    await wait();
    assert.equal(await line('volume.Level').count(), 1);
    assert.equal(await line('opacity.Opacity').count(), 0);
    await P().locator('[data-id="close-source"]').click();
    assert.equal(await P().locator('.pane.from').count(), 0);
    await clip('Dawn').click({ button: 'right' });
    await P().locator('.menu.context button', { hasText: 'Effect Controls' }).click();
    assert.equal(await P().locator('.controls-pane').count(), 1);
  });
  await test('pro: the drawn keyboard: look keys up, drag commands onto them, with modifiers', async () => {
    await open('?ui=advanced');
    await clip('Ring').click();
    await P().keyboard.press('Control+Alt+k');
    await P().locator('.keycaps').waitFor();
    await wait(300);
    await shot('keyboard');
    const cap = (k) => P().locator(`.keycap[data-cap="${k}"]`);
    const said = (k) => cap(k).locator('span').innerText();
    const keys = (id) => ev((id) => editor.shortcuts.bindings().find((b) => b.id === id).keys, id);
    const over = await P().evaluate(() => {
      const r = editor.root.shadowRoot.querySelector('.keycaps').getBoundingClientRect();
      return [...editor.root.shadowRoot.querySelectorAll('.keycap')].filter(
        (k) => k.getBoundingClientRect().right > r.right + 1,
      ).length;
    });
    assert.equal(over, 0, 'it fits');
    assert.equal(await said('c'), 'Razor');
    await P().keyboard.down('Control');
    await wait();
    assert.equal(await said('c'), 'Copy');
    await P().keyboard.up('Control');
    await wait();
    assert.equal(await said('c'), 'Razor');
    await P().locator('[data-mod="shift"]').first().click();
    await wait();
    assert.equal(await said('m'), 'Next marker');
    await shot('keyboard-shift');
    await P().locator('[data-mod="shift"]').first().click();
    const carry = async (from, to, mod) => {
      const a = await from.boundingBox();
      await P().mouse.move(a.x + 12, a.y + a.height / 2);
      await P().mouse.down();
      await P().mouse.move(a.x + 30, a.y + 6, { steps: 3 });
      if (mod) {
        await P().keyboard.down(mod);
      }
      const b = to ? await to.boundingBox() : { x: 4, y: 400, width: 2, height: 2 };
      await P().mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
      await wait();
      if (mod) {
        await shot('keyboard-drag');
      }
      await P().mouse.up();
      if (mod) {
        await P().keyboard.up(mod);
      }
      await wait();
    };
    await P().locator('.keyboard .bar input').fill('freeze');
    await wait();
    await carry(P().locator('[data-key="clip.freeze-here"] .grab'), cap('h'));
    assert.deepEqual(await keys('clip.freeze-here'), ['h']);
    assert.equal(await said('h'), 'Freeze this frame');
    await carry(P().locator('[data-key="clip.freeze-here"] .grab'), cap('j'), 'Shift');
    assert.deepEqual(await keys('clip.freeze-here'), ['h', 'shift+j']);
    await carry(cap('h'), cap('g'));
    assert.deepEqual((await keys('clip.freeze-here')).sort(), ['g', 'shift+j']);
    await cap('g').click();
    await wait();
    assert.match(await P().locator('.uses').innerText(), /Freeze this frame[\s\S]*Group/);
    await shot('keyboard-key');
    await carry(cap('g'), null);
    assert.deepEqual(await keys('clip.freeze-here'), ['shift+j'], 'dragged off');
    await carry(P().locator('[data-key="clip.freeze-here"] .grab'), cap('c'));
    assert.deepEqual(await keys('tool.razor'), []);
    assert.match(await P().locator('.keyboard footer .note').innerText(), /Razor/);
    await P().locator('.keyboard [data-id="reset"]').click();
    await wait();
    assert.equal(await said('c'), 'Razor');
    await P().locator('.keyboard .bar input').fill('');
    await P().locator('.keyboard h2').click();
    await P().keyboard.press('b');
    await wait();
    assert.ok(await cap('b').evaluate((e) => e.classList.contains('picked')));
    await P().keyboard.press('Escape');
    assert.equal(await P().locator('.keyboard').count(), 0);
  });
}
