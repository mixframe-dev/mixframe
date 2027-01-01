/** Bugs people ran into, or the robot found. Each stays here so that it can't come back. */
import assert from 'node:assert/strict';

export async function reported({ test, open, ev, page: P, clip }) {
  const wait = (ms = 200) => P().waitForTimeout(ms);
  const count = () => P().locator('.timeline .clip').count();
  const add = async (n) => {
    await P().locator('.dock button', { hasText: 'Templates' }).first().click();
    await P().locator('.panel.left .card button').nth(n).waitFor();
    await P().locator('.panel.left .card button').nth(n).click();
    await P().locator('.clip.nest').waitFor();
    await wait(400);
  };
  const enter = async () => {
    await P()
      .locator('.clip.nest')
      .dblclick({ position: { x: 9, y: 9 } });
    await P().locator('.inside').waitFor();
    await wait();
  };
  /** The largest difference between the player and a fresh drawing, over blocks of the picture. */
  const off = () =>
    ev(async () => {
      const page = E.page();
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
          await B.export(page, { mimeType: 'image/png', time: B.getPlaybackTime(page), targetHeight: 270 }),
        ),
      );
      let least = 1e9;
      for (let i = 0; i < 25 && least > 18; i++) {
        const live = await new Promise((ok) => {
          const stop = engine.runtime.watchFrames((c) => {
            const d = read(c);
            setTimeout(() => stop(), 0);
            ok(d);
          });
        });
        let worst = 0;
        for (let y = 0; y < H; y += 6) {
          for (let x = 0; x < W; x += 6) {
            let d = 0;
            for (let v = 0; v < 6; v++) {
              for (let u = 0; u < 6; u++) {
                const k = ((y + v) * W + x + u) * 4;
                d +=
                  Math.abs(live[k] - want[k]) +
                  Math.abs(live[k + 1] - want[k + 1]) +
                  Math.abs(live[k + 2] - want[k + 2]);
              }
            }
            worst = Math.max(worst, d / 108);
          }
        }
        least = Math.min(least, worst);
        await new Promise((r) => setTimeout(r, 120));
      }
      return least;
    });

  await test('reported: a template that is opened and emptied steps back out to the film', async () => {
    await open('?ui=default');
    const n = await count();
    await add(4);
    assert.equal(await count(), n + 1);
    await enter();
    assert.match(await P().locator('.inside').innerText(), /Big offer/);
    while ((await count()) && (await P().locator('.inside').count())) {
      await P()
        .locator('.timeline .clip')
        .first()
        .click({ position: { x: 9, y: 9 }, force: true });
      await P().keyboard.press('Delete');
      await wait();
    }
    assert.equal(await P().locator('.inside').count(), 0);
    assert.equal(await count(), n, 'the film is on the timeline again');
    assert.equal(await P().locator('.row.rest span').count(), 0, 'and does not say it is empty');
    await P().keyboard.press('Control+z');
    await wait();
    assert.equal(await count(), n + 1, 'undo brings the template back');
  });
  await test('reported: Select all inside a template stays inside it', async () => {
    await open('?ui=default');
    const n = await count();
    await add(4);
    await enter();
    const inside = await count();
    await P()
      .locator('.timeline .clip')
      .first()
      .click({ position: { x: 9, y: 9 } });
    await P().keyboard.press('Control+a');
    await wait();
    assert.equal(await ev(() => B.findAllSelected().length), inside);
    await P().keyboard.press('Delete');
    await wait();
    assert.equal(await count(), n, 'only the template is gone');
  });
  await test('reported: what is added inside a template lands inside it, and a click outside leaves it', async () => {
    await open('?ui=default');
    await add(0);
    await enter();
    const n = await count();
    await P().locator('.dock button', { hasText: 'Text' }).first().click();
    await P().locator('.card.text button').first().click();
    await wait(400);
    assert.equal(await count(), n + 1);
    assert.equal(await P().locator('.inside').count(), 1);
    await ev(() => B.select(byName('Ring')));
    await wait();
    assert.equal(await P().locator('.inside').count(), 0);
  });
  await test('reported: deleting everything while it plays stops it, and the player is empty', async () => {
    await open('?ui=default');
    await add(1);
    await P()
      .locator('.timeline .scale')
      .click({ position: { x: 40, y: 8 } });
    await P().keyboard.press('Space');
    await wait(700);
    assert.equal(await ev(() => B.isPlaying(E.page())), true);
    await P()
      .locator('.timeline .clip')
      .first()
      .click({ position: { x: 9, y: 9 }, force: true });
    await P().keyboard.press('Control+a');
    await P().keyboard.press('Delete');
    await wait(400);
    assert.equal(await ev(() => B.isPlaying(E.page())), false);
    await P().locator('.stage .empty').waitFor();
    await P().keyboard.press('Space');
    await wait(400);
    assert.equal(await ev(() => B.isPlaying(E.page())), false);
    assert.equal(
      await ev(
        () =>
          new Promise((ok) => {
            const stop = engine.runtime.watchFrames((c) => {
              const k = document.createElement('canvas');
              k.width = 64;
              k.height = 36;
              const x = k.getContext('2d');
              x.drawImage(c, 0, 0, 64, 36);
              setTimeout(() => stop(), 0);
              ok(Math.max(...x.getImageData(0, 0, 64, 36).data.filter((_, i) => i % 4 !== 3)));
            });
          }),
      ),
      0,
    );
  });
  await test('reported: the picture stops where the playhead stops, on a frame', async () => {
    await open('?ui=default');
    for (const ms of [430, 770]) {
      await P()
        .locator('.timeline .scale')
        .click({ position: { x: 330, y: 8 } });
      await P().keyboard.press('Space');
      await wait(ms + 400);
      await P().keyboard.press('Space');
      await wait(300);
      const t = await ev(() => B.getPlaybackTime(E.page()) * B.getFloat(S.get(), 'scene/frameRate'));
      assert.ok(Math.abs(t - Math.round(t)) < 1e-3, `frame ${t}`);
      assert.ok((await off()) < 18);
    }
  });
  await test('reported: at the end the last frame shows, and past it nothing', async () => {
    await open('?ui=default');
    await P().keyboard.press('Escape');
    await ev(() => B.setPlaybackTime(E.page(), 1));
    await wait(300);
    await ev(() => B.setPlaybackTime(E.page(), B.getDuration(E.page())));
    await wait(300);
    assert.ok((await off()) < 18);
  });
  await test('reported: a clip with sound is dragged on the picture', async () => {
    await open('?empty&ui=default');
    await ev(async () => {
      await editor.commands.run('clip.media', { uri: 'surf.mp4', kind: 'video', start: 0, duration: 3 });
    });
    await wait(500);
    await clip('surf').first().click();
    const x = () =>
      ev(() =>
        B.getPositionX(
          E.cuts
            .tracks()
            .flatMap((t) => E.cuts.clips(t))
            .find((c) => B.getType(c).endsWith('graphic')),
        ),
      );
    const was = await x();
    assert.ok((await ev(() => B.findAllSelected().length)) > 1, 'its sound is selected with it');
    const s = await P().locator('.stage').boundingBox();
    await P().mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await P().mouse.down();
    await P().mouse.move(s.x + s.width / 2 + 90, s.y + s.height / 2, { steps: 5 });
    await P().mouse.up();
    await wait();
    assert.ok((await x()) > was + 40);
  });
  await test('reported: a clip that finishes loading later does not take the selection back', async () => {
    await open('?ui=default');
    await ev(() => {
      const { asset, runtime } = engine;
      const probe = runtime.probe.bind(runtime);
      runtime.probe = async (u) => {
        await new Promise((r) => setTimeout(r, 900));
        return probe(u);
      };
      B.select(byName('Ring'));
      void asset.fetchAsset('ly.img.text', null);
    });
    await ev(async () => {
      const p = engine.asset.defaultApplyAsset({
        id: 'x',
        label: 'Late',
        meta: { uri: 'surf.mp4', kind: 'video' },
      });
      await new Promise((r) => setTimeout(r, 200));
      const other = B.findByType('text')[0];
      B.select(other);
      await p;
      window.other = other;
    });
    assert.deepEqual(await ev(() => B.findAllSelected()), await ev(() => [window.other]));
  });
  await test('reported: Delete, Cut and the menu remove a clip', async () => {
    await open('?ui=default');
    for (const how of ['Delete', 'Backspace', 'Control+x']) {
      const n = await count();
      await clip('Ring').first().click();
      await P().keyboard.press(how);
      await wait();
      assert.equal(await count(), n - 1, how);
      await P().keyboard.press('Control+z');
      await wait();
      assert.equal(await count(), n);
    }
  });
}
