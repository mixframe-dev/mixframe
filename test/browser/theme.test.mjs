/** The theme prop: every way in, on the real interface. */
import assert from 'node:assert/strict';

export async function theme({ test, open, ev, shot, page: P }) {
  const wait = (ms = 250) => P().waitForTimeout(ms);
  const css = (sel, prop) =>
    ev(
      ([sel, prop]) =>
        getComputedStyle(
          sel === 'editor'
            ? editor.root.shadowRoot.querySelector('.editor')
            : editor.root.shadowRoot.querySelector(sel),
        )[prop],
      [sel, prop],
    );
  const go = '.nav .button.accent';
  await test('theme: colors, corners, font and sizes from one object, and back', async () => {
    await open('?ui=default');
    const was = await css('editor', 'backgroundColor');
    await ev(() =>
      editor.ui.setTheme({
        mode: 'dark',
        accent: '#5b8cff',
        background: '#0d1220',
        radius: 14,
        font: 'Georgia',
        fontSize: 14,
        controlHeight: 34,
        clips: { video: '#ff0000' },
      }),
    );
    await wait();
    assert.equal(await css('editor', 'backgroundColor'), 'rgb(13, 18, 32)');
    assert.equal(await css(go, 'backgroundColor'), 'rgb(91, 140, 255)');
    assert.equal(await css(go, 'color'), 'rgb(0, 0, 0)');
    assert.equal(await css(go, 'height'), '34px');
    assert.equal(await css('.panel.left', 'borderRadius'), '14px');
    assert.match(await css('editor', 'fontFamily'), /Georgia/);
    assert.equal(await css('editor', 'fontSize'), '14px');
    await shot('theme-cobalt');
    // A name switches light and dark and keeps the brand's colors.
    await ev(() => editor.ui.setTheme('light'));
    await wait();
    assert.equal(await css(go, 'backgroundColor'), 'rgb(91, 140, 255)');
    assert.equal(await ev(() => editor.ui.getTheme()), 'light');
    await ev(() => editor.ui.setTheme({ mode: 'dark' }));
    await wait();
    assert.equal(await css(go, 'backgroundColor'), 'rgb(10, 120, 240)');
    await ev(() => editor.ui.setTheme({ mode: 'dark' }));
    await wait();
    assert.equal(await css('editor', 'backgroundColor'), was);
  });
  await test('theme: each look keeps its text readable', async () => {
    for (const id of ['dark', 'light', 'premiere', 'final-cut', 'avid', 'brand']) {
      await open(`?ui=default&theme=${id}`);
      await P().locator('.timeline .clip').first().click();
      await wait(300);
      await shot(`theme-${id}`);
      const poor = await ev(() => {
        const root = editor.root.shadowRoot;
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgba = (s) => {
          c.clearRect(0, 0, 1, 1);
          c.fillStyle = s;
          c.fillRect(0, 0, 1, 1);
          return [...c.getImageData(0, 0, 1, 1).data].map((v) => v / 255);
        };
        const lum = ([r, g, b]) =>
          [r, g, b]
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
            .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        const behind = (el) => {
          const l = [];
          for (let e = el; e; e = e.parentElement) {
            l.push(rgba(getComputedStyle(e).backgroundColor));
          }
          return l
            .reverse()
            .reduce((b, [r, g, bl, a]) => b.map((v, i) => v * (1 - a) + [r, g, bl][i] * a), [0, 0, 0]);
        };
        const out = [];
        for (const el of root.querySelectorAll('.nav *, .dock *, .panel *, .controls *, .head *, .ruler *')) {
          const said = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
          if (
            !said ||
            !el.checkVisibility({ opacityProperty: true }) ||
            el.closest(':disabled, .art, .scene, .card, .swatch')
          ) {
            continue;
          }
          const s = getComputedStyle(el);
          const b = behind(el);
          const f = rgba(s.color);
          const x = lum(b);
          const y = lum(f);
          const r = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
          if (r < 3.4) {
            out.push(`${el.textContent.trim().slice(0, 20)} ${r.toFixed(2)}`);
          }
        }
        return [...new Set(out)];
      });
      assert.deepEqual(poor, [], id);
    }
  });
  await test('theme: on the element, as an attribute, as a property, and later on', async () => {
    await open('?empty');
    const r = await ev(async () => {
      await testing.element();
      const make = async (f) => {
        const e = document.createElement('mixframe-editor');
        e.style.cssText = 'position:fixed;inset:0;width:900px;height:600px';
        f(e);
        document.body.append(e);
        await e.ready;
        await new Promise((r) => setTimeout(r, 100));
        return e;
      };
      const bg = (e) => getComputedStyle(e.shadowRoot.querySelector('.editor')).backgroundColor;
      const soon = () => new Promise((r) => setTimeout(r, 100));
      const a = await make((e) => e.setAttribute('theme', '{"background":"#010203"}'));
      const one = bg(a);
      a.setAttribute('theme', '{"background":"#040506"}');
      await soon();
      const two = bg(a);
      a.theme = { background: '#070809' };
      await soon();
      const three = bg(a);
      a.remove();
      const b = await make((e) => {
        e.theme = { mode: 'light', background: '#0a0b0c' };
      });
      const four = [bg(b), b.editor.ui.getTheme()];
      b.remove();
      return [one, two, three, ...four];
    });
    assert.deepEqual(r, ['rgb(1, 2, 3)', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)', 'rgb(10, 11, 12)', 'light']);
  });
  await test('theme: as a prop of the Vue component, and it follows changes', async () => {
    await open('?empty');
    const r = await ev(async () => {
      const [{ createApp, h, ref, reactive }, { Editor }] = await testing.vue();
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:900px;height:600px';
      document.body.append(host);
      const theme = ref(reactive({ background: '#010203', accent: '#00ff00' }));
      const bg = () =>
        getComputedStyle(
          (
            host.querySelector('*').shadowRoot ?? host.querySelector('*').firstElementChild.shadowRoot
          ).querySelector('.editor'),
        ).backgroundColor;
      const soon = () => new Promise((r) => setTimeout(r, 150));
      let ready;
      const on = new Promise((r) => {
        ready = r;
      });
      const app = createApp({ render: () => h(Editor, { theme: theme.value, onReady: ready }) });
      app.mount(host);
      await on;
      await soon();
      const one = bg();
      theme.value.background = '#040506';
      await soon();
      const two = bg();
      theme.value = { background: '#070809' };
      await soon();
      const three = bg();
      app.unmount();
      host.remove();
      return [one, two, three];
    });
    assert.deepEqual(r, ['rgb(1, 2, 3)', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)']);
  });
  await test('theme: the looks of other editors come by name, and light goes back to plain', async () => {
    await open('?empty');
    const seen = {};
    for (const id of ['premiere', 'final-cut', 'avid']) {
      await ev((id) => editor.ui.setTheme(id), id);
      await wait(80);
      seen[id] = [await css('editor', 'backgroundColor'), await css('.timeline', 'borderRadius')];
    }
    assert.deepEqual(seen, {
      premiere: ['rgb(20, 20, 20)', '4px'],
      'final-cut': ['rgb(18, 18, 19)', '7px'],
      avid: ['rgb(28, 28, 28)', '0px'],
    });
    await ev(() => editor.ui.setTheme('light'));
    await wait(80);
    assert.equal(await css('.timeline', 'borderRadius'), '14px');
    await assert.rejects(
      ev(() => editor.ui.setTheme('nope')),
      /premiere/,
    );
  });
  await test('colors: clips take the theme’s, a project its own; saved, undone and shown in the project panel', async () => {
    await open('?ui=default&theme=avid');
    const tone = (kind) =>
      ev(
        (k) =>
          getComputedStyle(editor.root.shadowRoot.querySelector(`.timeline .clip.${k}`))
            .getPropertyValue('--tone')
            .trim(),
        kind,
      );
    assert.equal(await tone('audio'), '#5d56d6');
    await P().locator('.nav [data-id="project"]').click();
    await P().locator('.menu [data-id="colors"]').click();
    await P().locator('[data-kind="audio"] .pickkind').click();
    await P().locator('[data-kind="audio"] [data-color="green"]').click();
    await wait();
    await shot('clip-colors');
    assert.equal(await tone('audio'), '#6cbf6c');
    assert.match(
      await ev(
        () =>
          editor.root.shadowRoot.querySelector('.binrow i.dot, .binrow button.dot')?.getAttribute('style') ??
          '',
      ),
      /var\(--clip-/,
    );
    const saved = await ev(() => editor.engine.scene.saveToString());
    await P().locator('[data-kind="audio"] [data-id="reset"]').click();
    await wait();
    assert.equal(await tone('audio'), '#5d56d6');
    await ev(() => editor.engine.editor.undo());
    await wait();
    assert.equal(await tone('audio'), '#6cbf6c');
    await ev(() => editor.edits.colors.reset());
    await ev((s) => editor.engine.scene.loadFromString(s), saved);
    await wait(600);
    assert.equal(await tone('audio'), '#6cbf6c');
    await ev(() => editor.ui.setTheme('premiere'));
    await wait();
    assert.equal(await tone('audio'), '#6cbf6c');
    assert.equal(await tone('text'), '#e384e3');
    assert.deepEqual(
      await ev(() => editor.commands.run('project.clip-colors', { audio: null, video: 'rebeccapurple' })),
      { video: 'rebeccapurple' },
    );
    await assert.rejects(
      ev(() => editor.commands.run('project.clip-colors', { video: 'red;}' })),
      /not a color/,
    );
  });
  await test('layout: the title sits left and grows up to the buttons', async () => {
    await open('?ui=default');
    const t = P().locator('.nav input[data-fit]');
    const box = () => t.boundingBox();
    const right = async () =>
      (
        await P()
          .locator(
            '.nav [data-id="ly.img.pageFormat.navigationBar"], .nav [data-id="format"], .nav .spacer + * button',
          )
          .first()
          .boundingBox()
      ).x;
    const a = await box();
    assert.ok(a.x < 130, `title at ${a.x}`);
    await t.fill('A much longer name for this film, the third cut');
    await wait();
    const b = await box();
    assert.ok(b.width > a.width + 120);
    assert.equal(await t.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true, 'all of it shows');
    await t.fill('Endless '.repeat(60));
    await wait();
    const c = await box();
    const first = await P()
      .locator('.nav button')
      .evaluateAll(
        (l, x) => Math.min(...l.map((e) => e.getBoundingClientRect().left).filter((v) => v > x)),
        c.x + 40,
      );
    assert.ok(c.x + c.width <= first, `${c.x + c.width} runs into ${first}`);
    assert.ok(first - c.x - c.width < 40, 'uses the room there is');
    await shot('title-long');
    const lap = await P()
      .locator('.nav .button')
      .evaluateAll((l) => {
        const r = l.map((e) => e.getBoundingClientRect()).filter((b) => b.width);
        return r.slice(1).some((b, i) => b.left < r[i].right - 1);
      });
    assert.equal(lap, false, 'no button gives way');
    const exp = await P().locator('.nav [data-id="export"]').boundingBox();
    assert.ok(exp.x + exp.width <= 1441);
  });
  await test('layout: each viewer has its own zoom', async () => {
    await open('?ui=advanced');
    assert.equal(await P().locator('.canvas-bar [data-id="zoom"]').count(), 0);
    await P().locator('.program .zoom-pick').selectOption('0.5');
    await wait();
    assert.equal(await ev(() => editor.engine.scene.getZoomLevel()), 0.5);
    await P()
      .locator('.timeline .clip')
      .filter({ hasText: 'Tide' })
      .first()
      .dblclick({ position: { x: 90, y: 24 } });
    await wait(500);
    const v = P().locator('.source video');
    const was = (await v.boundingBox()).width;
    await P().locator('.source .zoom-pick').selectOption('1');
    await wait();
    assert.ok(Math.abs((await v.boundingBox()).width - (await v.evaluate((e) => e.videoWidth))) < 2);
    assert.equal(await ev(() => editor.engine.scene.getZoomLevel()), 0.5, 'the other viewer stays');
    await shot('zoom-source');
    await P().locator('.source .zoom-pick').selectOption('0');
    await wait();
    assert.ok(Math.abs((await v.boundingBox()).width - was) < 2);
    await P().locator('.program .zoom-pick').selectOption('0');
    await wait();
    assert.equal(await ev(() => editor.engine.scene.isFitted), true);
  });
  await test('motion: panels, viewers, windows and menus glide, and end where they belong', async () => {
    const context = await P()
      .context()
      .browser()
      .newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    const p = await context.newPage();
    await p.goto(P().url().split('?')[0] + '?ui=advanced&sample=launch');
    await p.waitForFunction('window.editor?.engine');
    await p.waitForTimeout(1500);
    /** The sizes something goes through after an action. */
    const film = (sel, run) =>
      p.evaluate(
        async ([sel, run]) => {
          const root = editor.root.shadowRoot;
          const out = [];
          (0, eval)(run);
          const t0 = performance.now();
          while (performance.now() - t0 < 700) {
            await new Promise(requestAnimationFrame);
            const e = root.querySelector(sel);
            out.push(
              e
                ? {
                    x: Math.round(e.getBoundingClientRect().x),
                    w: Math.round(e.getBoundingClientRect().width),
                    o: Number(getComputedStyle(e).opacity),
                  }
                : null,
            );
          }
          return out;
        },
        [sel, run],
      );
    const steps = (l, k) => new Set(l.filter(Boolean).map((x) => x[k])).size;
    const open_ = await film('.panel.right', "editor.ui.setGlobalStateValue('nle.side', 'design')");
    assert.ok(steps(open_, 'x') > 4, 'the inspector slides in');
    const shut = await film('.panel.right', "editor.ui.setGlobalStateValue('nle.side', null)");
    assert.ok(steps(shut, 'x') > 4);
    assert.equal(shut.at(-1), null);
    const src = await film(
      '.pane.from',
      "editor.ui.setGlobalStateValue('nle.source', { uri: 'surf.mp4', kind: 'video', name: 'surf', width: 1280, height: 720, duration: 8 })",
    );
    assert.ok(steps(src, 'w') > 4, 'the source opens up');
    const gone = await film('.pane.from', "editor.actions.run('source.close')");
    assert.ok(steps(gone, 'w') > 4);
    assert.equal(gone.at(-1), null);
    await p.evaluate(() =>
      editor.engine.store.select([
        editor.engine.store.all().find((b) => b.name === 'Tide' && b.parent !== null).id,
      ]),
    );
    const win = await film('.quick', "editor.ui.setGlobalStateValue('nle.quick', 'speed')");
    assert.ok(steps(win, 'o') > 3);
    const away = await film('.quick', "editor.ui.setGlobalStateValue('nle.quick', null)");
    assert.equal(away.at(-1), null);
    await context.close();
  });
}
