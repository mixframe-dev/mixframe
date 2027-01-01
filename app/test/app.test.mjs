/** Runs the real app on Linux: uses footage where it lies, saves, exports, closes and opens again. Build it first: `npx tauri build --debug --no-bundle`. */
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { drive, until } from './driver.mjs';

const here = import.meta.dirname;
const APP = process.env.EDITOR_APP ?? path.join(here, '../src-tauri/target/debug/editor-app');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'editor-app-'));
const HOME = path.join(root, 'Projects');
const clip = path.join(root, 'Card 1', 'Shot é 1.mp4');
const id = path.join(HOME, 'My film', 'My film.mixframe');
const shots = path.join(here, '../out');
await fs.mkdir(path.dirname(clip), { recursive: true });
await fs.mkdir(shots, { recursive: true });
await fs.copyFile(new URL('../../demo/public/sprite-fright-1-light.mp4', import.meta.url), clip);
let d;
const start = async (...args) => {
  d = await drive(APP, { EDITOR_DATA: path.join(root, 'data'), EDITOR_HOME: HOME }, args);
  await until(() => d.run(() => !!window.suite), 'the app');
};
/** From the front page into an editor. */
const enter = (id) => d.run((id) => suite.open(id).then(() => true), id);
const exists = (p) =>
  fs.access(p).then(
    () => true,
    () => false,
  );
after(async () => {
  await d?.stop();
  await fs.rm(root, { recursive: true, force: true });
});

