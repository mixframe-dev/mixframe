/** Models, backends, plugins and outside agents, with stand-ins. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

export async function connected({ browser, url, test, watch, shots }) {
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  watch(page);
  const ev = (f, a) => page.evaluate(f, a);
  const shot = (n) => shots && page.screenshot({ path: `${shots}/${n}.png` });
  const fresh = async (query = '') => {
    await page.goto(
      `${url}?ui=advanced&side=design${/empty|sample/.test(query) ? '' : '&sample=launch'}${query.replace('?', '&')}`,
    );
    await page.waitForFunction('window.editor?.engine', null, { timeout: 60000 });
    await ev(() => {
      window.B = editor.engine.block;
      window.S = editor.engine.scene;
      window.byName = (n) => B.findByName(n)[0];
    });
    await page.waitForTimeout(700);
  };
  const panel = page.locator('.panel.left');
  const side = page.locator('.panel.right');
  const type = panel.locator('select').first();
  /** Another editor beside the demo's, with its own configuration. */
  const second = (body, arg) =>
    ev(
      `(async (arg) => { document.getElementById('second')?.remove(); const el = Object.assign(document.createElement('div'), { id: 'second' }); el.style.cssText = 'position:fixed;inset:0;z-index:9'; document.body.append(el); window.other?.dispose(); const make = async (config) => { const e = window.other = await sdk.Mixframe.create(el, config); await e.addDefaultAssetSources(); if (!config.project?.id) await e.createVideoScene(); e.project.settle(); return e; }; return (${body})(make, arg); })(${JSON.stringify(arg ?? null)})`,
    );

  await fresh();
  await test('generates an image from the panel as one undo step', async () => {
    await page.locator('.dock [data-id="generate"]').click();
    await type.selectOption('text-to-image');
    const go = panel.locator('[data-id="go"]');
    assert.ok(await go.isDisabled());
    await panel.locator('textarea').fill('A lighthouse at dusk');
    const before = await ev(() => B.findByType('graphic').length);
    await shot('generate');
    await go.click();
    await page.locator('.clip.working').waitFor();
    await shot('generating');
    await page.locator('.clip.working').waitFor({ state: 'detached', timeout: 15000 });
    const made = await ev(() => {
      const id = B.findAllSelected()[0];
      const f = B.getFill(id);
      return {
        type: B.getType(f),
        uri: B.getString(f, 'fill/image/imageFileURI'),
        n: B.findByType('graphic').length,
        p: editor.generator.provenance(id),
      };
    });
    assert.match(made.type, /image$/);
    assert.match(made.uri, /^blob:/);
    assert.equal(made.n, before + 1);
    assert.equal(made.p.input.prompt, 'A lighthouse at dusk');
    await page.waitForTimeout(400);
    await shot('generated');
    assert.equal(await panel.locator('.job.done').count(), 1);
    await ev(() => editor.engine.editor.undo());
    assert.equal(await ev(() => B.findByType('graphic').length), before);
    await ev(() => editor.engine.editor.redo());
    assert.match(await ev(() => B.getType(B.getFill(B.findByName('A lighthouse at dusk')[0]))), /image$/);
  });
  await test('changes a clip with a model, makes another version and puts the first one back', async () => {
    await ev(() => B.select(byName('A lighthouse at dusk')));
    const uri = () => ev(() => B.getString(B.getFill(B.findAllSelected()[0]), 'fill/image/imageFileURI'));
    const first = await uri();
    await side
      .locator('[data-id="offer"] select, select[aria-label="Change with a model"]')
      .selectOption('image-edit');
    await panel.locator('textarea').fill('Make it night');
    await panel.locator('[data-id="go"]').click();
    await page.waitForFunction(
      (u) =>
        editor.engine.block.getString(
          editor.engine.block.getFill(editor.engine.block.findAllSelected()[0]),
          'fill/image/imageFileURI',
        ) !== u,
      first,
      { timeout: 15000 },
    );
    const second_ = await uri();
    await side.locator('[data-id="again"]').click();
    await page.waitForFunction(
      (u) =>
        editor.engine.block.getString(
          editor.engine.block.getFill(editor.engine.block.findAllSelected()[0]),
          'fill/image/imageFileURI',
        ) !== u,
      second_,
      { timeout: 15000 },
    );
    await side.locator('[data-id="restore"]').click();
    assert.equal(await uri(), first);
  });
  await test('paints a mask over a picture', async () => {
    await type.selectOption('image-inpaint');
    // The pad takes the picture's shape once it has loaded, so measure it after that.
    await panel.locator('.pad img').evaluate((i) => i.decode());
    await page.waitForTimeout(250);
    const pad = panel.locator('.pad canvas');
    const b = await pad.boundingBox();
    await page.mouse.move(b.x + 40, b.y + 40);
    await page.mouse.down();
    await page.mouse.move(b.x + 120, b.y + 70, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    await shot('mask');
    const size = await ev(async () => {
      const v = editor.ui.getGlobalStateValue('nle.generate.values.image-inpaint.placeholder').mask;
      const i = await createImageBitmap(v.blob);
      const c = new OffscreenCanvas(i.width, i.height).getContext('2d');
      c.drawImage(i, 0, 0);
      const d = c.getImageData(0, 0, i.width, i.height).data;
      let on = 0;
      for (let k = 0; k < d.length; k += 4) {
        on += d[k] > 200;
      }
      return [i.width, i.height, on / (i.width * i.height)];
    });
    assert.deepEqual(size.slice(0, 2), [1280, 720]);
    assert.ok(size[2] > 0.03 && size[2] < 0.6, `painted ${size[2]}`);
  });
  await test('makes a video that plays and exports, and captions from speech', async () => {
    const r = await ev(async () => {
      S.create('Free', { page: { size: { width: 1280, height: 720 } } });
      const g = await editor.generator.start('text-to-video', { prompt: 'Waves', duration: 2 });
      const {
        clips: [v],
      } = await g.done;
      const f = B.getFill(v);
      const said = await (await editor.generator.start('speech-to-text', { audio: String(v) })).done;
      const music = await (
        await editor.generator.start('text-to-music', { prompt: 'Calm', duration: 2 }, { at: 0 })
      ).done;
      await new Promise((r) => setTimeout(r, 400));
      const blob = await B.exportVideo(S.getCurrentPage(), { targetWidth: 640, targetHeight: 360 });
      return {
        duration: B.getDuration(v),
        total: B.getDouble(f, 'fill/video/totalDuration'),
        captions: said.clips.length,
        first: B.getTimeOffset(said.clips[0]),
        music: B.getDuration(music.clips[0]),
        size: blob.size,
      };
    });
    assert.ok(
      Math.abs(r.duration - 2) < 0.1 &&
        r.captions >= 2 &&
        r.first === 0 &&
        Math.abs(r.music - 2) < 0.05 &&
        r.size > 20000,
      JSON.stringify(r),
    );
    await page.waitForTimeout(300);
    await shot('video-and-captions');
  });
  await test('draws lists, nested objects, choices of shape and named values', async () => {
    await fresh();
    await ev(() => B.select(B.findByType('graphic')[0]));
    await page.locator('.dock [data-id="generate"]').click();
    await type.selectOption('text-to-video');
    await panel.locator('[data-id="provider"] select').selectOption('storyboard');
    const at = (id) => panel.locator(`[data-id="${id}"]`);
    const go = at('go');
    const values = () =>
      ev(() => editor.ui.getGlobalStateValue('nle.generate.values.text-to-video.storyboard'));
    assert.ok(await go.isDisabled());
    assert.match(await go.getAttribute('title'), /Shot 1, Prompt is needed/);
    await at('field.shots.0.prompt').locator('input').fill('A door opens');
    assert.ok(!(await go.isDisabled()));
    await at('field.shots.add').click();
    await at('field.shots.1.prompt').locator('input').fill('She walks in');
    await at('field.shots.1.references.add').click();
    await at('field.shots.1.references.0').locator('button').first().click();
    await page.locator('.menu [data-id="frame"]').click();
    await at('field.shots.1.up').click();
    assert.deepEqual(
      (await values()).shots.map((s) => [s.prompt, s.references.length]),
      [
        ['She walks in', 1],
        ['A door opens', 0],
      ],
    );
    await at('field.shots.add').click();
    assert.ok(await go.isDisabled());
    await at('field.shots.2.remove').click();
    await at('field.camera').click();
    assert.deepEqual((await values()).camera, { move: 'Still', lens: 35 });
    await shot('nested');
    await at('field.look').locator('select').first().selectOption('1');
    assert.match(await go.getAttribute('title'), /Look, Picture is needed/);
    await at('field.look').locator('select').first().selectOption('0');
    assert.deepEqual((await values()).look, { kind: 'preset', name: 'Film' });
    await panel.locator('.fold', { hasText: 'More' }).click();
    await at('field.weights.add').click();
    const name = at('field.weights').locator('[aria-label="Name"]');
    await name.fill('motion');
    await name.press('Enter');
    const json = at('field.options').locator('textarea');
    await json.fill('{ "a": [1, ');
    assert.match(await go.getAttribute('title'), /valid JSON/);
    await json.fill('{ "a": [1, 2] }');
    assert.equal(await json.inputValue(), '{ "a": [1, 2] }');
    const v = await values();
    assert.deepEqual([v.weights, v.options], [{ motion: 0 }, { a: [1, 2] }]);
    await at('field.options').scrollIntoViewIfNeeded();
    await shot('nested-more');
    await go.click();
    await page.locator('.clip.working').waitFor();
    await page.locator('.clip.working').waitFor({ state: 'detached', timeout: 60000 });
    const made = await ev(() => {
      const id = B.findAllSelected()[0];
      return { d: B.getDuration(id), p: editor.generator.provenance(id).input };
    });
    assert.ok(Math.abs(made.d - 4) < 0.1);
    assert.equal(made.p.shots[0].references[0].mimeType, 'image/png');
  });
  await test('every stand-in keeps to the provider format', async () => {
    const bad = await ev(async () => {
      const out = [];
      for (const [t, p] of Object.entries(testing.mockProviders({ delay: 20 }))) {
        const r = await testing.checkProvider(t, p, {
          cancel: true,
          ...(t === 'text-to-video' || t === 'image-to-video'
            ? { input: { ...(await testing.sampleInput(sdk.modelType(t).inputs)), duration: 1 } }
            : {}),
        });
        for (const c of r.checks) {
          if (!c.ok) {
            out.push(`${t}: ${c.name} ${c.detail}`);
          }
        }
      }
      return out;
    });
    assert.deepEqual(bad, []);
  });
  await test('finds and runs commands from the keyboard', async () => {
    await fresh();
    await page.locator('.clip', { hasText: 'Ring' }).click();
    await page.keyboard.press('Control+Shift+p');
    const box = page.locator('.palette input');
    await box.fill('dupl');
    await shot('palette');
    const n = await ev(() => B.findByName('Ring').length);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    assert.equal(await ev(() => B.findByName('Ring').length), n + 1);
    assert.equal(await page.locator('.palette').count(), 0);
    await page.keyboard.press('Control+z');
    assert.equal(await ev(() => B.findByName('Ring').length), n);
  });
  await test('plugins add effects, transitions, panels, files and tools, and leave nothing behind', async () => {
    const r = await ev(async () => {
      const { definePlugin } = sdk;
      const out = {};
      const names = {
        commands: editor.commands.list().length,
        tools: editor.tools.tools.length,
        dock: editor.ui.getDockOrder().length,
        fx: (await editor.engine.asset.findAssets('ly.img.effect', { page: 0, perPage: 100 })).total,
      };
      const plugin = definePlugin({
        name: 'example',
        version: '1.0.0',
        permissions: ['document', 'commands', 'effects', 'files', 'ui', 'agent', 'providers', 'assets'],
        settings: { strength: { type: 'number', title: 'Strength', default: 0.5, minimum: 0, maximum: 1 } },
        setup(ctx) {
          ctx.effects.effect({
            id: 'swap',
            label: 'Swap red and blue',
            properties: { amount: { default: 1, min: 0, max: 1 }, tint: { r: 1, g: 1, b: 1, a: 1 } },
            glsl: 'vec4 c = source(uv); return vec4(mix(c.rgb, c.bgr, amount) * tint.rgb, c.a);',
          });
          ctx.effects.transition({
            id: 'drop',
            label: 'Drop',
            frame: ({ role, progress, height }) => (role === 'in' ? { y: (progress - 1) * height } : {}),
          });
          ctx.effects.animation({
            id: 'hop',
            label: 'Hop',
            properties: { height: 0.2 },
            frame: ({ progress, height, values }) => ({
              y: -Math.sin(progress * Math.PI) * height * values.height,
              opacity: progress,
            }),
          });
          ctx.commands.register({
            id: 'example.count',
            title: 'Count clips',
            params: {},
            run: () => ctx.engine.block.findByType('graphic').length,
          });
          ctx.files.importer({
            id: 'list',
            accept: ['.shots'],
            run: async (f) => {
              out.imported = await f.text();
            },
          });
          ctx.files.exporter({ id: 'txt', label: 'Shot list', run: () => new File(['x'], 'shots.txt') });
          ctx.ui.panel(
            'example.panel',
            ({ builder }) => builder.Text('t', { content: 'Hello from a plugin' }),
            { dock: { label: 'Example' } },
          );
          ctx.agent.tool({
            name: 'weather',
            description: 'x',
            parameters: { type: 'object', properties: {} },
            run: () => 'Sunny',
          });
          out.strength = ctx.settings.get('strength');
        },
      });
      await editor.addPlugin(plugin);
      out.count = await editor.commands.run('example.count');
      out.tool = (await editor.tools.call('weather', {}, { signal: new AbortController().signal }))[0].text;
      // A pure red card, seen through the effect, must come out blue.
      const pixel = async (t) => {
        const b = await createImageBitmap(
          await B.export(S.getCurrentPage(), { time: t, mimeType: 'image/png', targetWidth: 160 }),
        );
        const c = new OffscreenCanvas(b.width, b.height).getContext('2d');
        c.drawImage(b, 0, 0);
        return [...c.getImageData(b.width / 2, b.height / 2, 1, 1).data];
      };
      S.create('Free', { page: { size: { width: 1280, height: 720 } } });
      const id = await editor.commands.run('clip.shape', {
        shape: 'rect',
        width: 1280,
        height: 720,
        x: 0,
        y: 0,
        start: 0,
        duration: 2,
        color: { r: 1, g: 0, b: 0, a: 1 },
      });
      out.before = await pixel(0.5);
      const fx = await editor.commands.run('clip.effect', { clip: id, effect: 'swap' });
      out.after = await pixel(0.5);
      await editor.commands
        .run('clip.keyframes', {
          clip: id,
          property: 'effect/swap/amount',
          keyframes: [
            { time: 0, value: 0 },
            { time: 1, value: 1, easing: 'Linear' },
          ],
        })
        .catch((e) => {
          out.keyError = e.message;
        });
      out.early = await pixel(0);
      await editor.commands.run('clip.animate', { clip: id, slot: 'in', animation: 'hop', duration: 1 });
      const next = await editor.commands.run('clip.split', { clip: id, at: 1 });
      await editor.commands.run('clip.transition', { clip: id, transition: 'drop', duration: 0.5 });
      out.transition = B.getType(B.getTransition(id));
      out.saved = await S.saveToString();
      editor.ui.openPanel('example.panel');
      await new Promise((r) => setTimeout(r, 100));
      out.panel = editor.root.shadowRoot.querySelector('.panel.left').textContent;
      await editor.removePlugin('example');
      out.gone = (await pixel(0.5)).length === 4 && (await S.loadFromString(out.saved)) > 0; // Files that use it still open.
      delete out.saved;
      out.same =
        JSON.stringify(names) ===
          JSON.stringify({
            commands: editor.commands.list().length,
            tools: editor.tools.tools.length,
            dock: editor.ui.getDockOrder().length,
            fx: (await editor.engine.asset.findAssets('ly.img.effect', { page: 0, perPage: 100 })).total,
          }) &&
        !editor.importers.length &&
        !editor.exporters.length;
      const trying = async (o) => {
        try {
          await editor.addPlugin(definePlugin({ name: 'bad', version: '1', ...o }));
          return 'loaded';
        } catch (e) {
          return e.message;
        }
      };
      out.denied = await trying({ permissions: [], setup: (c) => c.commands });
      out.shader = await trying({
        permissions: ['effects'],
        setup: (c) => c.effects.effect({ id: 'oops', label: 'x', glsl: 'return nope(uv);' }),
      });
      return out;
    });
    assert.deepEqual(r.before, [255, 0, 0, 255]);
    assert.ok(r.after[2] > 250 && r.after[0] < 5, `after ${r.after}`);
    assert.ok(r.early[0] > 250 && r.early[2] < 5, `early ${r.early} ${r.keyError}`);
    assert.equal(r.strength, 0.5);
    assert.ok(r.count > 0);
    assert.equal(r.tool, 'Sunny');
    assert.match(r.transition, /drop$/);
    assert.match(r.panel, /Hello from a plugin/);
    assert.ok(r.gone && r.same, JSON.stringify(r));
    assert.match(r.denied, /list "commands"/);
    assert.match(r.shader, /does not compile.*nope/s);
  });
  await test('the starter plugin works', async () => {
    await fresh('?plugin');
    await page.waitForFunction(() => editor.getPlugins().length);
    await page.locator('.dock button', { hasText: 'Shots' }).click();
    await panel.locator('[data-id="name"]').click();
    assert.equal(await ev(() => B.findByName('SH001').length), 1);
    await ev(async () => {
      const v = byName('SH001');
      B.select(v);
      await editor.engine.asset.apply(
        'ly.img.effect',
        (await editor.engine.asset.findAssets('ly.img.effect', { query: 'Wash', page: 0, perPage: 5 }))
          .assets[0],
      );
      editor.engine.editor.addUndoStep();
    });
    await page.waitForTimeout(500);
    await shot('plugin');
    assert.ok(
      await ev(() => editor.exporters.length === 1 && editor.tools.tools.some((t) => t.name === 'shot_list')),
    );
  });
  await test('stores files, saves projects by itself and recovers unsaved work', async () => {
    const r = await second(`async (make) => {
      const files = window.files = new Map(), kept = new Map(), out = {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await wait(50); };
      const storage = { upload: async (f, { progress }) => { progress(1); const key = 'asset:' + files.size; files.set(key, URL.createObjectURL(f)); return { uri: key }; }, resolve: (u) => files.get(u) ?? u };
      const projects = window.projects = { load: async (id) => ({ id, ...kept.get(id) }), save: async ({ id = 'p' + (kept.size + 1), name, scene }) => { kept.set(id, { name, scene, version: String(kept.size) }); return { id, version: '1' }; }, list: async () => [...kept].map(([id, p]) => ({ id, name: p.name })), versions: async () => [{ id: 'v1', createdAt: '2026-01-01T00:00:00Z' }], loadVersion: async () => ({ scene: out.first }) };
      window.config = { storage, projects, project: { autosave: 0.1 }, providers: testing.mockProviders({ delay: 40 }) };
      const e = await make(window.config), B = e.engine.block;
      const png = await new Promise((r) => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; c.getContext('2d').fillRect(0, 0, 320, 180); c.toBlob(r); });
      const d = await e.actions.run('uploadFile', new File([png], 'card.png', { type: 'image/png' }), () => {});
      out.meta = [d.meta.uri, d.meta.width];
      out.first = await e.save();
      const g = await (await e.generator.start('text-to-image', { prompt: 'Stored' })).done;
      out.uri = B.getString(B.getFill(g.clips[0]), 'fill/image/imageFileURI');
      await e.project.rename('My film'); await e.project.save();
      out.id = e.project.state.id;
      await e.commands.run('clip.text', { text: 'Autosaved' }); await until(() => kept.get(out.id).scene.includes('Autosaved')); out.auto = kept.get(out.id).scene.includes('Autosaved');
      await until(() => e.project.state.status === 'saved'); out.status = e.project.state.status;
      return out;
    }`);
    assert.deepEqual(r.meta, ['asset:0', 320]);
    assert.equal(r.uri, 'asset:1');
    assert.ok(r.auto);
    assert.equal(r.status, 'saved');
    await page.waitForTimeout(500);
    await shot('project');
    // Saving breaks, the tab goes away, and the work is still there next time.
    const note = await second(
      `async (make, id) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const broken = { ...projects, save: async () => { throw new Error('Offline'); } };
      const a = await make({ ...config, projects: broken, project: { id, autosave: 0.05 } });
      await a.commands.run('clip.text', { text: 'Not saved yet' }); await wait(1500);
      const status = a.project.state.status;
      const b = await make({ ...config, project: { id, autosave: false } }); await wait(600);
      const n = b.ui.model.notifications.find((x) => x.action?.label === 'Restore');
      await n?.action.onClick({ id: n.id }); await wait(100);
      return { status, found: !!n, back: (await b.save()).includes('Not saved yet') };
    }`,
      r.id,
    );
    assert.deepEqual(note, { status: 'failed', found: true, back: true });
    await ev(() => {
      document.getElementById('second').remove();
      other.dispose();
      window.other = undefined;
    });
  });
  await test('shares one project live between two editors', async () => {
    const r = await second(`async (make) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms)), rooms = [], people = new Map();
      const collaboration = { connect: async (id, { self, receive, people: tell }) => { const me = { receive, tell }; rooms.push(me); people.set(self.id, self); const all = () => rooms.forEach((r) => r.tell([...people.values()])); all(); return { send: (m) => rooms.forEach((r) => r !== me && setTimeout(() => r.receive(structuredClone(m)))), presence: (s) => { people.set(self.id, { ...self, ...s }); all(); }, close: () => { rooms.splice(rooms.indexOf(me), 1); people.delete(self.id); all(); } }; } };
      let saved = null; const projects = { load: async () => saved, save: async (p) => { saved = { id: 'x', version: '1', ...p, id: 'x' }; return { id: 'x', version: '1' }; } };
      const conf = (name, color) => ({ projects, collaboration, project: { autosave: false }, auth: { user: { id: name, name, color } } });
      const a = await make(conf('Ada', '#e0569b')); await a.commands.run('clip.text', { text: 'Shared' }); await a.project.save(); await a.commands.run('clip.text', { text: 'Only on A' });
      const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:-3000px;width:1200px;height:800px'; document.body.append(el);
      const b = await sdk.Mixframe.create(el, { ...conf('Ben', '#4c8dff'), project: { id: 'x', autosave: false } }); await wait(80);
      const texts = (e) => e.engine.block.findByType('text').map((t) => e.engine.block.getString(t, 'text/text')).sort();
      const late = texts(b); await b.commands.run('clip.text', { text: 'From B' }); await b.commands.run('playback.seek', { time: 2 }); await wait(300);
      const both = [texts(a), texts(b)], names = a.project.state.people.map((p) => [p.name, p.time]);
      a.engine.editor.undo(); await wait(50); const undone = texts(b);
      window.gone = () => { b.dispose(); el.remove(); };
      return { late, both, names, undone };
    }`);
    assert.deepEqual(r.late, ['Only on A', 'Shared']);
    assert.deepEqual(r.both[0], r.both[1]);
    assert.deepEqual(r.both[0], ['From B', 'Only on A', 'Shared']);
    assert.deepEqual(r.names, [['Ben', 2]]);
    assert.deepEqual(r.undone, ['From B', 'Shared']);
    await shot('people');
    await ev(() => {
      gone();
      document.getElementById('second').remove();
      other.dispose();
      window.other = undefined;
    });
  });
  await test('sends rendering and unreadable files to the host’s services', async () => {
    const r = await second(`async (make) => {
      const seen = [], out = {};
      const e = await make({ render: async ({ scene, options }, { progress }) => { progress(0.5); seen.push([JSON.parse(scene).format, options.mimeType]); return { outputs: [{ blob: new Blob(['film'], { type: 'video/mp4' }) }] }; }, media: async ({ task, media }) => { seen.push([task, media.name]); return { outputs: [(await testing.mockProviders({ delay: 1 })['text-to-video'].run({ prompt: 'x', duration: 1 }, { progress() {}, signal: new AbortController().signal })).outputs[0]] }; } });
      await e.commands.run('clip.text', { text: 'x' });
      out.film = await (await e.export({ mimeType: 'video/mp4' })).blobs[0].text();
      const d = await e.utils.store(new File(['not a video'], 'raw.mov', { type: 'video/quicktime' })); out.length = Number(d.meta.duration);
      await e.commands.run('clip.media', { uri: URL.createObjectURL(new Blob(['x'])), kind: 'image', width: 9, height: 9 });
      const big = await testing.mockProviders({ delay: 1 })['text-to-video'].run({ prompt: 'x', duration: 1, ratio: '1:1' }, { progress() {}, signal: new AbortController().signal }), probe = e.engine.runtime.probe.bind(e.engine.runtime);
      e.engine.runtime.probe = async (u) => ({ ...(await probe(u)), width: 3840, height: 2160 }); seen.length = 2;
      const large = await e.utils.store(new File([big.outputs[0].blob], 'big.mp4', { type: 'video/mp4' })); for (let i = 0; i < 100 && !e.engine.runtime.proxies.size; i++) await new Promise((r) => setTimeout(r, 50));
      const light = e.engine.runtime.proxies.get(large.meta.uri); e.engine.runtime.proxies.clear(); await e.engine.scene.loadFromString(await e.save()); out.proxy = !!light && e.engine.runtime.proxies.get(large.meta.uri) === light;
      out.local = await e.export({ mimeType: 'video/mp4' }).then(() => 'rendered', (x) => x.message);
      return { ...out, seen };
    }`);
    assert.equal(r.film, 'film');
    assert.ok(Math.abs(r.length - 1) < 0.1);
    assert.match(r.local, /only exists in this browser/);
    assert.deepEqual(r.seen, [
      ['nle-scene', 'video/mp4'],
      ['transcode', 'raw.mov'],
      ['proxy', 'big.mp4'],
    ]);
    assert.ok(r.proxy);
    await ev(() => {
      document.getElementById('second').remove();
      other.dispose();
      window.other = undefined;
    });
  });
  await test('streams the assistant, and talks through a live provider', async () => {
    await fresh();
    await ev(() => {
      editor.providers.register({
        llm: [
          testing.scriptedModel([
            {
              text: 'Adding it now. ',
              toolCalls: [
                {
                  name: 'run_commands',
                  input: {
                    note: 'Add a title',
                    steps: [{ command: 'clip.text', params: { text: 'From the assistant' } }],
                  },
                },
              ],
            },
            { text: 'There is a new title.' },
          ]),
          { id: 'other', label: 'Other', run: () => ({ text: '' }) },
        ],
        realtime: {
          id: 'live',
          connect: async ({ microphone, run, onText, onState }) => {
            window.mic = microphone;
            onState('listening');
            onText('user', 'Add a circle', true);
            await run('run_commands', {
              note: 'Add a circle',
              steps: [{ command: 'clip.shape', params: { shape: 'ellipse' } }],
            });
            onState('speaking');
            onText('assistant', 'Done, there is a circle.', true);
            return {
              close: () => {
                window.hungUp = true;
              },
            };
          },
        },
      });
      editor.ui.setGlobalStateValue('nle.side', 'assistant');
    });
    const box = page.locator('.composer textarea');
    await box.fill('Add a title');
    await page.keyboard.press('Enter');
    await page.locator('.message.assistant', { hasText: 'There is a new title.' }).waitFor();
    assert.equal(await page.locator('.model select option').count(), 2);
    await page.locator('.composer [aria-label="Talk"]').click();
    await page.locator('.message', { hasText: 'there is a circle' }).waitFor();
    await shot('assistant');
    assert.equal(await ev(() => mic.getAudioTracks()[0].readyState), 'live');
    await page.locator('.talk button').click();
    assert.deepEqual(
      await ev(() => [mic.getAudioTracks()[0].readyState, window.hungUp, editor.agent.voice.value]),
      ['ended', true, 'off'],
    );
  });
  await test('hides what isn’t connected', async () => {
    await fresh('?bare');
    assert.equal(await page.locator('.dock [data-id="generate"]').count(), 0);
    await ev(() => editor.ui.setGlobalStateValue('nle.side', 'assistant'));
    assert.equal(await page.locator('.composer').count(), 0);
    await ev(() => {
      window.off = editor.providers.register('text-to-music', { id: 'm', run: () => ({}) });
    });
    await page.locator('.dock [data-id="generate"]').waitFor();
    await ev(() => off());
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.dock [data-id="generate"]').count(), 0);
  });
  if (existsSync('dist/cli.js')) {
    await test('lets an outside agent work in the open editor over MCP', async () => {
      const p = spawn('node', ['dist/cli.js', 'mcp', '--live', '--port', '7429']);
      try {
        let err = '';
        let buf = '';
        let id = 0;
        const waiting = new Map();
        p.stderr.on('data', (d) => {
          err += d;
        });
        p.stdout.on('data', (d) => {
          buf += d;
          const l = buf.split('\n');
          buf = l.pop();
          for (const x of l) {
            const m = JSON.parse(x);
            waiting.get(m.id)?.(m.result);
          }
        });
        const call = (method, params = {}) =>
          new Promise((ok) => {
            waiting.set(++id, ok);
            p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
          });
        while (!/token: '/.test(err)) {
          await new Promise((r) => setTimeout(r, 30));
        }
        const token = /token: '([^']+)'/.exec(err)[1];
        assert.equal((await call('tools/list')).tools.length, 0);
        assert.equal((await fetch('http://127.0.0.1:7429/events?token=wrong')).status, 401);
        await ev(
          (token) =>
            new Promise((ok) =>
              editor.addPlugin(
                sdk.agentBridge({
                  url: 'http://127.0.0.1:7429',
                  token,
                  confirm: (_, i) => i.note !== 'refuse me',
                  onState: ok,
                }),
              ),
            ),
          token,
        );
        for (let i = 0; i < 50 && !(await call('tools/list')).tools.length; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        const made = await call('tools/call', {
          name: 'run_commands',
          arguments: {
            note: 'Title',
            steps: [{ command: 'clip.text', params: { text: 'Hello from outside' } }],
          },
        });
        assert.ok(!made.isError, JSON.stringify(made));
        assert.ok(
          await ev(() =>
            B.findByType('text').some((t) => B.getString(t, 'text/text') === 'Hello from outside'),
          ),
        );
        assert.equal(
          (await call('tools/call', { name: 'look', arguments: { time: 1 } })).content[0].type,
          'image',
        );
        assert.ok(
          (await call('tools/call', { name: 'run_commands', arguments: { note: 'refuse me', steps: [] } }))
            .isError,
        );
        await ev(() => editor.removePlugin('agent-bridge'));
      } finally {
        p.kill();
      }
    });
  }
  await page.close();
}
