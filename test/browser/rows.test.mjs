/** The three rows, the top bar and the window for a sequence's frame. */
import assert from 'node:assert/strict';

export async function rows({ test, open, ev, shot, page: P }) {
  const wait = (ms = 350) => P().waitForTimeout(ms);
  const $ = (s) => P().locator(s);
  const box = async (s) => {
    const b = await $(s).first().boundingBox();
    return {
      top: Math.round(b.y),
      h: Math.round(b.height),
      bottom: Math.round(b.y + b.height),
      w: Math.round(b.width),
    };
  };
  const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} instead of ${b}`);
  /** Rows sit under each other, gap by gap, down to the bottom edge. */
  const stack = async (l) => {
    const b = [];
    for (const s of l) {
      b.push(await box(s));
    }
    b.slice(1).forEach((x, i) => near(x.top - b[i].bottom, 8, 1.5, `gap above ${l[i + 1]}`));
    near(b.at(-1).bottom, 892, 2, 'down to the edge');
    return b;
  };
  const drag = async (sel, dy) => {
    const b = await $(sel).boundingBox();
    const x = b.x + b.width / 2 + 60;
    const y = b.y + b.height / 2;
    await P().mouse.move(x, y);
    await P().mouse.down();
    await P().mouse.move(x, y + dy / 2, { steps: 4 });
    await P().mouse.move(x, y + dy, { steps: 4 });
    await P().mouse.up();
    await wait();
  };

  await test('rows: the mixer opens below the timeline, and each edge can be dragged', async () => {
    await open('?ui=advanced');
    const before = await box('.timeline');
    assert.equal(await $('[data-fold]').count(), 0, 'nothing to fold with two');
    await $('.monitor').click();
    await wait(700);
    const [v, t, m] = await stack(['.body', '.timeline', '.mixer-row']);
    assert.ok(v.h >= 270, `viewers ${v.h}`);
    assert.equal(t.w, m.w);
    await shot('rows');
    await drag('.mixer-row > .grip', -60);
    const n = await stack(['.body', '.timeline', '.mixer-row']);
    near(n[2].h, m.h + 60, 2, 'mixer');
    near(n[1].h, t.h - 60, 2, 'the timeline gives');
    near(n[0].h, v.h, 2, 'the viewers stay');
    await drag('.timeline > .grip', 50);
    let o = await stack(['.body', '.timeline', '.mixer-row']);
    near(o[0].h, n[0].h + 50, 2, 'viewers');
    near(o[2].h, n[2].h, 2, 'the mixer stays');
    await drag('.mixer-row > .grip', -900);
    o = await stack(['.body', '.timeline', '.mixer-row']);
    assert.ok(o[1].h >= 108, 'never to nothing');
    await $('.mixer-row > .grip').focus();
    await P().keyboard.press('ArrowDown');
    await wait();
    near((await box('.mixer-row')).h, o[2].h - 20, 2, 'by keyboard');
    await $('.mixer-row > .grip').dblclick();
    await wait(600);
    near((await box('.mixer-row')).h, m.h, 3, 'back to the usual');
    await $('.rowhead [data-id="close-mixer"]').click();
    await wait(700);
    assert.equal(await $('.mixer-row').count(), 0);
    near((await box('.timeline')).h, before.h, 3, 'the timeline is as before');
  });
  await test('rows: any of the three folds to a bar, and one stays open', async () => {
    await $('.monitor').click();
    await wait(700);
    const t = await box('.timeline');
    const m = await box('.mixer-row');
    await $('[data-fold="viewers"]').click();
    await wait(700);
    let [bar, time, mix] = await stack(['[data-bar="viewers"]', '.timeline', '.mixer-row']);
    assert.ok(bar.h <= 36, `bar ${bar.h}`);
    assert.ok(time.h > t.h + 150, 'the timeline takes the room');
    near(mix.h, m.h, 2, 'mixer');
    assert.equal(await $('.dock').isVisible(), false);
    await shot('rows-two');
    await $('[data-bar="viewers"] .button').nth(1).click();
    await wait(500);
    assert.equal(await ev(() => B.isPlaying(E.page())), true, 'plays from the bar');
    await $('[data-bar="viewers"] .button').nth(1).click();
    await $('[data-fold="timeline"]').click();
    await wait(700);
    [bar, time, mix] = await stack(['[data-bar="viewers"]', '.timeline', '.mixer-row']);
    assert.ok(time.h <= 36);
    assert.ok(mix.h > 600, 'the mixer fills it');
    await $('[data-fold="mixer"]').click();
    await wait(700);
    [bar, time, mix] = await stack(['.body', '.timeline', '.mixer-row']);
    assert.ok(bar.h > 600, 'the last one to fold opens the first');
    assert.equal(await $('.rowbar').count(), 2);
    const sharp = await ev(() => {
      const c = editor.root.shadowRoot.querySelector('.stage canvas');
      return c.width / c.getBoundingClientRect().width;
    });
    near(sharp, await ev(() => devicePixelRatio), 0.6, 'the picture is drawn at its new size');
    await $('[data-bar="timeline"]').click();
    await $('[data-bar="mixer"]').click();
    await wait(700);
    assert.equal(await $('.rowbar').count(), 0);
    near((await box('.timeline')).h, t.h, 3, 'the same heights again');
  });
  await test('rows: something that opens beside the viewers brings them back', async () => {
    await $('[data-fold="viewers"]').click();
    await wait(600);
    await $('.channel .more').first().click();
    await wait(700);
    assert.equal(await $('[data-bar="viewers"]').count(), 0);
    assert.ok(await $('.strip').first().isVisible());
    await ev(() => {
      editor.ui.foldRow('viewers', true);
      editor.ui.setPreset('minimal');
    });
    await wait(700);
    assert.equal(await $('.rowbar').count(), 0, 'without a mixer nothing stays folded');
    assert.ok(await $('.dock').isVisible());
    await ev(() => editor.ui.setPreset('default'));
    await ev(() => {
      editor.ui.setGlobalStateValue('nle.rows.folded', []);
    });
    await P().keyboard.press('Shift+6');
    await wait(700);
    await stack(['.body', '.timeline', '.mixer-row']);
    await shot('rows-default');
  });
  await test('top bar: a few buttons that say what they are', async () => {
    await open('?ui=default');
    const words = async () =>
      (await $('.nav .button:visible').allInnerTexts()).map((s) => s.trim()).filter(Boolean);
    assert.deepEqual(
      await words(),
      ['Project', 'View', 'Inspector', 'Export'],
      'without a model there is no assistant',
    );
    await $('.nav [data-id="preset"]').click();
    assert.deepEqual(
      (await $('.menu .button').allInnerTexts()).map((s) => s.split('\n')[0].trim()),
      [
        'Simple',
        'Standard',
        'Pro',
        'Watch full screen',
        'Selected panel at full size',
        'Mixer',
        'Keyboard shortcuts…',
      ],
    );
    await $('.menu select').selectOption('premiere');
    await wait();
    await shot('nav-theme');
    assert.match(
      await ev(() =>
        getComputedStyle(editor.root.shadowRoot.querySelector('.editor')).getPropertyValue('--accent'),
      ),
      /#/,
    );
    await P().keyboard.press('Escape');
    await wait(200);
    await $('.nav [data-id="preset"]').click();
    await $('.menu [data-id="watch"]').click();
    await wait(500);
    assert.equal(await ev(() => editor.ui.getGlobalStateValue('nle.preview', false)), true);
    await P().keyboard.press('Escape');
    await wait();
    assert.ok(await $('.nav').isVisible());
  });
  await test('full size: the panel last clicked fills the editor and goes back', async () => {
    await open('?ui=advanced&side=design');
    const whole = async (s) => {
      const b = await box(s);
      near(b.top, 52, 2, `${s} from the top`);
      near(b.w, 1424, 2, `${s} across`);
      near(b.bottom, 892, 2, `${s} down`);
    };
    const on = () => ev(() => editor.ui.getGlobalStateValue('nle.panel.full', null));
    const was = await box('.timeline');
    for (const [name, sel, click] of [
      ['timeline', '.timeline', '.timeline .controls'],
      ['library', '.panel.left', '.panel.left h2'],
      ['inspector', '.panel.right', '.panel.right h2'],
      ['record', '.pane.into', '.stage'],
    ]) {
      await $(click)
        .first()
        .click({ position: { x: 4, y: 4 } });
      await P().keyboard.press('Backquote');
      await wait(500);
      assert.equal(await on(), name);
      await whole(sel);
      await shot(`full-${name}`);
      assert.equal(await $('.fullchip').isVisible(), true);
      if (name !== 'record') {
        assert.equal(await $('.pane.into').isVisible(), false, 'the rest is out of the way');
      } else {
        const c = await box('.stage canvas');
        assert.ok(c.w > 1000, `the picture grows: ${c.w}`);
      }
      await P().keyboard.press(
        name === 'library' ? 'Escape' : name === 'inspector' ? 'Shift+Backquote' : 'Backquote',
      );
      await wait(400);
      assert.equal(await on(), null);
    }
    near((await box('.timeline')).h, was.h, 1, 'as before');
    await $('.timeline .clip')
      .filter({ hasText: 'Tide' })
      .first()
      .dblclick({ position: { x: 90, y: 24 } });
    await wait(600);
    await $('.source .screen').click();
    await P().keyboard.press('Backquote');
    await wait(500);
    await whole('.pane.from');
    await shot('full-source');
    await $('.fullchip').click();
    await wait(400);
    assert.equal(await on(), null);
    // A double-click on a title, a panel that closes meanwhile, and a key of one's own.
    await $('.panel.left h2').dblclick();
    await wait(400);
    assert.equal(await on(), 'library');
    await ev(() => {
      for (const id of editor.ui.findAllPanels({ open: true })) {
        editor.ui.closePanel(id);
      }
    });
    await wait(600);
    assert.equal(await on(), null);
    assert.ok(await $('.timeline').isVisible());
    await $('.monitor').click();
    await wait(700);
    await $('.rowhead h3').click();
    await ev(() => editor.shortcuts.bind('panel.full', ['F8']));
    await P().keyboard.press('Backquote');
    await wait();
    assert.equal(await on(), null);
    await P().keyboard.press('F8');
    await wait(500);
    assert.equal(await on(), 'mixer');
    await whole('.mixer-row');
    assert.match(await $('.fullchip').innerText(), /F8/);
    await shot('full-mixer');
    await P().keyboard.press('F8');
    await wait(500);
    await $('[data-fold="viewers"]').click();
    await wait(600);
    await ev(() => editor.ui.setGlobalStateValue('nle.panel.on', 'record'));
    await P().keyboard.press('F8');
    await wait(700);
    await whole('.pane.into');
    await P().keyboard.press('Escape');
    await wait(500);
    assert.equal(await $('.rowbar').count(), 0);
    await ev(() => editor.shortcuts.bind('panel.full', ['`', 'Shift+`']));
  });
  await test('overlays: margins, crosshair, thirds, a grid, rulers and guides, in both viewers', async () => {
    await open('?ui=advanced');
    await $('.timeline .clip')
      .filter({ hasText: 'Tide' })
      .first()
      .dblclick({ position: { x: 90, y: 24 } });
    await wait(900);
    for (const [v, bar, pic] of [
      ['record', '.program', '.stage canvas'],
      ['source', '.source', '.source video'],
    ]) {
      const o = `.overlay[data-viewer="${v}"]`;
      await $(`${bar} [data-id="overlays"]`).click();
      for (const id of ['safe', 'cross', 'thirds', 'grid', 'rulers']) {
        await $(`.overlay-menu [data-id="${id}"]`).check();
      }
      await wait();
      await shot(`overlays-${v}`);
      await P().keyboard.press('Escape');
      await wait(200);
      assert.equal(await $('.overlay-menu').count(), 0);
      assert.deepEqual(
        (await $(`${o} path.under`).evaluateAll((l) => l.map((e) => e.dataset.overlay))).sort(),
        ['cross', 'grid', 'safe', 'thirds'],
      );
      // Lines sit where they should on the picture as it is on screen.
      const p = await $(pic).boundingBox();
      const of = async (id) =>
        $(`${o} path.under[data-overlay="${id}"]`).evaluate((e) => {
          const b = e.getBBox();
          const r = e.ownerSVGElement.getBoundingClientRect();
          return { x: b.x + r.x, y: b.y + r.y, w: b.width, h: b.height };
        });
      const safe = await of('safe');
      const cross = await of('cross');
      const thirds = await of('thirds');
      near(safe.x, p.x + p.width * 0.05, 1.5, 'action safe');
      near(safe.w, p.width * 0.9, 1.5, 'action safe');
      near(cross.x + cross.w / 2, p.x + p.width / 2, 1, 'middle');
      near(cross.y + cross.h / 2, p.y + p.height / 2, 1, 'middle');
      near(thirds.w, p.width, 1.5, 'thirds');
      // A guide out of each ruler.
      const top = await $(`${o} .ruled.top`).boundingBox();
      const side = await $(`${o} .ruled.side`).boundingBox();
      const to = async (a, b) => {
        await P().mouse.move(...a);
        await P().mouse.down();
        await P().mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 });
        await P().mouse.move(...b, { steps: 4 });
        await P().mouse.up();
        await wait(250);
      };
      await to([top.x + 90, top.y + 9], [p.x + p.width / 2, p.y + p.height * 0.25]);
      await to([side.x + 9, side.y + 60], [p.x + p.width * 0.75, p.y + p.height / 2]);
      const g = () => ev((v) => E.guides.get(v), v);
      const now = await g();
      near(now.y[0], 0.25, 0.01, 'across');
      near(now.x[0], 0.75, 0.01, 'down');
      assert.equal(await $(`${o} .own-guide`).count(), 2);
      await shot(`guides-${v}`);
      await $(`${o} .own-guide.x`).focus();
      await P().keyboard.press('ArrowLeft');
      await wait(200);
      const left = (await g()).x[0];
      assert.ok(left < now.x[0] && now.x[0] - left < 0.01, 'one pixel');
      const x = await $(`${o} .own-guide.x`).boundingBox();
      await to([x.x + 4, p.y + p.height * 0.6], [side.x + 6, p.y + p.height * 0.6]);
      assert.deepEqual((await g()).x, [], 'dragged off');
      await ev(() => editor.engine.editor.undo());
      await wait();
      assert.equal((await g()).x.length, 1, 'undone');
      await $(`${bar} [data-id="overlays"]`).click();
      await $('.overlay-menu [data-id="lock"]').check();
      assert.equal(await $(`${o} .own-guide.x`).evaluate((e) => getComputedStyle(e).pointerEvents), 'none');
      await $('.overlay-menu [data-id="lock"]').uncheck();
      await $('.overlay-menu [data-id="clear-guides"]').click();
      await wait(200);
      assert.equal(await $(`${o} .own-guide`).count(), 0);
      await $('.overlay-menu [data-id="columns"]').selectOption('4');
      await wait(200);
      near(
        (await $(`${o} path.under[data-overlay="grid"]`).getAttribute('d')).split('V').length - 1,
        3,
        0,
        'grid lines down',
      );
      await P().keyboard.press('Escape');
    }
    const clean = await ev(async () => {
      const b = await createImageBitmap(
        await B.export(E.page(), { mimeType: 'image/png', time: 5, targetHeight: 360 }),
      );
      return b.width;
    });
    assert.equal(clean, 640);
    await ev(() => editor.ui.setFeature('overlays', false));
    await wait();
    assert.equal(await $('.overlay').count(), 0);
    assert.equal(await $('[data-id="overlays"]').count(), 0);
    await ev(() => editor.ui.setFeature('overlays', true));
  });
  await test('overlays: clips snap to a guide', async () => {
    await open('?ui=advanced&empty');
    await ev(async () => {
      const id = await editor.commands.run('clip.shape', { shape: 'rect', start: 0, duration: 4 });
      B.setSize(id, 200, 200);
      B.setPosition(id, 400, 400);
      E.guides.set({ x: [0.65] });
      editor.engine.editor.addUndoStep();
      B.select(id);
      window.box = id;
    });
    await wait(600);
    const s = await $('.stage').boundingBox();
    const k = s.width / 1920;
    await P().mouse.move(s.x + 500 * k, s.y + 500 * k);
    await P().mouse.down();
    await P().mouse.move(s.x + 800 * k, s.y + 620 * k, { steps: 5 });
    await P().mouse.move(s.x + (1148 + 5) * k, s.y + 660 * k, { steps: 5 });
    await P().mouse.up();
    await wait();
    near(await ev(() => B.getPositionX(box) + 200), 1248, 0.5, 'its right edge is on the guide');
  });
  await test('frame: asked when a sequence is made, and in its settings after that', async () => {
    await open('?ui=advanced');
    await $('.sequences .new').click();
    const w = $('.frame-window');
    await w.waitFor();
    assert.equal(await w.locator('h2').innerText(), 'New sequence');
    await shot('new-sequence');
    await w.locator('[data-id="name"]').fill('Reel');
    await w.locator('[data-shape="9:16"]').click();
    await w.locator('[data-id="short"]').selectOption('720');
    await w.locator('[data-id="name"]').focus();
    assert.equal(await w.locator('[data-id="width"]').inputValue(), '720');
    assert.equal(await w.locator('[data-id="height"]').inputValue(), '1280');
    await P().keyboard.press('Enter');
    await wait(600);
    const now = () =>
      ev(() => {
        const s = E.sequences.list().find((x) => x.open);
        return [
          s.name,
          s.width,
          s.height,
          E.sequences.list().length,
          B.getFloat(editor.engine.scene.get(), 'scene/frameRate'),
        ];
      });
    assert.deepEqual(await now(), ['Reel', 720, 1280, 2, 30]);
    await $('.seq.on .more').click();
    await $('.sequence-menu [data-id="settings"]').click();
    await w.waitFor();
    await w.locator('[data-id="width"]').fill('1000');
    await w.locator('[data-id="height"]').fill('x');
    assert.equal(await w.locator('[data-id="apply"]').isDisabled(), true);
    await w.locator('[data-id="height"]').fill('500');
    assert.equal(await w.locator('[aria-checked="true"]').count(), 0);
    await w.locator('[data-id="rate"]').selectOption('24');
    await w.locator('[data-id="name"]').fill('Banner');
    await w.locator('[data-id="apply"]').click();
    await wait(500);
    assert.deepEqual(await now(), ['Banner', 1000, 500, 2, 24]);
    await ev(() => editor.engine.editor.undo());
    await wait();
    assert.deepEqual(await now(), ['Reel', 720, 1280, 2, 30], 'one undo takes it all back');
    await $('.sequences .new').click();
    await w.waitFor();
    await P().keyboard.press('Escape');
    await wait(400);
    assert.equal((await now())[3], 2, 'nothing is made on the way out');
    await open('?ui=default');
    await $('.nav [data-id="project"]').click();
    assert.match(await $('.menu [data-id="settings"]').innerText(), /Project settings/);
    await $('.menu [data-id="settings"]').click();
    assert.equal(await $('.frame-window').locator('[data-id="name"]').count(), 0);
    await $('.frame-window').locator('[data-shape="1:1"]').click();
    await $('.frame-window').locator('[data-id="apply"]').click();
    await wait(500);
    assert.deepEqual((await now()).slice(1, 3), [1080, 1080]);
    await shot('square');
    await ev(() => {
      editor.ui.setFeature('frameSize', false);
    });
    await $('.nav [data-id="project"]').click();
    assert.equal(await $('.menu [data-id="settings"]').count(), 0);
    await P().keyboard.press('Escape');
  });
  await test('demo: opens on the leader, then the film, and holds nothing else', async () => {
    await open('?ui=default&sample=reel');
    const p_ = P();
    await p_.waitForTimeout(900);
    await shot('reel');
    const r = await ev(() => {
      const e = editor.engine.runtime.evaluator;
      const t = editor.edits.cuts.tracks();
      const rate = B.getFloat(S.get(), 'scene/frameRate');
      return {
        rate,
        rows: t.map((x) =>
          editor.edits.cuts
            .clips(x)
            .map((c) => [B.getName(c), Math.round(e.start(c) * rate), Math.round(e.duration(c) * rate)]),
        ),
        all: e.duration(S.getCurrentPage()) * rate,
        undo: editor.engine.editor.canUndo(),
      };
    });
    const film = [
      [192, 2138],
      [2330, 2602],
      [4932, 2730],
      [7662, 4006],
      [11668, 3640],
    ];
    assert.equal(r.rate, 24);
    assert.deepEqual(
      r.rows.map((x) => x.map((c) => c.slice(1))).sort((a, b) => b.length - a.length),
      [[[0, 192], ...film], film],
    );
    assert.equal(Math.round(r.all), 15308);
    assert.equal(r.undo, false);
    assert.ok(
      await ev(() => {
        const l = editor.root.shadowRoot;
        const c = [...l.querySelectorAll('.clip')].map((x) => x.getBoundingClientRect().right);
        return Math.max(...c) < innerWidth;
      }),
      'the whole film fits the timeline',
    );
    assert.deepEqual(
      await ev(async () =>
        [...editor.root.shadowRoot.querySelectorAll('[data-item] .name')].map((x) => x.textContent.trim()),
      ),
      [...[1, 2, 3, 4, 5].map((i) => `Sprite Fright, reel ${i}`), 'Sprite Fright, sound'],
    );
    const look = (f) =>
      ev(
        async (t) => {
          const b = await createImageBitmap(
            await B.export(S.getCurrentPage(), {
              time: t,
              targetWidth: 160,
              targetHeight: 90,
              mimeType: 'image/png',
            }),
          );
          const c = new OffscreenCanvas(160, 90).getContext('2d');
          c.drawImage(b, 0, 0);
          const d = c.getImageData(0, 0, 160, 90).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 4) {
            s += d[i];
          }
          return s / (d.length / 4);
        },
        (f + 0.5) / 24,
      );
    assert.ok((await look(100)) > 80);
    assert.ok((await look(170)) < 2, 'the leader ends in black');
    assert.ok((await look(2500)) > 8, 'the film');
    await ev(() => {
      B.setPlaybackTime(S.getCurrentPage(), 8.6);
      B.setPlaying(S.getCurrentPage(), true);
    });
    await p_.waitForTimeout(3000);
    const [t, l, err] = await ev(() => {
      const p = S.getCurrentPage();
      const v = [
        B.getPlaybackTime(p),
        Math.max(...editor.engine.runtime.soundLevel(p)),
        editor.engine.runtime.lastError,
      ];
      B.setPlaying(p, false);
      return v;
    });
    assert.ok(t > 9.2, String(t));
    assert.equal(err, null);
    void l;
    await ev(() => {
      B.setPlaybackTime(S.getCurrentPage(), 97.2);
      B.setPlaying(S.getCurrentPage(), true);
    });
    await p_.waitForTimeout(900);
    const heard = [];
    for (let i = 0; i < 8; i++) {
      heard.push(await ev(() => Math.max(...editor.engine.runtime.soundLevel(S.getCurrentPage()))));
      await p_.waitForTimeout(120);
    }
    await ev(() => B.setPlaying(S.getCurrentPage(), false));
    assert.ok(
      heard.filter((v) => v > 0.01).length >= 7,
      `from the middle, without holes: ${heard.map((v) => v.toFixed(2))}`,
    );
    await p_.waitForTimeout(500);
    await shot('reel-playing');
  });
}
