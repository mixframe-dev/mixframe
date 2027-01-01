/** The launch screen, and projects that outlive a reload: in the browser, in a folder and in a bucket. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
import http from 'node:http';
import { s3Signer } from '../../src/server/s3.ts';

/** A bucket with just enough of S3 in it. S3_SERVER points the test at a real one. */
async function bucket() {
  const kept = new Map();
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': '*',
    'access-control-allow-headers': '*',
  };
  const asked = [];
  const sign = (endpoint) =>
    s3Signer({
      bucket: 'films',
      endpoint,
      accessKeyId: 'S3RVER',
      secretAccessKey: 'S3RVER',
      authorize: () => 'ada',
    });
  const server = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x');
    const parts = [];
    for await (const c of q) {
      parts.push(c);
    }
    const body = Buffer.concat(parts);
    if (q.method === 'OPTIONS') {
      r.writeHead(204, cors).end();
      return;
    }
    if (u.pathname === '/sign') {
      const a = await sign(process.env.S3_SERVER ?? `http://127.0.0.1:${server.address().port}`)(
        new Request('http://x/sign', { method: 'POST', body }),
      );
      r.writeHead(a.status, { ...cors, 'content-type': 'application/json' }).end(await a.text());
      return;
    }
    asked.push(q.method);
    if (!u.searchParams.get('X-Amz-Signature')) {
      r.writeHead(403, cors).end();
      return;
    }
    const key = decodeURIComponent(u.pathname).replace(/^\/films\//, '');
    if (u.searchParams.get('list-type')) {
      r.writeHead(200, { ...cors, 'content-type': 'application/xml' }).end(
        `<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${[
          ...kept.keys(),
        ]
          .filter((k) => k.startsWith(u.searchParams.get('prefix')))
          .map((k) => `<Contents><Key>${k}</Key></Contents>`)
          .join('')}</ListBucketResult>`,
      );
      return;
    }
    if (q.method === 'PUT') {
      kept.set(key, { body, type: q.headers['content-type'] });
      r.writeHead(200, cors).end();
      return;
    }
    if (q.method === 'DELETE') {
      kept.delete(key);
      r.writeHead(204, cors).end();
      return;
    }
    const f = kept.get(key);
    if (!f) {
      r.writeHead(404, cors).end();
      return;
    }
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? '');
    const a = m ? +m[1] : 0;
    const z = m && m[2] ? Math.min(+m[2], f.body.length - 1) : f.body.length - 1;
    r.writeHead(m ? 206 : 200, {
      ...cors,
      'content-type': f.type ?? 'application/octet-stream',
      'access-control-expose-headers': '*',
      ...(m ? { 'content-range': `bytes ${a}-${z}/${f.body.length}` } : {}),
    }).end(f.body.subarray(a, z + 1));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { kept, asked, sign: `http://127.0.0.1:${server.address().port}/sign`, close: () => server.close() };
}
export async function home({ test, open, ev, shot, page }) {
  const P = () => page();
  const $ = (s) => P().locator(s);
  const wait = (ms) => P().waitForTimeout(ms);
  const movie = new URL('./page/public/surf.mp4', import.meta.url).pathname;
  const other = new URL('./page/public/tide.mp4', import.meta.url).pathname;
  const ready = async () => {
    await P().waitForFunction(() => window.editor?.home?.state.ready && !editor.home.state.busy, null, {
      timeout: 30000,
    });
    await ev(() => {
      window.B = editor.engine.block;
      window.E = editor.edits;
      window.engine = editor.engine;
    });
    await wait(300);
  };
  const again = async () => {
    await P().reload();
    await ready();
  };
  const state = () =>
    ev(() => ({
      open: editor.home.state.open,
      name: editor.project.state.name,
      status: editor.project.state.status,
      id: editor.project.state.id,
    }));
  const saved = () =>
    P().waitForFunction(
      () =>
        editor.project.state.status === 'saved' &&
        editor.project.state.id !== null &&
        !editor.project.unsaved,
      null,
      { timeout: 15000 },
    );
  /** Through the window: the name it offers, unless told otherwise. */
  const fresh = async (fill) => {
    await $('[data-id="launch-new"]').click();
    await fill?.();
    await $('.frame-window [data-id="apply"]').click();
    await P().waitForFunction(() => !editor.home.state.open && !editor.home.state.busy);
    await wait(400);
  };
  /** Brings in two films, one of them onto the timeline. */
  const work = async () => {
    await P().keyboard.press('Escape');
    const c = P().waitForEvent('filechooser');
    await $('[data-id="import"]').first().click();
    await (await c).setFiles([movie, other]);
    await ev(async () => {
      for (
        let i = 0;
        i < 100 &&
        (await engine.asset.findAssets('ly.img.video.upload', { page: 0, perPage: 9 })).assets.length < 2;
        i++
      ) {
        await new Promise((r) => setTimeout(r, 100));
      }
    });
    await ev(async () => {
      const a = (await engine.asset.findAssets('ly.img.video.upload', { page: 0, perPage: 9 })).assets.find(
        (x) => /surf/.test(x.meta.uri),
      );
      await editor.commands.run('clip.media', { uri: a.meta.uri, kind: 'video', start: 0 });
      await editor.project.rename('Night swim');
    });
    await saved();
  };
  /** What there is after a reload: names in the media list, and whether the picture and the sound still come from the kept file. */
  const there = () =>
    ev(async () => {
      const p = E.page();
      const b = await createImageBitmap(
        await B.export(p, { time: 2, mimeType: 'image/png', targetWidth: 64, targetHeight: 36 }),
      );
      const c = new OffscreenCanvas(64, 36).getContext('2d');
      c.drawImage(b, 0, 0);
      const wav = await B.exportAudio(p, { timeOffset: 1, duration: 1 });
      const d = (
        await new OfflineAudioContext(1, 48, 48000).decodeAudioData(await wav.arrayBuffer())
      ).getChannelData(0);
      return {
        items: [...editor.root.shadowRoot.querySelectorAll('[data-item] .name')]
          .map((x) => x.textContent.trim())
          .filter((x) => !/^Sequence/.test(x)),
        seen: c.getImageData(0, 0, 64, 36).data.some((v, i) => i % 4 < 3 && v > 40),
        heard: d.some((v) => Math.abs(v) > 0.01),
        offline: E.interchange.media.list().some((e) => e.offline),
      };
    });
  const whole = { items: ['surf.mp4', 'tide.mp4'], seen: true, heard: true, offline: false };

  await test('launch: starts on a screen with examples, places and interfaces, and remembers the interface', async () => {
    await open('?home');
    await ready();
    assert.ok((await state()).open);
    await shot('launch');
    assert.deepEqual(await ev(() => editor.home.state.shelves.map((s) => s.place.id)), ['browser', 'folder']);
    await $('[data-level="advanced"]').click();
    assert.equal(await ev(() => editor.ui.getPreset()), 'advanced');
    await again();
    assert.equal(await ev(() => editor.ui.getPreset()), 'advanced');
    assert.ok((await state()).open, 'nothing was opened, so it starts here again');
    await $('[data-starter="sprite-fright"]').click();
    await P().waitForFunction(() => !editor.home.state.open);
    assert.equal((await state()).name, 'Sprite Fright');
    await wait(3000);
    assert.equal((await state()).id, null, 'looking around keeps nothing');
    await again();
    assert.equal((await state()).name, 'Sprite Fright');
    assert.equal((await state()).open, false);
    await ev(() => {
      B.setName(B.findByName('Academy leader')[0], 'Mine');
      engine.editor.addUndoStep();
    });
    await saved();
    await again();
    assert.equal(await ev(() => B.findByName('Mine').length), 1, 'the first edit made it a project');
  });
  await test('launch: work in the browser survives a reload, media included', async () => {
    await open('?home');
    await ready();
    await fresh();
    await work();
    const { id } = await state();
    await again();
    await wait(800);
    assert.deepEqual(await state(), { open: false, name: 'Night swim', status: 'saved', id });
    assert.deepEqual(await there(), whole);
    await ev(() => editor.actions.run('project.home'));
    await wait(800);
    assert.equal(await $('[data-project]').count(), 1);
    assert.ok(await $('[data-project] img').count(), 'with a picture');
    await shot('launch-recent');
    await again();
    assert.ok((await state()).open, 'left on purpose, so a reload stays here');
    await $('[data-project] .open').click();
    await P().waitForFunction(() => !editor.home.state.open);
    assert.equal((await state()).name, 'Night swim');
    // A new one starts clean and gets another name.
    await ev(() => editor.home.begin());
    await P().keyboard.press('Escape');
    await wait(1500);
    assert.deepEqual(
      await ev(() => [
        E.cuts.tracks().flatMap((t) => E.cuts.clips(t)).length,
        editor.root.shadowRoot.querySelectorAll('[data-item]').length,
      ]),
      [0, 0],
    );
    await ev(() => editor.actions.run('project.home'));
    await wait(500);
    await $('[data-project]').hover();
    await $('[data-project] .more').click();
    await $('.menu [data-id="rename"]').click();
    await P().keyboard.type('Day swim');
    await P().keyboard.press('Enter');
    await P().waitForFunction(() => editor.home.here.projects[0]?.name === 'Day swim');
    await $('[data-id="view-list"]').click();
    assert.match(await $('[data-project]').innerText(), /Day swim/);
    await shot('launch-list');
    await $('[data-id="view-grid"]').click();
    await $('[data-project] .more').click();
    await $('.menu [data-id="delete"]').click();
    await $('.dialog .button, [role="dialog"] .button, [role="alertdialog"] .button')
      .filter({ hasText: 'Delete' })
      .click();
    await wait(600);
    assert.equal(await $('[data-project]').count(), 0);
    assert.equal(
      await ev(
        () =>
          new Promise((ok) => {
            const r = indexedDB.open('nle-projects');
            r.onsuccess = () => {
              const c = r.result.transaction('media').objectStore('media').count();
              c.onsuccess = () => ok(c.result);
            };
          }),
      ),
      0,
      'its media went too',
    );
  });
  await test('launch: a new project is asked for its name, place and frame before it is made', async () => {
    await open('?home');
    await ready();
    await $('[data-id="launch-new"]').click();
    await $('.frame-window [data-id="name"]').fill('Trailer');
    await shot('launch-new');
    await P().keyboard.press('Escape');
    await wait(300);
    assert.ok((await state()).open, 'changing your mind leaves you where you were');
    await fresh(async () => {
      await $('.frame-window [data-id="name"]').fill('Trailer');
      await $('[data-shape="9:16"]').click();
      await $('.frame-window [data-id="rate"]').selectOption('24');
    });
    const made = () =>
      ev(() => [
        editor.project.state.name,
        B.getWidth(E.page()),
        B.getHeight(E.page()),
        B.getFloat(engine.scene.get(), 'scene/frameRate'),
        engine.editor.canUndo(),
      ]);
    assert.deepEqual(await made(), ['Trailer', 1080, 1920, 24, false]);
    await again();
    assert.deepEqual(await made(), ['Trailer', 1080, 1920, 24, false], 'kept from the start');
    // Films dropped on the screen start a project with them in it.
    await ev(() => editor.actions.run('project.home'));
    await wait(500);
    await ev(async () => {
      const d = new DataTransfer();
      d.items.add(new File([await (await fetch('surf.mp4')).blob()], 'surf.mp4', { type: 'video/mp4' }));
      editor.root.shadowRoot
        .querySelector('.launch')
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d }));
    });
    await P().waitForFunction(
      () => !editor.home.state.open && E.cuts.tracks().flatMap((t) => E.cuts.clips(t)).length > 0,
      null,
      { timeout: 15000 },
    );
  });
  await test('launch: a folder holds each project as plain files, and asks before it is used', async () => {
    await open('?home');
    await ready();
    await ev(() => {
      window.picks = 0;
      window.showDirectoryPicker = async () => {
        picks++;
        return (await navigator.storage.getDirectory()).getDirectoryHandle('Films', { create: true });
      };
    });
    await $('[data-place="folder"]').click();
    await wait(500);
    assert.deepEqual(await ev(() => [picks, editor.home.here.place.id, editor.home.here.where]), [
      1,
      'folder',
      'Films',
    ]);
    await fresh();
    await work();
    const files = () =>
      ev(async () => {
        const out = [];
        const walk = async (d, at) => {
          for await (const [n, h] of d.entries()) {
            if (h.kind === 'directory') {
              await walk(h, `${at}${n}/`);
            } else {
              out.push(at + n.replace(/-\w{6}\./, '.'));
            }
          }
        };
        await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Films'), '');
        return out.sort();
      });
    assert.deepEqual(
      (await files()).filter((f) => !/picture/.test(f)),
      ['Untitled/media/surf.mp4', 'Untitled/media/tide.mp4', 'Untitled/project.json'],
    );
    await again();
    await wait(800);
    assert.equal((await state()).name, 'Night swim');
    assert.deepEqual(await there(), whole);
  });
  await test('launch: projects live in a bucket through signed addresses, and move there from the browser', async () => {
    const s3 = await bucket();
    try {
      await open(`?home&s3=${encodeURIComponent(s3.sign)}`);
      await ready();
      assert.deepEqual(await ev(() => editor.home.state.shelves.map((s) => s.place.id)), [
        'browser',
        'folder',
        's3',
      ]);
      await fresh();
      await work();
      await ev(() => editor.home.copyTo(editor.home.state.shelves[2]));
      await P().waitForFunction(() => editor.home.state.at === 's3');
      await ev(() => {
        B.setName(E.cuts.clips(E.cuts.tracks()[0])[0], 'In the cloud');
        engine.editor.addUndoStep();
      });
      await saved();
      await again();
      await wait(1000);
      assert.equal(await ev(() => editor.home.state.at), 's3');
      assert.equal(await ev(() => B.findByName('In the cloud').length), 1);
      assert.deepEqual(await there(), whole);
      if (!process.env.S3_SERVER) {
        assert.ok(
          [...s3.kept.keys()].every((k) => k.startsWith('ada/')) && s3.kept.size >= 4,
          [...s3.kept.keys()].join(),
        );
      }
      await ev(() => editor.actions.run('project.home'));
      await wait(1200);
      assert.equal(await $('[data-project]').count(), 2, 'one here, one there');
      await ev(async () => {
        const s = editor.home.state.shelves[2];
        await s.place.remove(s.projects[0].id);
      });
      assert.equal(await ev(async () => (await editor.home.state.shelves[2].place.list()).length), 0);
    } finally {
      s3.close();
    }
  });
  await test('launch: two windows on one project don’t overwrite each other', async () => {
    await open('?home');
    await ready();
    await fresh();
    await work();
    const code = await ev(async () => {
      const { place } = editor.home.here;
      const { id } = editor.project.state;
      const a = await place.load(id);
      await place.save({ id, name: a.name, scene: a.scene, version: a.version });
      try {
        await place.save({ id, name: a.name, scene: a.scene, version: a.version });
        return 'saved';
      } catch (e) {
        return e.code;
      }
    });
    assert.equal(code, 'conflict');
    await ev(() => {
      B.setName(E.cuts.clips(E.cuts.tracks()[0])[0], 'Later');
      engine.editor.addUndoStep();
    });
    await P().waitForFunction(() => editor.project.state.status === 'conflict', null, { timeout: 8000 });
  });
  await test('launch: shows no place that doesn’t work here', async () => {
    await open('?home');
    await P().addInitScript(() => {
      delete window.showDirectoryPicker;
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new DOMException('no', 'SecurityError');
        },
      });
    });
    await again();
    assert.equal(await ev(() => editor.home.state.shelves.length), 0);
    assert.match(await $('[data-id="unkept"]').innerText(), /can’t be kept/);
    await fresh();
    assert.equal((await state()).open, false);
  });
}
