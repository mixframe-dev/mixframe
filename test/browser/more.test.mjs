/** Paste attributes with keys and mouse, and the API calls that need a real browser. */
import assert from 'node:assert/strict';

export async function more({ test, open, ev, shot, page: P }) {
  const wait = (ms = 250) => P().waitForTimeout(ms);
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const svg = (color) =>
    `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${color}"/></svg>`)}`;
  const put = () =>
    ev(
      async (uris) => {
        for (const t of B.getChildren(E.page())) {
          B.destroy(t);
        }
        globalThis.clips = [];
        for (const [i, uri] of uris.entries()) {
          clips.push(
            await editor.commands.run('clip.media', {
              uri,
              kind: 'image',
              start: i * 3,
              duration: 3,
              width: 1920,
              height: 1080,
            }),
          );
        }
        engine.editor.addUndoStep();
      },
      [svg('#ff0000'), svg('#0000ff'), svg('#00ff00')],
    );
  const pixel = (o) =>
    ev(async (o) => {
      const b = await createImageBitmap(
        await B.export(E.page(), { mimeType: 'image/png', targetHeight: 270, ...o }),
      );
      const c = new OffscreenCanvas(b.width, b.height);
      const g = c.getContext('2d');
      g.drawImage(b, 0, 0);
      return [...g.getImageData(b.width >> 1, b.height >> 1, 1, 1).data];
    }, o);
  const at = async (i) =>
    P()
      .locator('.timeline .clip')
      .nth(2 - i);

  await test('more: paste attributes from the keyboard, with a choice', async () => {
    await open('?empty&ui=default');
    await put();
    await ev(async () => {
      B.setOpacity(clips[0], 0.5);
      B.setRotation(clips[0], 0.3);
      await editor.commands.run('clip.effect', {
        clip: clips[0],
        effect: 'gaussian-blur',
        properties: { blurriness: 40 },
      });
      engine.editor.addUndoStep();
    });
    await wait();
    await (await at(0)).click();
    await P().keyboard.press(`${mod}+c`);
    await (await at(1)).click();
    await (await at(2)).click({ modifiers: ['Shift'] });
    await P().keyboard.press(`${mod}+Alt+v`);
    const w = P().locator('.attributes');
    await w.waitFor();
    await wait();
    await shot('paste-attributes');
    assert.equal(await w.locator('[data-attribute=sound]').isDisabled(), true, 'pictures have no sound');
    await w.locator('[data-attribute=motion]').uncheck();
    await w.getByRole('button', { name: 'Paste', exact: true }).click();
    await wait();
    assert.deepEqual(
      await ev(() => clips.map((c) => [B.getOpacity(c), B.getRotation(c), B.getEffects(c).length])),
      [
        [0.5, 0.3, 1],
        [0.5, 0, 1],
        [0.5, 0, 1],
      ],
    );
    assert.equal(await w.count(), 0);
    await P().keyboard.press(`${mod}+z`);
    await wait();
    assert.deepEqual(
      await ev(() => clips.map((c) => B.getEffects(c).length)),
      [1, 0, 0],
      'one undo takes it all back',
    );
    // It remembers the choice; Escape leaves everything alone.
    await P().keyboard.press(`${mod}+Alt+v`);
    await w.waitFor();
    assert.equal(await w.locator('[data-attribute=motion]').isChecked(), false);
    await P().keyboard.press('Escape');
    await wait();
    assert.equal(await w.count(), 0);
    assert.deepEqual(await ev(() => clips.map((c) => B.getEffects(c).length)), [1, 0, 0]);
  });
  await test('more: paste attributes from the right-click menu', async () => {
    await open('?empty&ui=default');
    await put();
    await ev(() => {
      E.copy([clips[0]]);
      B.setOpacity(clips[0], 0.5);
      E.copy([clips[0]]);
    });
    await (await at(1)).click({ button: 'right' });
    await P().getByRole('menuitem', { name: 'Paste attributes' }).click();
    await P().locator('.attributes').waitFor();
    await P().keyboard.press('Enter');
    await wait();
    assert.equal(await ev(() => B.getOpacity(clips[1])), 0.5);
  });
  await test('more: a clip left out of exports shows while editing and is missing from the file', async () => {
    await open('?empty&ui=default');
    await put();
    await ev(() => {
      const t = E.newTrack();
      B.appendChild(t, clips[1]);
      E.startAt(clips[1], 0);
    });
    assert.deepEqual(await pixel({ time: 1 }), [0, 0, 255, 255]);
    await ev(() => B.setIncludedInExport(clips[1], false));
    assert.deepEqual(await pixel({ time: 1 }), [255, 0, 0, 255]);
    assert.equal(await ev(() => B.isVisible(clips[1])), true);
    await wait(500);
    await shot('left-out');
  });
  await test('more: blocks saved with their files inside open without the originals', async () => {
    await open('?empty&ui=default');
    await put();
    const got = await ev(async () => {
      const b = await (await fetch(B.getString(B.getFill(clips[0]), 'fill/image/imageFileURI'))).blob();
      const u = URL.createObjectURL(b);
      B.setString(B.getFill(clips[0]), 'fill/image/imageFileURI', u);
      const saved = await B.saveToArchive([clips[0]]);
      B.destroy(clips[0]);
      await new Promise((r) => setTimeout(r, 500));
      const [id] = await B.loadFromArchiveURL(URL.createObjectURL(saved));
      B.appendChild(E.newTrack(), id);
      E.startAt(id, 0);
      return B.getString(B.getFill(id), 'fill/image/imageFileURI').slice(0, 10);
    });
    assert.equal(got, 'data:image');
    assert.deepEqual(await pixel({ time: 1 }), [255, 0, 0, 255]);
  });
  await test('more: colors in a picture, thumbnails, buffers and what the browser can do', async () => {
    await open('?empty&ui=default');
    await put();
    const r = await ev(async () => {
      const D = engine.editor;
      engine.block.setPlaybackTime(E.page(), 4);
      const [c] = await B.getDominantColors(clips[1]);
      const t = await createImageBitmap(await B.generateThumbnailAtTimeOffset(90, 1));
      await D.checkCapabilities();
      const u = D.createBuffer();
      D.setBufferData(
        u,
        0,
        new Uint8Array(
          await (
            await B.export(E.page(), { mimeType: 'image/png', time: 7, targetHeight: 90 })
          ).arrayBuffer(),
        ),
      );
      const id = await editor.commands.run('clip.media', {
        uri: u,
        kind: 'image',
        start: 20,
        duration: 2,
        width: 1920,
        height: 1080,
      });
      const chunks = [];
      await B.exportToStream(
        E.page(),
        new WritableStream({
          write(x) {
            chunks.push(x.length);
          },
        }),
        { mimeType: 'image/png' },
      );
      return {
        c,
        t: [t.width, t.height],
        vp9: D.getCapabilityState('vp9Decode'),
        max: D.getMaxExportSize(),
        support: await D.checkFileSupport(B.getString(B.getFill(clips[0]), 'fill/image/imageFileURI')),
        id,
        bytes: chunks.reduce((a, b) => a + b, 0),
      };
    });
    assert.ok(r.c.b > 0.95 && r.c.r < 0.05 && r.c.weight > 0.95, JSON.stringify(r.c));
    assert.deepEqual(r.t, [160, 90]);
    assert.equal(r.vp9, 'supported');
    assert.ok(r.max >= 4096);
    assert.deepEqual(r.support.uses, ['image']);
    assert.ok(r.bytes > 100);
    assert.deepEqual(
      (await pixel({ time: 21 })).map((v) => Math.round(v / 255)),
      [0, 1, 0, 1],
      'a picture made in the page',
    );
  });
  await test('more: an asset can be stopped on its way in', async () => {
    await open('?empty&ui=default');
    await put();
    assert.equal(
      await ev(async (uri) => {
        engine.asset.addLocalSource('x');
        engine.asset.addAssetToSource('x', {
          id: 'p',
          meta: { uri, width: 640, height: 360, blockType: 'graphic', fillType: 'fill/image' },
        });
        const n = B.findByType('graphic').length;
        const off = engine.asset.registerApplyMiddleware(async () => undefined);
        await engine.asset.apply('x', { id: 'p', meta: { uri, width: 640, height: 360 } });
        const a = B.findByType('graphic').length - n;
        off();
        await engine.asset.apply('x', { id: 'p', meta: { uri, width: 640, height: 360 } });
        return `${a} ${B.findByType('graphic').length - n}`;
      }, svg('#fff')),
      '0 1',
    );
  });
}