test('the page reaches its own files and nothing else', async () => {
  await start();
  assert.deepEqual(await d.run(() => [suite.state.app, suite.apps.map((a) => a.id)]), [
    null,
    ['video', 'image'],
  ]);
  await new Promise((r) => setTimeout(r, 800));
  await fs.writeFile(path.join(shots, 'front.png'), await d.picture());
  await enter('video');
  const r = await d.run(async () => {
    document.body.append(Object.assign(document.createElement('script'), { textContent: 'window.evil = 1' }));
    const disk = editor.engine.editor.getAbsoluteURI('file:///etc/passwd');
    return {
      evil: window.evil ?? 'no',
      passwd: await fetch(disk).then(
        (r) => (r.ok ? 'read' : 'refused'),
        () => 'refused',
      ),
      other: await window.__TAURI_INTERNALS__
        .invoke('plugin:opener|open_url', { url: 'https://example.com' })
        .then(
          () => 'ran',
          () => 'refused',
        ),
    };
  });
  assert.deepEqual(r, { evil: 'no', passwd: 'refused', other: 'refused' });
});
test('a project with footage that stays where it is', async () => {
  await d.run(() => editor.home.begin(undefined, { name: 'My film' }));
  await until(() => exists(id), 'the project file');
  // As saved on another day: the app lets the page read what the project names.
  const uri = pathToFileURL(clip).href;
  await d.run((uri) => {
    const { engine } = editor;
    const B = engine.block;
    const page = engine.scene.getCurrentPage();
    const v = B.create('graphic');
    const f = B.createFill('video');
    B.setShape(v, B.createShape('rect'));
    B.setString(f, 'fill/video/fileURI', uri);
    B.setFill(v, f);
    B.setWidth(v, B.getWidth(page));
    B.setHeight(v, B.getHeight(page));
    B.setDuration(v, 2);
    B.appendChild(page, v);
    B.setDuration(page, 2);
    engine.editor.addUndoStep();
    return editor.project.save(true);
  }, uri);
  const saved = JSON.parse(await fs.readFile(id, 'utf8'));
  assert.equal(saved.media[uri], '../../Card 1/Shot é 1.mp4');
  await d.run((id) => editor.home.open(editor.home.state.shelves[0], id), id);
  const seen = await d.run(async () => {
    const { engine } = editor;
    const B = engine.block;
    const f = B.getFill(B.findByType('graphic')[0]);
    await B.forceLoadAVResource(f);
    B.setTrimOffset(f, 40);
    engine.editor.addUndoStep();
    return [B.getState(f).type, B.getAVResourceTotalDuration(f) > 40];
  });
  assert.deepEqual(seen, ['Ready', true]);
  assert.deepEqual(
    (await fs.readdir(path.dirname(id))).filter((x) => x !== 'Backups'),
    ['My film.mixframe'],
    'nothing was copied',
  );
});
test('shows the footage', async () => {
  const colors = await until(async () => {
    const n = await d.run(async () => {
      const { engine } = editor;
      const b = await engine.block.export(engine.scene.getCurrentPage(), {
        mimeType: 'image/png',
        targetWidth: 64,
        targetHeight: 36,
        time: 1,
      });
      const i = await createImageBitmap(b);
      const c = Object.assign(document.createElement('canvas'), { width: 64, height: 36 }).getContext('2d');
      c.drawImage(i, 0, 0);
      return new Set(c.getImageData(0, 0, 64, 36).data).size;
    });
    return n > 20 && n;
  }, 'a picture');
  assert.ok(colors > 20);
  await d.run(() => {
    const { engine } = editor;
    engine.block.setPlaybackTime(engine.scene.getCurrentPage(), 1);
  });
  await new Promise((r) => setTimeout(r, 2500));
  await fs.writeFile(path.join(shots, 'editor.png'), await d.picture());
});
test('what is recorded or made goes beside the project', async () => {
  const [uri, status] = await d.run(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
    c.getContext('2d').fillRect(0, 0, 8, 8);
    const b = await new Promise((ok) => c.toBlob(ok));
    const a = await editor.utils.store(new File([b], 'made.png', { type: 'image/png' }));
    return [a.meta.uri, (await fetch(editor.engine.editor.getAbsoluteURI(a.meta.uri))).status];
  });
  assert.match(uri, /^project:made-/);
  assert.equal(status, 200);
  assert.equal((await fs.readdir(path.join(path.dirname(id), 'Media'))).length, 1);
});
test('an export is written to the disk while it is made', async () => {
  // The window that asks for a place can't be driven here, so the project's own folder stands in for the choice.
  const r = await d.run(async (id) => {
    const T = window.__TAURI_INTERNALS__;
    const key = await T.invoke('open_own', { id, name: 'Final.mp4' });
    let writes = 0;
    editor.config.exportTo = async () => ({
      stream: new WritableStream({
        async write({ data, position }) {
          writes++;
          await T.invoke('put', data, { headers: { key, at: String(position) } });
        },
        close: () => T.invoke('close', { key }),
      }),
      discard: () => T.invoke('discard', { key }),
    });
    const { blobs } = await editor.utils.export({
      mimeType: 'video/mp4',
      targetWidth: 320,
      targetHeight: 180,
    });
    return [blobs[0].size, writes];
  }, id);
  assert.equal(r[0], 0, 'nothing is held in memory');
  assert.ok(r[1] > 0);
  const b = await fs.readFile(path.join(path.dirname(id), 'Media', 'Final.mp4'));
  assert.ok(b.length > 5000);
  assert.equal(b.toString('latin1', 4, 8), 'ftyp');
});
test('closing saves the last change, and the project opens from its file', async () => {
  await d
    .run(() => {
      const { engine } = editor;
      engine.block.setName(engine.scene.getCurrentPage(), 'Last change');
      engine.editor.addUndoStep();
      void editor.project
        .flush()
        .then(() => window.__TAURI_INTERNALS__.invoke('leave', { exporting: false, failed: null }));
    })
    .catch(() => {});
  await until(async () => (await fs.readFile(id, 'utf8')).includes('Last change'), 'the last change');
  await d.stop();
  await start(id);
  const back = await until(
    () =>
      d.run(() => {
        const { project, engine } = editor ?? {};
        if (!engine) {
          return null;
        }
        const n = engine.block.findByType('graphic').length;
        return project.state.id && n ? [project.state.name, n] : null;
      }),
    'the project',
  );
  assert.deepEqual(back, ['My film', 1]);
  await d.run(() => editor.home.leave());
  await until(() => d.run(() => !!editor.root.shadowRoot.querySelector('.launch .item')), 'the list');
  await new Promise((r) => setTimeout(r, 800));
  await fs.writeFile(path.join(shots, 'projects.png'), await d.picture());
});
test('a picture is a project of the image editor, painting included, and opens there from its file', async () => {
  const card = path.join(HOME, 'My card', 'My card.mixframe');
  await d.run(() => suite.home());
  await enter('image');
  await until(() => d.run(() => !!editor.root.shadowRoot.querySelector('.launch h1')), 'its projects');
  assert.equal(
    await d.run(() => editor.home.state.shelves[0].projects.length),
    0,
    'films are not listed here',
  );
  await d.run(async () => {
    await editor.home.begin(undefined, { name: 'My card', width: 200, height: 200 });
    editor.brush.set({ size: 80, hardness: 1, color: { r: 0, g: 1, b: 0, a: 1 } });
    const s = editor.brush.stroke('brush');
    s.add([40, 100]);
    s.add([160, 100]);
    await s.end();
    await editor.project.save(true);
  });
  const text = await fs.readFile(card, 'utf8');
  assert.match(text, /^\{"format":1,"kind":"image"/);
  assert.ok(!text.includes('blob:'), 'what was painted is a file');
  assert.equal((await fs.readdir(path.join(path.dirname(card), 'Media'))).length, 1);
  await d.stop();
  await start(card);
  await until(
    () => d.run(() => suite.state.app === 'image' && editor.project.state.name === 'My card'),
    'the card',
  );
  const seen = await d.run(async () => {
    const { engine } = editor;
    const b = await engine.block.export(engine.scene.getCurrentPage(), { mimeType: 'image/png' });
    const c = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }).getContext('2d');
    c.drawImage(await createImageBitmap(b), 0, 0);
    return [...c.getImageData(100, 100, 1, 1).data];
  });
  assert.deepEqual(seen, [0, 255, 0, 255]);
  await new Promise((r) => setTimeout(r, 800));
  await fs.writeFile(path.join(shots, 'image.png'), await d.picture());
  await d.run(() => suite.home());
  assert.deepEqual(
    await until(
      () =>
        d.run(
          () =>
            suite.recents.state.list.length > 1 &&
            suite.recents.state.list.map((r) => `${r.app}: ${r.project.name}`),
        ),
      'both',
    ),
    ['image: My card', 'video: My film'],
  );
});
