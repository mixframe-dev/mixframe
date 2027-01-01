/** Presets and feature switches: what shows, what goes away, and that nothing breaks on the way. Run through editor.test.mjs. */
import assert from 'node:assert/strict';

export async function presets({ test, open, ev, clip, shot, page, browser, url, watch }) {
  const P = () => page();
  const ids = (q) =>
    P()
      .locator(q)
      .evaluateAll((l) => l.map((x) => x.dataset.id));
  const dock = () => ids('.dock .button');
  const bar = () => ids('.controls .button');
  const settle = () => P().waitForTimeout(120);
  /** Buttons and fields a person sees at once. */
  const load = () =>
    P().evaluate(() => {
      const r = editor.root.shadowRoot;
      return [...r.querySelectorAll('button, input, select, textarea')].filter((e) =>
        e.checkVisibility({ opacityProperty: true }),
      ).length;
    });

  await test('ui: each preset shows less than the next', async () => {
    const seen = {};
    for (const p of ['minimal', 'default', 'advanced']) {
      await open(`?ui=${p}&side=design`);
      await clip('Dawn').click();
      await settle();
      seen[p] = { n: await load(), dock: await dock(), bar: await bar() };
      await shot(`preset-${p}`);
    }
    assert.deepEqual(seen.minimal.dock, ['media', 'text', 'audio']);
    assert.deepEqual(seen.default.dock, [
      'media',
      'text',
      'captions-panel',
      'templates',
      'looks',
      'generate',
    ]);
    assert.ok(
      (seen.advanced.dock.includes('transitions') && seen.advanced.bar.includes('nle.timeline.scopes')) ||
        seen.advanced.bar.length > seen.default.bar.length + 5,
    );
    assert.ok(seen.minimal.n < seen.default.n && seen.default.n < seen.advanced.n, JSON.stringify(seen));
    console.log(`      controls in view: ${seen.minimal.n}, ${seen.default.n}, ${seen.advanced.n}`);
  });
  await test('ui: nothing is cut off in the panel or the bars', async () => {
    for (const p of ['minimal', 'default', 'advanced']) {
      for (const name of ['Dawn', 'Morning light', 'Ring', 'Low hum']) {
        await open(`?ui=${p}&side=design`);
        await clip(name).first().click();
        await settle();
        const over = await P().evaluate(() => {
          const r = editor.root.shadowRoot;
          const out = [];
          for (const q of ['.nav', '.controls', '.panel.right', '[data-id="clip"] > [role="tablist"]']) {
            const box = r.querySelector(q)?.getBoundingClientRect();
            if (box) {
              for (const b of r.querySelectorAll(`${q} button`)) {
                const c = b.getBoundingClientRect();
                if (c.width && (c.right > box.right + 1 || c.left < box.left - 1)) {
                  out.push(`${q}: ${b.textContent || b.dataset.id}`);
                }
              }
            }
          }
          return out;
        });
        assert.deepEqual(over, [], `${p}, ${name}`);
      }
    }
  });
  await test('ui: a feature turned off is gone everywhere, and comes back', async () => {
    await open('?ui=default&side=design');
    await ev(() =>
      editor.ui.setFeatures({
        shapes: false,
        animations: true,
        transitions: false,
        color: false,
        contextMenu: false,
      }),
    );
    await settle();
    assert.ok(!(await dock()).includes('shapes'));
    assert.equal(await P().locator('.join').count(), 0);
    await clip('Dawn').click();
    assert.equal(await P().getByRole('tab', { name: 'Color' }).count(), 0);
    await clip('Dawn').click({ button: 'right' });
    assert.equal(await P().locator('.menu.context').count(), 0);
    await P().locator('.dock [data-id="looks"]').click();
    assert.deepEqual(await P().locator('.panel.left [role=tab]').allTextContents(), ['Effects', 'Animate']);
    await ev(() => editor.ui.setPreset('advanced'));
    await settle();
    assert.ok(!(await dock()).includes('shapes'), 'a preset does not undo a choice');
    await ev(() => editor.ui.setFeature('shapes', null));
    await settle();
    assert.ok((await dock()).includes('shapes'));
    assert.match(
      await ev(() => {
        try {
          editor.ui.setFeatures({ shape: false });
          return '';
        } catch (e) {
          return e.message;
        }
      }),
      /no feature called "shape"/,
    );
  });
  await test('ui: every feature can be turned off by itself in every preset', async () => {
    await open('?ui=default&side=design');
    const all = await ev(() => editor.ui.listFeatures().map((f) => f.id));
    for (const p of ['minimal', 'default', 'advanced']) {
      await ev((p) => editor.ui.setPreset(p), p);
      for (const f of all) {
        for (const on of [false, true, null]) {
          await ev(([f, on]) => editor.ui.setFeature(f, on), [f, on]);
          for (const name of f === all[0]
            ? ['Dawn', 'Ring', 'Low hum', 'Morning light']
            : ['Dawn', 'Morning light']) {
            await ev((n) => B.select(byName(n) ?? B.findByType('text')[0]), name);
          }
          await P().waitForTimeout(10);
          assert.equal(await P().locator('.note.error').count(), 0, `${p}: ${f} ${on}`);
        }
      }
    }
    await ev((all) => editor.ui.setFeatures(Object.fromEntries(all.map((f) => [f, false]))), all);
    await settle();
    assert.deepEqual(await dock(), []);
    await shot('all-off');
  });
  await test('ui: a switched-off tool cannot stay in hand, and its keys rest', async () => {
    await open('?ui=default&side=design');
    await clip('Dawn').click();
    await P().keyboard.press('b');
    assert.equal(await ev(() => editor.ui.getGlobalStateValue('nle.tool')), 'ripple');
    await ev(() => editor.ui.setPreset('minimal'));
    assert.equal(await ev(() => editor.ui.getGlobalStateValue('nle.tool')), 'select');
    await P().keyboard.press('b');
    assert.equal(await ev(() => editor.ui.getGlobalStateValue('nle.tool')), 'select');
    await P().keyboard.press('Control+Shift+p');
    await settle();
    assert.equal(await P().locator('.palette').count(), 0);
    assert.ok(
      await ev(() => editor.commands.run('clip.adjustment').then(() => true)),
      'code can still do what the interface leaves out',
    );
  });
  await test('ui: the Tools menu does what the buttons did', async () => {
    await open('?ui=default&side=design');
    await clip('Ring').click();
    const pick = async (id) => {
      await P().locator('.controls [data-id="more"]').click();
      await P().locator(`.menu [data-id="${id}"]`).click();
      await settle();
    };
    const n = await ev(() => B.findByName('Ring').length);
    await pick('duplicate');
    assert.equal(await P().locator('.clip.shape').count(), n + 1);
    await pick('adjustment');
    assert.equal(await P().locator('.clip.adjustment').count(), 1);
    await pick('mixer');
    assert.ok(await P().locator('.desk').isVisible());
    await pick('tool.razor');
    assert.equal(await ev(() => editor.ui.getGlobalStateValue('nle.tool')), 'razor');
    await P().keyboard.press('v');
    await ev(() => B.select(B.findByType('text')[0]));
    assert.equal(await P().locator('.row.keys').count(), 0);
    await pick('lanes');
    assert.ok((await P().locator('.row.keys').count()) > 0);
  });
  await test('ui: the assistant opens and closes from the bar', async () => {
    await open('?ui=default');
    assert.equal(await P().locator('.nav [data-id="assistant"]').count(), 0, 'not without a language model');
    await P().evaluate(() => editor.providers.register('llm', testing.scriptedModel([])));
    await P().locator('.nav [data-id="assistant"]').click();
    await P().locator('.assistant').waitFor();
    await shot('assistant-default');
    await P().locator('.panel.right > header button').click();
    assert.equal(await P().locator('.assistant').count(), 0);
  });
  await test('ui: the View menu changes the preset', async () => {
    await open('?ui=default&side=design');
    await P().locator('.nav [data-id="preset"]').click();
    await shot('view-menu');
    await P().locator('.menu [data-id="minimal"]').click();
    await settle();
    assert.equal(await ev(() => editor.ui.getPreset()), 'minimal');
    assert.equal((await dock()).length, 3);
  });
  await test('ui: every preset fits a phone', async () => {
    const context = await browser.newContext({
      reducedMotion: 'reduce',
      viewport: { width: 375, height: 700 },
      hasTouch: true,
      isMobile: true,
    });
    const p = await context.newPage();
    watch(p);
    for (const preset of ['minimal', 'default', 'advanced']) {
      await p.goto(`${url}?ui=${preset}&sample=launch`);
      await p.waitForFunction('window.editor?.engine');
      await p.waitForTimeout(700);
      for (const name of [null, 'Dawn', 'Morning']) {
        if (await p.locator('.dock [data-id="done"]').count()) {
          await p.locator('.dock [data-id="done"]').tap();
        }
        if (name) {
          await p.locator('.clip', { hasText: name }).first().tap();
        }
        await p.waitForTimeout(150);
        const over = await p.evaluate(() =>
          [...editor.root.shadowRoot.querySelectorAll('.nav button, .controls button')]
            .filter((b) => {
              const r = b.getBoundingClientRect();
              return r.width && (r.right > innerWidth + 1 || r.left < -1);
            })
            .map((b) => b.dataset.id),
        );
        assert.deepEqual(over, [], `${preset} ${name}`);
        if (name) {
          for (const id of await p
            .locator('.dock [data-id^="tab."]')
            .evaluateAll((l) => l.map((x) => x.dataset.id))) {
            await p.locator(`.dock [data-id="${id}"]`).tap();
            await p.locator('.panel.right').waitFor();
            assert.equal(await p.locator('.note.error').count(), 0);
            assert.ok((await p.locator('.panel.right .section').count()) > 0, id);
          }
        }
      }
    }
    await context.close();
  });
}
