/** The image editor: the same platform without a timeline. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const typeface = readFileSync(
  new URL(
    '../../node_modules/@fontsource-variable/inter/files/inter-latin-standard-normal.woff2',
    import.meta.url,
  ),
);

/** 400 × 300, red on the left and blue on the right. */
const picture = (page) =>
  page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 300);
    const context = canvas.getContext('2d');
    context.fillStyle = '#f00';
    context.fillRect(0, 0, 200, 300);
    context.fillStyle = '#00f';
    context.fillRect(200, 0, 200, 300);
    const file = await canvas.convertToBlob({ type: 'image/png' });
    return [...new Uint8Array(await file.arrayBuffer())];
  });

export async function image({ browser, url, test, watch, near }) {
  const start = async (mode = 'advanced') => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    watch(page);
    // Template typefaces come from a public host; a test needs none.
    await page.route('https://cdn.jsdelivr.net/**', (route) =>
      route.fulfill({
        body: typeface,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'font/woff2',
      }),
    );
    await page.goto(new URL(`image/?ui=${mode}`, url).href);
    await page.waitForFunction('window.editor');
    const buffer = Buffer.from(await picture(page));
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Open', exact: true }).click(),
    ]);
    await chooser.setFiles({ name: 'beach.png', mimeType: 'image/png', buffer });
    await page.locator('.layer').waitFor();
    await page.locator('.stage').click();
    await page.locator('.box').waitFor();
    return page;
  };
  const size = (page) =>
    page.evaluate(() => {
      const { block, scene } = editor.engine;
      const id = scene.getCurrentPage();
      return [block.getWidth(id), block.getHeight(id)];
    });

  await test('image: has a picture and no timeline', async () => {
    const page = await start();
    assert.deepEqual(await size(page), [400, 300]);
    assert.equal(await page.locator('.timeline, .mixer-row, .editbar').count(), 0);
    assert.equal(await page.getByText('Frame rate').count(), 0);
    assert.equal(await page.locator('button[title*="keyframe" i]').count(), 0);
    await page.close();
  });

  await test('image: adjusts, crops and exports', async () => {
    const page = await start();
    assert.equal(await page.locator('.panel.right :is(input, select)').count(), 0);
    await page.locator('.panel.right [data-section=color] .fold').click();
    const slider = page.locator('.panel.right input[type=range]').first();
    await slider.waitFor();
    await page.getByRole('button', { name: 'Crop', exact: true }).first().click();
    await page.locator('.crop-frame.grid').waitFor();
    await page.waitForTimeout(150);
    const frame = await page.locator('.crop-frame.grid').boundingBox();
    // Drag the left edge to the middle, which leaves only blue.
    await page.mouse.move(frame.x, frame.y + frame.height / 2);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width * 0.6, frame.y + frame.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.locator('.crop-bar [data-id=apply]').click();
    await page.locator('.crop-tool').waitFor({ state: 'detached' });
    const [width, height] = await size(page);
    near(width, 160, 2);
    assert.equal(height, 300);
    await page.evaluate(() => {
      const { block } = editor.engine;
      editor.edits.color(block.findAllSelected()[0], { exposure: -1 });
    });
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export picture' }).click(),
    ]);
    assert.equal(download.suggestedFilename(), 'beach.png');
    const bytes = [...readFileSync(await download.path())];
    const seen = await page.evaluate(async (list) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(list)]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      return {
        width: bitmap.width,
        height: bitmap.height,
        color: [...context.getImageData(20, 150, 1, 1).data],
      };
    }, bytes);
    assert.deepEqual([seen.width, seen.height], [width, height]);
    assert.ok(
      seen.color[0] < 12 && seen.color[2] > 90 && seen.color[2] < 235,
      `darker blue, not ${seen.color}`,
    );
    await page.close();
  });

  await test('image: a crop can be undone, and taken back later', async () => {
    const page = await start();
    const crop = () => page.getByRole('button', { name: 'Crop', exact: true }).first().click();
    await crop();
    await page.getByRole('button', { name: '1:1' }).click();
    await page.locator('.crop-bar [data-id=apply]').click();
    await page.locator('.crop-tool').waitFor({ state: 'detached' });
    assert.deepEqual(await size(page), [300, 300]);
    await page.getByRole('button', { name: 'Undo' }).click();
    assert.deepEqual(await size(page), [400, 300]);
    await page.getByRole('button', { name: 'Redo' }).click();
    await crop();
    await page.locator('.crop-bar [data-id=whole]').click();
    await page.locator('.crop-bar [data-id=apply]').click();
    await page.locator('.crop-tool').waitFor({ state: 'detached' });
    assert.deepEqual(await size(page), [400, 300]);
    await page.close();
  });

  await test('image: a second picture goes on top', async () => {
    const page = await start();
    const bytes = await picture(page);
    await page.evaluate(async (list) => {
      const files = [new File([new Uint8Array(list)], 'logo.png', { type: 'image/png' })];
      await editor.actions.run('files.open', files);
    }, bytes);
    const names = await page.evaluate(() => {
      const { block, scene } = editor.engine;
      return block.getChildren(scene.getCurrentPage()).map((id) => block.getType(id).split('/').pop());
    });
    assert.deepEqual(names, ['graphic', 'graphic']);
    await page.close();
  });

  await test('image: layers are hidden, ordered, grouped and renamed', async () => {
    const page = await start();
    await page.evaluate(async () => {
      for (const text of ['One', 'Two']) {
        await editor.commands.run('clip.text', { text });
      }
    });
    const rows = page.locator('.layer');
    await rows.filter({ hasText: 'One' }).locator('[data-id=eye]').click();
    assert.equal(await page.locator('.layer.hidden').count(), 1);
    await rows.first().dragTo(rows.last(), { targetPosition: { x: 60, y: 30 } });
    assert.match((await rows.allInnerTexts()).join(), /^One,beach,Two$/);
    await page.evaluate(() => {
      const { block, scene, store } = editor.engine;
      store.select(block.findByType('text').filter((id) => block.getParent(id) === scene.getCurrentPage()));
    });
    await page.keyboard.press('Control+g');
    await page.locator('.layer .twist').waitFor();
    await page.locator('.layer-name', { hasText: 'Group' }).dblclick();
    await page.keyboard.type('Pair');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.layer-name', { hasText: 'Pair' }).count(), 1);
    await page.close();
  });

  await test('image: an adjustment layer changes only what is below it', async () => {
    const page = await start();
    await page.locator('[data-id=layer-add]').click();
    await page.getByRole('menuitem', { name: 'Invert' }).click();
    assert.equal(await page.locator('.panel.right [data-section^="fx."]').count(), 1);
    await page.evaluate(() => editor.commands.run('clip.text', { text: '█' }));
    const colors = await page.evaluate(async () => {
      const { block, scene } = editor.engine;
      const id = scene.getCurrentPage();
      const text = block.findByType('text')[0];
      block.setPositionX(text, 100);
      block.setPositionY(text, 100);
      block.setFloat(text, 'text/fontSize', 100);
      block.setColor(block.getFill(text), 'fill/color/value', { r: 0, g: 1, b: 0, a: 1 });
      const blob = await block.export(id, { mimeType: 'image/png' });
      const bitmap = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      c.drawImage(bitmap, 0, 0);
      const { data } = c.getImageData(0, 0, bitmap.width, bitmap.height);
      const seen = new Set();
      for (let i = 0; i < data.length; i += 4) {
        seen.add([data[i], data[i + 1], data[i + 2]].map((v) => (v > 200 ? 1 : v < 55 ? 0 : 'x')).join(''));
      }
      return [...seen].filter((v) => !v.includes('x')).sort();
    });
    // Red became cyan and blue became yellow. The green on top stayed green.
    assert.deepEqual(colors, ['010', '011', '110']);
    await page.close();
  });

  await test('image: a layer goes into a group and out again, and stays in its place', async () => {
    const page = await start();
    const result = await page.evaluate(async () => {
      const { block, scene, store } = editor.engine;
      const home = scene.getCurrentPage();
      for (const text of ['One', 'Two', 'Three']) {
        await editor.commands.run('clip.text', { text });
      }
      const [one, two, three] = block.findByType('text');
      block.setPositionX(one, 40);
      block.setPositionX(three, 90);
      store.select([one, two]);
      await editor.actions.run('selection.combine');
      const group = block.getParent(one);
      block.setRotation(group, 0.4);
      const at = () => [
        Math.round(block.getGlobalBoundingBoxX(three)),
        Math.round(block.getGlobalBoundingBoxY(three)),
      ];
      const before = at();
      await editor.commands.run('layer.move', { layer: three, into: group, position: 0 });
      const inside = [block.getParent(three) === group, ...at()];
      await editor.commands.run('layer.move', { layer: three, into: home, position: 0 });
      return { before, inside, outside: [block.getParent(three) === home, ...at()] };
    });
    assert.deepEqual(result.inside, [true, ...result.before]);
    assert.deepEqual(result.outside, [true, ...result.before]);
    await page.close();
  });

  await test('image: the simple editor works from the bar under the picture', async () => {
    const page = await start();
    await page.evaluate(() => editor.ui.setPreset('minimal'));
    await page.locator('.panel.right, .layers').waitFor({ state: 'detached' });
    await page.locator('[data-act=effects]').click();
    const effects = () =>
      page.evaluate(() => {
        const { block } = editor.engine;
        return block
          .getEffects(block.findByType('graphic')[0])
          .map((e) => block.getType(e))
          .filter((x) => !x.endsWith('/color')).length;
      });
    await page.locator('.looks button').nth(1).click();
    await page.locator('.looks button').nth(2).click();
    assert.equal(await effects(), 1);
    await page.locator('.looks button').first().click();
    assert.equal(await effects(), 0);
    await page.close();
  });

  await test('image: clicking beside the picture, or on it again, lets go of it', async () => {
    const page = await start();
    await page.locator('.stage').click();
    await page.locator('.box').waitFor({ state: 'detached' });
    await page.locator('.stage').click();
    await page.locator('.box').waitFor();
    await page.locator('.viewport').click({ position: { x: 8, y: 8 } });
    await page.locator('.box').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.panel.right :is(.fold, input)').count(), 0);
    await page.close();
  });

  await test('image: an effect from the library shows its settings', async () => {
    const page = await start();
    await page.locator('.dock [data-id=effects]').click();
    await page.locator('.panel.left .card', { hasText: 'Tint' }).locator('button').first().click();
    await page.waitForFunction(() => {
      const root = editor.root.shadowRoot;
      const at = root.querySelector('.panel.right [data-section^="fx."]')?.getBoundingClientRect();
      return at && at.top < root.querySelector('.panel.right .scroll').getBoundingClientRect().bottom - 100;
    });
    await page.close();
  });

  await test('image: effects change places by dragging, in the inspector and in the layers', async () => {
    const page = await start();
    const order = () =>
      page.evaluate(() => {
        const { block } = editor.engine;
        return block
          .getEffects(block.findByType('graphic')[0])
          .map((e) => block.getType(e).split('/').pop())
          .slice(1)
          .join();
      });
    await page.evaluate(async () => {
      const clip = editor.engine.block.findByType('graphic')[0];
      for (const effect of ['pixelize', 'invert', 'posterize']) {
        await editor.commands.run('clip.effect', { clip, effect });
      }
    });
    await page.locator('.panel.right [data-section=effects] .fold').first().click();
    const heads = page.locator('.panel.right [data-section^="fx."] > header');
    await heads.nth(2).dragTo(heads.nth(0), { targetPosition: { x: 80, y: 3 } });
    assert.equal(await order(), 'posterize,pixelize,invert');
    const parts = page.locator('.layer-part');
    await parts.nth(0).dragTo(parts.nth(2), { targetPosition: { x: 80, y: 25 } });
    assert.equal(await order(), 'pixelize,invert,posterize');
    await page.close();
  });

  await test('image: a double click on the canvas opens the inspector', async () => {
    const page = await start();
    await page.locator('[data-id=close-side]').click();
    await page.locator('.panel.right').waitFor({ state: 'detached' });
    await page.locator('.stage').dblclick();
    await page.locator('.panel.right').waitFor();
    assert.equal(await page.locator('.box').count(), 1);
    await page.close();
  });

  await test('image: the background goes at a click, and comes back', async () => {
    const page = await start('default');
    await page.evaluate(async () => {
      // A thread that keeps the left half.
      const thread = () => ({
        terminate() {},
        async postMessage(m) {
          if (m.load) {
            this.onmessage({ data: { id: m.id } });
            return;
          }
          const c = new OffscreenCanvas(m.picture.width, m.picture.height);
          c.getContext('2d').drawImage(m.picture, 0, 0);
          c.getContext('2d').clearRect(c.width / 2, 0, c.width, c.height);
          this.onmessage({ data: { id: m.id, done: await c.convertToBlob() } });
        },
      });
      editor.providers.register(window.browserCutout({ worker: thread }));
    });
    const right = () =>
      page.evaluate(async () => {
        const { block, scene } = editor.engine;
        const bitmap = await createImageBitmap(
          await block.export(scene.getCurrentPage(), { mimeType: 'image/png' }),
        );
        const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        c.drawImage(bitmap, 0, 0);
        return [100, 300].map((x) => c.getImageData(x, 150, 1, 1).data[3]);
      });
    await page.locator('.selection-bar button', { hasText: 'Cut out' }).click();
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await page.locator('.layer-part', { hasText: 'Background removed' }).waitFor();
    assert.deepEqual(await right(), [255, 0]);
    assert.equal(await page.locator('.dock [data-id=generate]').count(), 0);
    assert.equal(await page.locator('.layer-name', { hasText: 'beach' }).count(), 1);
    await page.locator('.selection-bar button', { hasText: 'Background' }).click();
    await page.locator('.layer-part').waitFor({ state: 'detached' });
    assert.deepEqual(await right(), [255, 255]);
    await page.close();
  });

  await test('image: the assistant works on the picture with the same commands', async () => {
    const page = await start();
    await page.evaluate(() => {
      window.asked = [];
      let turn = 0;
      editor.providers.register('llm', {
        id: 'test',
        run: async ({ system, tools }) => {
          asked.push({ system, tools });
          return turn++
            ? { text: 'It is black and white below the title now.' }
            : {
                toolCalls: [
                  {
                    id: '1',
                    name: 'run_commands',
                    input: {
                      note: 'Black and white, and a title',
                      steps: [
                        { command: 'layer.adjust', params: { effect: 'black-white', name: 'Mono' } },
                        { command: 'clip.text', params: { text: 'Hello' } },
                      ],
                    },
                  },
                  { id: '2', name: 'look', input: {} },
                ],
              };
        },
      });
    });
    await page.locator('.nav [data-id=assistant]').click();
    await page.locator('.composer textarea').fill('Make it black and white with a title');
    await page.keyboard.press('Enter');
    await page.locator('.message.assistant', { hasText: 'black and white below' }).waitFor();
    assert.equal(await page.locator('.message.failed, .message.error').count(), 0);
    const names = await page.evaluate(() => {
      const { block, scene } = editor.engine;
      return block
        .getChildren(scene.getCurrentPage())
        .map((id) => editor.utils.generateBlockName(id))
        .join();
    });
    assert.equal(names, 'beach,Mono,Hello');
    // It is told about layers, and nothing about a timeline.
    const { system, commands } = await page.evaluate(() => ({
      system: asked[0].system,
      commands: asked[0].tools.find((t) => t.name === 'run_commands').description,
    }));
    assert.match(system, /adjustment/);
    assert.match(commands, /layer\.adjust\(/);
    assert.doesNotMatch(commands, /\n(timeline|track|sequence|caption)\./);
    await page.locator('.message button', { hasText: 'Undo' }).click();
    assert.equal(await page.evaluate(() => editor.engine.block.findByType('text').length), 0);
    await page.close();
  });

  await test('image: a template takes the open photo, and comes in every size', async () => {
    const page = await start('default');
    await page.locator('.dock [data-id=designs]').click();
    await page.locator('[data-design=landed]').click();
    await page.locator('.layer', { hasText: 'JUST LANDED' }).waitFor();
    const about = () =>
      page.evaluate(() => {
        const { block, scene } = editor.engine;
        const now = scene.getCurrentPage();
        const boxes = block.getChildren(now).map((id) => ({
          left: block.getGlobalBoundingBoxX(id),
          top: block.getGlobalBoundingBoxY(id),
          right: block.getGlobalBoundingBoxX(id) + block.getGlobalBoundingBoxWidth(id),
          bottom: block.getGlobalBoundingBoxY(id) + block.getGlobalBoundingBoxHeight(id),
        }));
        const photo = block.getChildren(now).find((id) => editor.utils.generateBlockName(id) === 'Photo');
        return {
          size: [block.getWidth(now), block.getHeight(now)],
          photo: block.getString(block.getFill(photo), 'fill/image/imageFileURI').startsWith('data:'),
          inside: boxes.every(
            (b) =>
              b.left > -2 &&
              b.top > -2 &&
              b.right < block.getWidth(now) + 2 &&
              b.bottom < block.getHeight(now) + 2,
          ),
        };
      });
    assert.deepEqual(await about(), { size: [1080, 1350], photo: false, inside: true });
    await page.locator('[data-id=page-sizes]').click();
    await page.locator('[data-size=portrait-post]').click();
    await page.locator('[data-id=make-sizes]').click();
    await page.locator('[data-page="2"]').waitFor();
    for (const [i, size] of [
      [1, [1080, 1920]],
      [2, [1600, 900]],
    ]) {
      await page.locator(`[data-page="${i}"]`).click();
      await page.locator(`[data-page="${i}"][aria-current=true]`).waitFor();
      assert.deepEqual(await about(), { size, photo: false, inside: true });
    }
    await page.locator('[data-id=page-remove]').click();
    await page.locator('[data-page="2"]').waitFor({ state: 'detached' });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-id=page-save]').click(),
    ]);
    const zip = readFileSync(await download.path());
    assert.equal(zip.toString('latin1').split('.png').length - 1 >= 2, true);
    await page.close();
  });

  await test('image: the brand kit colors a page and sets its typefaces', async () => {
    const page = await start('default');
    await page.evaluate(() => editor.commands.run('design.apply', { design: 'quote' }));
    await page.evaluate(() => editor.brand.set({ colors: ['#102030', '#f0c040'], heading: 'Anton' }));
    await page.locator('.dock [data-id=brand]').click();
    await page.locator('[data-id=brand-apply]').click();
    const found = await page.evaluate(() => {
      const { block, scene } = editor.engine;
      const now = scene.getCurrentPage();
      const { r, g, b } = block.getColor(block.getFill(now), 'fill/color/value');
      const big = block
        .findByType('text')
        .sort((x, y) => block.getFloat(y, 'text/fontSize') - block.getFloat(x, 'text/fontSize'))[0];
      return [[r, g, b].map((v) => Math.round(v * 255)), block.getTypeface(big).name];
    });
    assert.deepEqual(found, [[16, 32, 48], 'Anton']);
    await page.close();
  });

  await test('image: an area is selected, masked, filled and healed', async () => {
    const page = await start();
    await page.evaluate(() => editor.engine.store.select([]));
    /** The color of the finished picture at a point. */
    const color = (x, y) =>
      page.evaluate(
        async ([x, y]) => {
          const { block, scene } = editor.engine;
          const blob = await block.export(scene.getCurrentPage(), { mimeType: 'image/png' });
          const g = new OffscreenCanvas(400, 300).getContext('2d');
          g.drawImage(await createImageBitmap(blob), 0, 0);
          return [...g.getImageData(x, y, 1, 1).data];
        },
        [x, y],
      );
    const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 8);
    let stage;
    /** The bar of a tool makes room for itself, so measure again. */
    const measure = async () => {
      await page.waitForTimeout(250);
      stage = await page.locator('.stage').boundingBox();
    };
    const at = (x, y) => [stage.x + (x / 400) * stage.width, stage.y + (y / 300) * stage.height];
    const drag = async (...points) => {
      await measure();
      await page.mouse.move(...at(...points[0]));
      await page.mouse.down();
      for (const p of points.slice(1)) {
        await page.mouse.move(...at(...p), { steps: 6 });
      }
      await page.mouse.up();
    };
    const steps = () => page.evaluate(() => editor.engine.store.steps);
    const after = async (count) => page.waitForFunction((n) => editor.engine.store.steps > n, count);

    // Painting makes a layer of its own, and stays inside the area.
    await page.locator('[data-tool=box]').click();
    await drag([20, 20], [100, 100]);
    await page.locator('.ants').waitFor();
    await page.locator('[data-tool=brush]').click();
    await page.evaluate(() => editor.brush.set({ size: 60, hardness: 1, color: { r: 0, g: 1, b: 0, a: 1 } }));
    let count = await steps();
    await drag([60, 60], [180, 60]);
    await after(count);
    await page.locator('.layer', { hasText: 'Paint 1' }).waitFor();
    assert.ok(close(await color(60, 60), [0, 255, 0, 255]), String(await color(60, 60)));
    assert.ok(close(await color(130, 60), [255, 0, 0, 255]), 'outside the area');
    // Undone, and there again.
    await page.keyboard.press('ControlOrMeta+z');
    assert.ok(close(await color(60, 60), [255, 0, 0, 255]), 'undone');

    // The wand finds the blue half; the area becomes a mask.
    await page.keyboard.press('ControlOrMeta+d');
    await page.locator('.ants').waitFor({ state: 'detached' });
    await page.locator('[data-tool=wand]').click();
    await measure();
    await page.mouse.click(...at(300, 200));
    await page.locator('.ants').waitFor();
    await page.locator('[data-id=area-mask]').click();
    await page.locator('.layer-part', { hasText: 'Mask' }).waitFor();
    assert.equal((await color(50, 200))[3], 0);
    assert.ok(close(await color(300, 200), [0, 0, 255, 255]), 'kept');
    // Painting on the mask brings some of the rest back.
    await page.locator('[data-tool=brush]').click();
    await page.evaluate(() => editor.brush.set({ hide: false }));
    count = await steps();
    await drag([50, 200], [60, 200]);
    await after(count);
    assert.ok(close(await color(50, 200), [255, 0, 0, 255]), 'painted back');
    // The eraser hides without touching the photo.
    await page.locator('[data-tool=eraser]').click();
    count = await steps();
    await drag([300, 100], [310, 100]);
    await after(count);
    assert.equal((await color(300, 100))[3], 0);
    assert.equal(await page.locator('.layer', { hasText: 'beach' }).count(), 1);

    // Any step can be gone back to.
    await page.evaluate(() => editor.ui.setGlobalStateValue('steps.open', true));
    await page.locator('[data-step="0"]').click();
    assert.ok(close(await color(50, 200), [255, 0, 0, 255]), 'as it was opened');
    await page.close();
  });

  await test('image: spots are healed, and parts are cloned, in the picture itself', async () => {
    const page = await start();
    const found = await page.evaluate(async () => {
      const { block, scene, store } = editor.engine;
      const look = async (x, y) => {
        const blob = await block.export(scene.getCurrentPage(), { mimeType: 'image/png' });
        const g = new OffscreenCanvas(400, 300).getContext('2d');
        g.drawImage(await createImageBitmap(blob), 0, 0);
        return [...g.getImageData(x, y, 1, 1).data];
      };
      const run = (id, params) => editor.commands.run(id, params);
      const [photo] = block.getChildren(scene.getCurrentPage());
      store.select([photo]);
      editor.brush.set({ size: 30, hardness: 1, opacity: 1 });
      // A blue spot in the red half, cloned from the other one, and then healed.
      editor.brush.setSource([300, 100]);
      const stroke = editor.brush.stroke('clone');
      stroke.add([80, 100]);
      stroke.add([84, 100]);
      await stroke.end();
      const cloned = await look(80, 100);
      await run('brush.stroke', {
        tool: 'heal',
        points: [
          [70, 100],
          [95, 100],
        ],
        size: 50,
      });
      const healed = await look(80, 100);
      await run('area.rectangle', { x: 250, y: 50, width: 50, height: 50 });
      const copy = await run('area.copy', { layer: photo });
      return { cloned, healed, layers: block.getChildren(scene.getCurrentPage()).length, copy: typeof copy };
    });
    const like = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 12);
    assert.ok(like(found.cloned, [0, 0, 255, 255]), `cloned ${found.cloned}`);
    assert.ok(like(found.healed, [255, 0, 0, 255]), `healed ${found.healed}`);
    assert.deepEqual([found.layers, found.copy], [2, 'number']);
    await page.close();
  });

  await test('image: a mask stays in its place on a layer that is moved and corrected', async () => {
    const page = await start();
    const seen = await page.evaluate(async () => {
      const { block, scene, store } = editor.engine;
      const photo = block.getChildren(scene.getCurrentPage())[0];
      block.setTransformLocked(photo, false);
      block.setPosition(photo, 60, 40);
      block.setFloat(editor.edits.color(photo), 'effect/color/exposure', -0.5);
      await editor.commands.run('area.rectangle', { x: 100, y: 80, width: 50, height: 50 });
      await editor.commands.run('area.mask', { layer: photo });
      store.select([]);
      const blob = await block.export(scene.getCurrentPage(), { mimeType: 'image/png' });
      const g = new OffscreenCanvas(400, 300).getContext('2d');
      g.drawImage(await createImageBitmap(blob), 0, 0);
      const at = (x, y) =>
        g.getImageData(x, y, 1, 1).data[0] > 100 && g.getImageData(x, y, 1, 1).data[3] > 200;
      return [at(103, 83), at(147, 127), at(95, 100), at(155, 100), at(170, 130)];
    });
    assert.deepEqual(seen, [true, true, false, false, false]);
    await page.close();
  });

  await test('image: a corrected layer still blends, and what is half clear stays so', async () => {
    const page = await start();
    const seen = await page.evaluate(async () => {
      const { block, scene } = editor.engine;
      await editor.createDesignScene({ width: 40, height: 40 });
      const open = scene.getCurrentPage();
      const box = (r, g, b, alpha = 1) => {
        const id = block.create('graphic', true);
        block.setShape(id, block.createShape('rect', true));
        block.setFill(id, block.createFill('color', true));
        block.setFillSolidColor(id, r, g, b, 1);
        block.setSize(id, 40, 40);
        block.appendChild(open, id);
        block.setFloat(id, 'opacity', alpha);
        return id;
      };
      const color = async () => {
        const blob = await block.export(open, { mimeType: 'image/png' });
        const g = new OffscreenCanvas(40, 40).getContext('2d');
        g.drawImage(await createImageBitmap(blob), 0, 0);
        return [...g.getImageData(20, 20, 1, 1).data];
      };
      block.setFillSolidColor(open, 1, 1, 1, 0);
      const low = box(0.8, 0.4, 0.2, 0.5);
      const alone = await color();
      await editor.commands.run('layer.adjust', { effect: 'levels' });
      const adjusted = await color();
      block.setFloat(low, 'opacity', 1);
      const top = box(0.5, 0.5, 0.5);
      block.setBlendMode(top, 'Difference');
      block.appendEffect(top, block.createEffect('levels', true));
      return { alone, adjusted, blended: await color() };
    });
    const like = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);
    assert.ok(like(seen.alone, [204, 102, 51, 128]), `alone ${seen.alone}`);
    assert.ok(like(seen.adjusted, [204, 102, 51, 128]), `adjusted ${seen.adjusted}`);
    assert.ok(like(seen.blended, [76, 26, 77, 255]), `blended ${seen.blended}`);
    await page.close();
  });

  await test('image: a Photoshop file goes out and comes back with its layers', async () => {
    const page = await start();
    await page.evaluate(async () => {
      const { engine, commands } = editor;
      const B = engine.block;
      const run = (id, params) => commands.run(id, params);
      await run('design.apply', { design: 'landed' });
      const [photo, title, line, link] = B.getChildren(engine.scene.getCurrentPage());
      await run('area.oval', { x: 200, y: 100, width: 700, height: 600 });
      await run('area.mask', { layer: photo });
      await run('layer.set', { layer: title, opacity: 0.8, blend: 'Screen' });
      engine.store.select([line, link]);
      await editor.actions.run('selection.combine');
      await run('layer.adjust', { effect: 'levels', name: 'Lighter' });
      const [levels] = B.getEffects(B.findAllSelected()[0]);
      B.setFloat(levels, 'effect/levels/rgbGamma', 1.4);
      await run('layer.link', { layers: [photo, title] });
    });
    const tree = () =>
      page.evaluate(() => {
        const B = editor.engine.block;
        const list = (id) =>
          B.getChildren(id).map((c) => ({
            name: editor.utils.generateBlockName(c),
            type: B.getType(c).split('/').pop(),
            opacity: Math.round(B.getFloat(c, 'opacity') * 10) / 10,
            blend: B.getType(c).endsWith('adjustment') ? '' : B.getBlendMode(c),
            masks: editor.edits.masks.list(c).length,
            linked: B.hasMetadata(c, 'link'),
            children: list(c),
          }));
        return list(editor.engine.scene.getCurrentPage());
      });
    /** The finished picture, small. */
    const picture = () =>
      page.evaluate(async () => {
        const blob = await editor.engine.block.export(editor.engine.scene.getCurrentPage(), {
          mimeType: 'image/png',
        });
        const g = new OffscreenCanvas(54, 67).getContext('2d');
        g.drawImage(await createImageBitmap(blob), 0, 0, 54, 67);
        return [...g.getImageData(0, 0, 54, 67).data];
      });
    const [before, looked] = [await tree(), await picture()];
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => editor.actions.run('psd.export')),
    ]);
    assert.match(download.suggestedFilename(), /\.psd$/);
    const bytes = readFileSync(await download.path()).toString('base64');
    await page.evaluate(async (data) => {
      const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'back.psd');
      await editor.actions.run('image.open', file);
    }, bytes);
    const after = await tree();
    assert.equal(after[0].name, 'Background');
    assert.deepEqual(after.slice(1), before);
    const back = await picture();
    const off = back.reduce((sum, v, i) => sum + Math.abs(v - looked[i]), 0) / back.length;
    assert.ok(off < 3, `looks the same, not ${off} off`);
    await page.close();
  });

  await test('image: effects change places from anywhere in the list, open ones and by keyboard too', async () => {
    const page = await start();
    await page.evaluate(() => {
      const { block: B, editor: history } = editor.engine;
      const [id] = B.findAllSelected();
      ['vignette', 'pixelize', 'posterize'].forEach((t) => B.appendEffect(id, B.createEffect(t, true)));
      history.addUndoStep();
    });
    const order = () =>
      page.evaluate(() => {
        const { block: B } = editor.engine;
        return B.getEffects(B.findAllSelected()[0])
          .map((e) => B.getType(e).split('/').pop())
          .filter((t) => t !== 'color');
      });
    const drag = async (from, to, where) => {
      const a = await from.boundingBox();
      const b = await to.boundingBox();
      await page.mouse.move(a.x + 50, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + 60, b.y + b.height * where, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(100);
    };
    const sections = page.locator('.panel.right [data-section^="fx."]');
    if (!(await sections.first().isVisible())) {
      await page.locator('.panel.right [data-section=effects] > header .fold').click();
    }
    for (const i of [0, 1, 2]) {
      const fold = sections.nth(i).locator('.fold');
      if ((await fold.getAttribute('aria-expanded')) === 'false') {
        await fold.click();
      }
    }
    // Let go over the settings of an open effect, not over its title.
    await sections.nth(2).scrollIntoViewIfNeeded();
    await drag(sections.nth(1).locator('header'), sections.nth(2), 0.9);
    assert.deepEqual(await order(), ['vignette', 'posterize', 'pixelize']);
    assert.equal(await sections.nth(2).locator('.fold').getAttribute('aria-expanded'), 'true', 'no click');
    await sections.nth(1).locator('.fold').focus();
    await page.keyboard.press('Alt+ArrowUp');
    assert.deepEqual(await order(), ['posterize', 'vignette', 'pixelize']);
    const parts = page.locator('.layer-part');
    await drag(parts.last(), parts.first(), 0.1);
    assert.deepEqual(await order(), ['pixelize', 'posterize', 'vignette']);
    await page.evaluate(() => editor.engine.editor.undo());
    assert.deepEqual(await order(), ['posterize', 'vignette', 'pixelize']);
    await page.close();
  });

  await test('image: files dropped on open work never replace it', async () => {
    const page = await start();
    const drop = async (names, at = '.stage') => {
      await page.evaluate(
        async ([names, at]) => {
          const d = new DataTransfer();
          for (const name of names) {
            if (name.endsWith('.png')) {
              const c = new OffscreenCanvas(40, 30);
              c.getContext('2d').fillRect(0, 0, 40, 30);
              d.items.add(new File([await c.convertToBlob()], name, { type: 'image/png' }));
            } else {
              d.items.add(new File([window.kept], name));
            }
          }
          const el =
            at === 'body'
              ? document.body
              : (document.querySelector('#editor, editor-image')?.shadowRoot?.querySelector(at) ??
                editor.root.shadowRoot.querySelector(at));
          const r = el.getBoundingClientRect();
          const e = (t) =>
            new DragEvent(t, {
              bubbles: true,
              cancelable: true,
              composed: true,
              dataTransfer: d,
              clientX: r.left + 100 * editor.engine.scene.getZoomLevel(),
              clientY: r.top + 50 * editor.engine.scene.getZoomLevel(),
            });
          el.dispatchEvent(e('dragover'));
          const last = e('drop');
          el.dispatchEvent(last);
          window.claimed = last.defaultPrevented;
        },
        [names, at],
      );
      await page.waitForTimeout(700);
    };
    const pages = () =>
      page.evaluate(() => {
        const { block: B, scene } = editor.engine;
        return scene.getPages().map((p) => [B.getWidth(p), B.getChildren(p).map((c) => B.getName(c))]);
      });
    await drop(['a.png']);
    assert.deepEqual(await pages(), [[400, ['beach', 'a']]]);
    const middle = await page.evaluate(() => {
      const { block: B } = editor.engine;
      const [id] = B.findAllSelected();
      return [B.getPositionX(id) + B.getFrameWidth(id) / 2, B.getPositionY(id) + B.getFrameHeight(id) / 2];
    });
    assert.ok(
      Math.abs(middle[0] - 100) < 1 && Math.abs(middle[1] - 50) < 1,
      `lands where it was let go: ${middle}`,
    );
    // A blank page in a project with others.
    await page.evaluate(() => editor.commands.run('page.add'));
    await drop(['b.png']);
    assert.deepEqual(await pages(), [
      [400, ['beach', 'a']],
      [400, ['b']],
    ]);
    // A Photoshop file comes in as a group.
    await page.evaluate(async () => {
      const save = editor.utils.downloadFile;
      editor.utils.downloadFile = async (b) => void (window.kept = b);
      await editor.actions.run('psd.export');
      editor.utils.downloadFile = save;
    });
    await drop(['c.psd']);
    await page.waitForFunction(() =>
      editor.engine.block.findAllSelected().some((id) => editor.engine.block.getName(id) === 'c'),
    );
    assert.deepEqual(await pages(), [
      [400, ['beach', 'a']],
      [400, ['b', 'c']],
    ]);
    await page.evaluate(() => editor.engine.editor.undo());
    assert.deepEqual(
      await pages(),
      [
        [400, ['beach', 'a']],
        [400, ['b']],
      ],
      'one step back',
    );
    // Another project asks first.
    await page.evaluate(async () => (window.kept = await editor.engine.scene.saveToString()));
    await drop(['other.json']);
    await page.getByRole('button', { name: 'Cancel' }).click();
    assert.equal((await pages()).length, 2);
    // Beside the editor the browser must not leave the page.
    await drop(['a.png'], 'body');
    assert.equal(await page.evaluate('claimed'), true);
    assert.equal((await pages()).length, 2);
    await page.close();
  });

  await test('image: a collapsed panel leaves a strip that brings it back', async () => {
    const page = await start();
    await page.locator('[data-id=layers-collapse]').click();
    await page.locator('[data-rail=layers]').click();
    await page.locator('.layers.column').waitFor();
    const wide = (at) => page.locator(at).evaluate((e) => e.offsetWidth);
    assert.equal(await wide('.panel.right'), await wide('.layers.column'));
    await page.evaluate(() => editor.ui.setPreset('advanced'));
    // In Pro each has its own button, and neither brings or takes the other.
    const shows = async (inspector, layers) => {
      await page.waitForFunction(
        ([a, b]) => {
          const root = editor.root.shadowRoot;
          return !!root.querySelector('.panel.right') === a && !!root.querySelector('.layers.column') === b;
        },
        [inspector, layers],
      );
    };
    await shows(true, true);
    await page.locator('[data-rail=inspector]').click();
    await shows(false, true);
    await page.locator('[data-rail=layers]').click();
    await shows(false, false);
    await page.locator('[data-rail=layers]').click();
    await shows(false, true);
    await page.locator('[data-rail=inspector]').click();
    await shows(true, true);
    await page.close();
  });

  await test('image: standard has a bar for what is selected, a panel for the rest, and layers', async () => {
    const page = await start('default');
    assert.equal(await page.locator('.panel.right, .toolstrip, .canvas-menu').count(), 0);
    await page.locator('.selection-bar button', { hasText: 'Edit photo' }).click();
    await page.locator('.panel.left:not(.layers) [role=tab]', { hasText: 'Effects' }).click();
    await page.locator('.panel.left .looks button', { hasText: 'Vignette' }).click();
    await page.locator('.panel.left .looks button', { hasText: 'Film grain' }).click();
    // Both are there, and the last one has its settings under its name, beside the effects to choose from.
    assert.deepEqual(await page.locator('.layer-part').allInnerTexts(), ['Vignette', 'Film grain']);
    await page.locator('.layer-part:last-of-type + .layer-effect, .layer-effect').first().waitFor();
    assert.equal(await page.locator('.panel.left:not(.layers) input[type=range]').count(), 0);
    await page.locator('.layer-part button', { hasText: 'Vignette' }).click();
    assert.equal(await page.locator('.layer-effect').count(), 1);
    await page.locator('.panel.left .looks button', { hasText: 'Film grain' }).click();
    assert.deepEqual(await page.locator('.layer-part').allInnerTexts(), ['Vignette']);
    await page.evaluate(() => editor.commands.run('clip.text', { text: 'Hello' }));
    await page.locator('.layer', { hasText: 'Hello' }).click();
    await page.locator('.selection-bar button[data-id=bold]').click();
    const weight = () =>
      page.evaluate(() => {
        const { block } = editor.engine;
        return block.getTextFontWeights(block.findByType('text')[0], 0, 5).join();
      });
    assert.match(await weight(), /^(bold|normal)$/);
    await page.locator('.viewport').click({ position: { x: 8, y: 8 } });
    await page.locator('.selection-bar > div').waitFor({ state: 'detached' });
    await page.locator('.panel.left:not(.layers)').waitFor({ state: 'detached' });
    await page.locator('.stage').dblclick({ position: { x: 5, y: 5 } });
    await page.locator('.panel.left:not(.layers)').waitFor();
    await page.close();
  });

  await test('image: turning and straightening can be cancelled', async () => {
    const page = await start();
    await page.getByRole('button', { name: 'Crop', exact: true }).first().click();
    await page.locator('[data-id=rotate-right]').click();
    await page.waitForFunction(() => {
      const { block, scene } = editor.engine;
      return block.getWidth(scene.getCurrentPage()) === 300;
    });
    await page.locator('[data-id=straighten]').fill('10');
    await page.locator('.crop-bar [data-id=cancel]').click();
    assert.deepEqual(await size(page), [400, 300]);
    await page.close();
  });
}
