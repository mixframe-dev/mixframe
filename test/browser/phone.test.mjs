/** The phone layout, driven by touch. Run through editor.test.mjs. */
import assert from 'node:assert/strict';

export async function phone({ browser, url, test, watch, shots }) {
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 760 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const touch = await context.newCDPSession(page);
  watch(page);
  await page.goto(`${url}?sample=launch`);
  await page.waitForFunction('window.editor?.engine');
  await page.waitForTimeout(1200);
  const shot = (n) => shots && page.screenshot({ path: `${shots}/${n}.png` });
  const send = (type, ...points) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (x, y, dx, dy) => {
    await send('touchStart', [x, y]);
    for (let i = 1; i <= 8; i++) {
      await send('touchMove', [x + (dx * i) / 8, y + (dy * i) / 8]);
      await page.waitForTimeout(16);
    }
    await send('touchEnd');
    await page.waitForTimeout(250);
  };
  const middle = async (q) => {
    const b = await page.locator(q).first().boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const offset = () =>
    page.evaluate(() => {
      const B = editor.engine.block;
      return B.getTimeOffset(B.findByName('Ring')[0]);
    });

  await test('phone: everything fits the screen', async () => {
    const stage = await page.locator('.stage').boundingBox();
    assert.ok(stage.width > 340, `stage is ${stage.width}`);
    for (const q of [
      '.nav [data-id="export"]',
      '.nav [data-id="project"]',
      '.controls [data-id="play"]',
      '.controls [data-id="ly.img.video.timeline.split"]',
      '.controls [data-id="fit"]',
    ]) {
      const b = await page.locator(q).boundingBox();
      assert.ok(b && b.x >= 0 && b.x + b.width <= 390, q);
    }
    await shot('phone');
  });
  await test('phone: a clip is tapped, then dragged', async () => {
    const [x, y] = await middle('.clip.shape');
    await swipe(x, y, 60, 0);
    assert.equal(await offset(), 0, 'a swipe over an unselected clip must not move it');
    await page.touchscreen.tap(...(await middle('.clip.shape')));
    await page.locator('.clip.shape.selected').waitFor();
    await swipe(...(await middle('.clip.shape')), 60, 0);
    assert.ok((await offset()) > 0.5);
  });
  await test('phone: sheets open one at a time and leave the stage in view', async () => {
    assert.equal(await page.locator('.dock [data-id="media"]').count(), 0, 'the dock is about the clip now');
    await page.locator('.dock [data-id="tab.basic"]').tap();
    await page.locator('.panel.right').waitFor();
    await page.waitForTimeout(250);
    await shot('phone-edit');
    const [sheet, stage] = [
      await page.locator('.panel.right').boundingBox(),
      await page.locator('.stage').boundingBox(),
    ];
    assert.ok(sheet.y >= stage.y + stage.height * 0.7, 'the stage stays visible');
    await page.locator('.dock [data-id="done"]').tap();
    await page.locator('.dock [data-id="text"]').tap();
    await page.locator('.panel.left').waitFor();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.panel').count(), 1);
    await shot('phone-text');
    for (const id of ['text', 'captions', 'templates']) {
      if (id !== 'text') {
        await page.locator('.dock button', { hasText: new RegExp(id, 'i') }).tap();
        await page.waitForTimeout(300);
      }
      const b = await page.locator('.panel.left').boundingBox();
      assert.ok(
        b.y >= stage.y + stage.height * 0.7 && b.x >= 0 && b.x + b.width <= page.viewportSize().width,
        `${id} opens under the picture, inside the screen`,
      );
    }
    await page.locator('.dock [data-id="text"]').tap();
    await page.waitForTimeout(300);
    const n = await page.locator('.clip.text').count();
    await page.locator('.card.text button').nth(4).tap();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.clip.text').count(), n + 1);
    assert.equal(await page.locator('.panel').count(), 0, 'the sheet steps aside');
  });
  await test('phone: moves things on the stage and pinches the timeline', async () => {
    const at = () =>
      page.evaluate(() => {
        const B = editor.engine.block;
        const [id] = B.findAllSelected();
        return B.getPositionY(id);
      });
    const before = await at();
    await swipe(...(await middle('.box')), 0, 30);
    assert.ok((await at()) > before + 50);
    const width = async () => (await page.locator('.clip.audio').boundingBox()).width;
    const w = await width();
    const y = (await middle('.ruler'))[1] + 60;
    await send('touchStart', [180, y], [240, y]);
    for (let i = 1; i <= 6; i++) {
      await send('touchMove', [180 - i * 10, y], [240 + i * 10, y]);
      await page.waitForTimeout(20);
    }
    await send('touchEnd');
    await page.waitForTimeout(200);
    assert.ok((await width()) > w * 2);
    await shot('phone-after');
  });
  await context.close();
}
