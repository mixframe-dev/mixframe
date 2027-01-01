/** Several editors with a page in front. Run through editor.test.mjs. */
import assert from 'node:assert/strict';

export async function suite({ browser, url, test, watch }) {
  const open = async (query = '', context) => {
    const page = await (context ?? browser).newPage({ viewport: { width: 1280, height: 800 } });
    watch(page);
    await page.goto(new URL(`suite/${query}`, url).href);
    await page.waitForFunction('window.suite || window.failed');
    return page;
  };
  const now = (page) =>
    page.evaluate(() => [window.suite.state.app, window.suite.editor?.product.id ?? null]);

  await test('suite: a front page offers the editors that were asked for, and one way back', async () => {
    const page = await open('?loose&use=image,video');
    assert.deepEqual(await page.locator('[data-app]').evaluateAll((l) => l.map((e) => e.dataset.app)), [
      'image',
      'video',
    ]);
    assert.deepEqual(await now(page), [null, null]);
    for (const id of ['image', 'video', 'image']) {
      await page.locator(`[data-app=${id}]`).click();
      await page.waitForFunction((id) => window.suite.state.app === id && !window.suite.state.opening, id);
      assert.deepEqual(await now(page), [id, id]);
      assert.equal(await page.locator('.editor[data-product]').count(), 1);
      await page.getByRole('button', { name: 'Project', exact: true }).click();
      await page.locator('[data-id=suite]').click();
      await page.locator('[data-app=video]').waitFor();
      assert.deepEqual(await now(page), [null, null]);
      assert.equal(await page.locator('.editor[data-product]').count(), 0);
    }
    assert.equal(await page.evaluate('window.opened'), 3);
    await page.close();
  });

  await test('suite: one editor opens at once, without a front page', async () => {
    const page = await open('?loose&use=image');
    assert.deepEqual(await now(page), ['image', 'image']);
    assert.equal(await page.locator('[data-app]').count(), 0);
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    await page.locator('[data-id=open]').waitFor();
    assert.equal(await page.locator('[data-id=suite]').count(), 0);
    await page.close();
  });

  await test('suite: a picture dropped on the front page opens the image editor with it', async () => {
    const page = await open('?loose&use=video,image');
    await page.evaluate(async () => {
      const c = new OffscreenCanvas(40, 30);
      c.getContext('2d').fillRect(0, 0, 40, 30);
      await suite.drop([new File([await c.convertToBlob()], 'a.png', { type: 'image/png' })]);
    });
    assert.deepEqual(await now(page), ['image', 'image']);
    assert.equal(
      await page.evaluate(() => {
        const { block: B, scene } = suite.editor.engine;
        return B.getChildren(scene.getCurrentPage())
          .map((c) => B.getName(c))
          .join();
      }),
      'a',
    );
    await page.close();
  });

  await test('suite: says which editors there are when one is unknown', async () => {
    const page = await browser.newPage();
    await page.goto(new URL('suite/?use=video,daw', url).href);
    await page.waitForFunction('window.failed');
    assert.equal(
      await page.evaluate('window.failed'),
      'There is no editor called "daw". There are: video, image',
    );
    await page.close();
  });

  await test('suite: projects of all editors are on the front page, painting included', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await open('', context);
    await page.locator('[data-app=video]').click();
    await page.locator('.launch h1', { hasText: 'Video editor' }).waitFor();
    await page.evaluate(() => suite.editor.home.begin(undefined, { name: 'My film' }));
    await page.evaluate(() => suite.home());
    await page.locator('[data-app=image]').click();
    await page.locator('.launch h1', { hasText: 'Image editor' }).waitFor();
    // Each editor lists its own projects only.
    assert.equal(await page.locator('.launch .item').count(), 0);
    /** How much of the page is green, as it is exported. */
    const green = () =>
      page.evaluate(async () => {
        const { engine } = suite.editor;
        const blob = await engine.block.export(engine.scene.getCurrentPage(), { mimeType: 'image/png' });
        const picture = await createImageBitmap(blob);
        const g = new OffscreenCanvas(100, 100).getContext('2d');
        g.drawImage(picture, 0, 0, 100, 100);
        const { data } = g.getImageData(0, 0, 100, 100);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) {
          n += data[i] < 40 && data[i + 1] > 200 && data[i + 2] < 40 ? 1 : 0;
        }
        return n;
      });
    await page.evaluate(async () => {
      const { editor } = suite;
      await editor.home.begin(undefined, { name: 'My card', width: 400, height: 400 });
      editor.brush.set({ size: 100, hardness: 1, opacity: 1, color: { r: 0, g: 1, b: 0, a: 1 } });
      for (const y of [100, 300]) {
        const s = editor.brush.stroke('brush');
        s.add([50, y]);
        s.add([350, y]);
        await s.end();
      }
      await editor.project.save(true);
    });
    const painted = await green();
    assert.ok(painted > 2000, `painted ${painted}`);
    // A reload comes back to the same project, with everything in it.
    await page.reload();
    await page.waitForFunction(() => window.suite?.editor?.project.state.name === 'My card');
    assert.equal(await green(), painted);
    // Painting goes on where it stopped, and is there the next time.
    await page.evaluate(async () => {
      const { editor } = suite;
      const paint = editor.engine.block.getChildren(editor.engine.scene.getCurrentPage()).at(-1);
      editor.engine.store.select([paint]);
      editor.brush.set({ size: 100, hardness: 1 });
      const s = editor.brush.stroke('eraser');
      s.add([50, 100]);
      s.add([350, 100]);
      await s.end();
    });
    await page.evaluate(() => suite.home());
    await page.locator('[data-recent]').nth(1).waitFor();
    assert.deepEqual(await page.locator('.suite-recents b').allTextContents(), ['My card', 'My film']);
    await page.locator('[data-recent]').first().click();
    await page.waitForFunction(() => window.suite.editor?.project.state.name === 'My card');
    const left = await green();
    assert.ok(Math.abs(left - painted / 2) < painted * 0.1, `half of ${painted} is left, not ${left}`);
    // Straight to a project of the other editor.
    await page.evaluate(() => suite.home());
    await page.locator('[data-recent]').nth(1).click();
    await page.waitForFunction(
      () => window.suite.state.app && window.suite.editor?.project.state.name === 'My film',
    );
    assert.deepEqual(await now(page), ['video', 'video']);
    await context.close();
  });

  await test('suite: the element, and taking it away', async () => {
    const page = await open('?loose&use=image');
    const seen = await page.evaluate(async () => {
      suite.dispose();
      const left = document.querySelector('#editor').childElementCount;
      const e = document.createElement('mixframe-suite');
      e.setAttribute('use', 'image video');
      e.style.height = '600px';
      document.querySelector('#editor').append(e);
      const made = await e.ready;
      await made.open('video');
      const open = e.editor.product.id;
      e.remove();
      await new Promise((r) => setTimeout(r, 50));
      return [left, made.apps.length, open, e.suite, e.childElementCount];
    });
    assert.deepEqual(seen, [0, 2, 'video', null, 0]);
    await page.close();
  });
}
