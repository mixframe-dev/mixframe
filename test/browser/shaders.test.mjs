/** Shaders people write themselves: what they are given, what they draw, and that they travel with the project. */
import assert from 'node:assert/strict';

export async function shaders({ test, open, ev, shot, page: P }) {
  const wait = (ms = 200) => P().waitForTimeout(ms);
  const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} instead of ${b}`);
  const svg = (inner, w = 1920, h = 1080) =>
    `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inner}</svg>`)}`;
  /** A picture filling the frame, called `pic`, with one shader on it, called `fx`. */
  const put = (inner, code, w = 1920, h = 1080, settings) =>
    ev(
      async ([uri, code, w, h, settings]) => {
        for (const t of B.getChildren(E.page())) {
          B.destroy(t);
        }
        const id = await editor.commands.run('clip.media', {
          uri,
          kind: 'image',
          width: w,
          height: h,
          start: 0,
          duration: 4,
        });
        window.pic = id;
        B.setPosition(id, (1920 - w) / 2, (1080 - h) / 2);
        B.setSize(id, w, h);
        if (code) {
          for (const p of E.shaders.list()) {
            E.shaders.remove(p.id);
          }
          const s = E.shaders.write({ code, settings, label: 'Mine' });
          window.fx = B.createEffect(E.shaders.typeOf(s, 'effect').split('/')[1], true);
          B.appendEffect(id, window.fx);
        }
      },
      [svg(inner, w, h), code, w, h, settings],
    );
  const see = (points, time = 0) =>
    ev(
      async ([points, time]) => {
        const b = await createImageBitmap(
          await B.export(E.page(), { mimeType: 'image/png', time, targetHeight: 1080 }),
        );
        const c = new OffscreenCanvas(b.width, b.height).getContext('2d');
        c.drawImage(b, 0, 0);
        return points.map(([x, y]) => [...c.getImageData(x, y, 1, 1).data].slice(0, 3));
      },
      [points, time],
    );
  const same = (got, want, t, m) =>
    got.forEach((c, i) => c.forEach((v, k) => near(v, want[i][k], t, `${m} at ${i}`)));
  const quarters =
    '<rect width="960" height="540" fill="#f00"/><rect x="960" width="960" height="540" fill="#0f0"/><rect y="540" width="960" height="540" fill="#00f"/><rect x="960" y="540" width="960" height="540" fill="#fff"/>';

  await test('shaders: a picture comes through untouched, the right way up', async () => {
    await open('?empty&ui=advanced');
    const at = [
      [200, 200],
      [1700, 200],
      [200, 900],
      [1700, 900],
      [958, 100],
      [962, 100],
    ];
    const want = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 255],
      [255, 0, 0],
      [0, 255, 0],
    ];
    await put(
      quarters,
      'void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p / iResolution.xy); }',
    );
    same(await see(at), want, 1, 'through');
    // The origin is at the bottom left, as everywhere shaders are shared.
    await put(
      quarters,
      'void mainImage(out vec4 c, in vec2 p) { vec2 uv = p / iResolution.xy; c = vec4(uv, 0.0, 1.0); }',
    );
    const g = await see([
      [0, 1079],
      [1919, 0],
      [960, 540],
    ]);
    same(
      g,
      [
        [0, 0, 0],
        [255, 255, 0],
        [128, 127, 0],
      ],
      1,
      'uv',
    );
    await put(
      quarters,
      'void mainImage(out vec4 c, in vec2 p) { c = vec4(iResolution.xy / 2000.0, float(iFrame) / 100.0, 1.0); }',
    );
    same(await see([[5, 5]], 1), [[245, 138, 77]], 1, 'resolution and frame');
    await put(
      quarters,
      'void mainImage(out vec4 c, in vec2 p) { c.rgb = vec3(fract(iTime), iTimeDelta * 10.0, iChannelResolution[0].x / 3840.0); }',
    );
    same(await see([[5, 5]], 0.5), [[128, 85, 128]], 2, 'time, and alpha left alone is opaque');
  });
  await test('shaders: they follow a clip that is moved, scaled, turned and partly off screen', async () => {
    await put(
      '<rect width="400" height="200" fill="#808080"/>',
      'void mainImage(out vec4 c, in vec2 p) { vec2 uv = p / iResolution.xy; c = vec4(uv, 0.0, 1.0); }',
      400,
      200,
    );
    same(
      await see([
        [761, 638],
        [1158, 441],
        [750, 540],
        [1170, 540],
      ]),
      [
        [1, 1, 0],
        [254, 254, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      3,
      'small',
    );
    await ev(() => {
      B.setPosition(pic, 100, 100);
      B.setSize(pic, 200, 400);
      B.setRotation(pic, Math.PI / 2);
    });
    await wait();
    // A quarter turn clockwise: its bottom left is now at the top left.
    const [tl, tr, br, bl] = await see([
      [3, 203],
      [396, 203],
      [396, 396],
      [3, 396],
    ]);
    near(tl[0], 0, 5, 'turned: x runs down');
    near(tl[1], 0, 5, 'turned: bottom is left');
    near(tr[1], 255, 5, 'turned: top is right');
    near(br[0], 255, 5, 'turned');
    near(bl[0], 255, 5, 'turned');
    near(bl[1], 0, 5, 'turned');
    await ev(() => {
      B.setRotation(pic, 0);
      B.setSize(pic, 1920, 1080);
      B.setPosition(pic, -960, 0);
    });
    await wait();
    near((await see([[0, 500]]))[0][0], 128, 2, 'the part off screen still counts');
  });
  await test('shaders: a clip keeps its shape, and colors come without alpha in them', async () => {
    await put(
      '<circle cx="960" cy="540" r="300" fill="#ff8000" fill-opacity="0.5"/>',
      'void mainImage(out vec4 c, in vec2 p) { vec4 t = texture(iChannel0, p / iResolution.xy); c = vec4(1.0 - t.rgb, t.a); }',
    );
    same(
      await see([
        [960, 540],
        [100, 100],
      ]),
      [
        [0, 64, 128],
        [0, 0, 0],
      ],
      2,
      'half clear',
    );
  });
  await test('shaders: settings are properties, and can be keyframed', async () => {
    await put(
      quarters,
      'void mainImage(out vec4 c, in vec2 p) { c = vec4(tint.rgb * strength, 1.0); if (mode == 1) c = vec4(1.0); if (count == 3) c.b = 1.0; if (flip) c = vec4(0.0, 1.0, 0.0, 1.0); }',
      1920,
      1080,
      {
        type: 'object',
        properties: {
          strength: { type: 'number', minimum: 0, maximum: 2, default: 0.25 },
          tint: { type: 'string', format: 'color', default: '#ff8000' },
          mode: { type: 'string', enum: ['soft', 'hard', 'none'] },
          count: { type: 'integer', minimum: 0, maximum: 5, default: 0 },
          flip: { type: 'boolean' },
        },
      },
    );
    const p = await ev(() => {
      const t = B.getType(fx).slice(13);
      return {
        t,
        all: B.findAllProperties(fx).map((x) => x.replace(`${t}/`, '')),
        types: ['strength', 'tint', 'mode', 'count', 'flip'].map((n) => B.getPropertyType(`${t}/${n}`)),
        values: B.getEnumValues(`${t}/mode`),
      };
    });
    assert.deepEqual(p.all.sort(), ['count', 'effect/enabled', 'flip', 'mode', 'strength', 'tint']);
    assert.deepEqual(p.types, ['Float', 'Color', 'Enum', 'Int', 'Bool']);
    assert.deepEqual(p.values, ['soft', 'hard', 'none']);
    same(await see([[5, 5]]), [[64, 32, 0]], 1, 'defaults');
    await ev(() => B.setInt(fx, 'effect/custom_shader/parameter/int/count', 3));
    same(await see([[5, 5]]), [[64, 32, 255]], 1, 'whole number');
    await ev(() => B.setBool(fx, 'effect/custom_shader/parameter/bool/flip', true));
    same(await see([[5, 5]]), [[0, 255, 0]], 1, 'switch');
    await ev(() => {
      B.setInt(fx, 'effect/custom_shader/parameter/int/count', 0);
      B.setBool(fx, 'effect/custom_shader/parameter/bool/flip', false);
    });
    await ev(() => {
      const t = B.getType(fx).slice(13);
      B.setFloat(fx, 'effect/custom_shader/parameter/float/strength', 1);
      B.setColor(fx, `${t}/tint`, { r: 0, g: 0, b: 1, a: 1 });
    });
    same(await see([[5, 5]]), [[0, 0, 255]], 1, 'set');
    await ev(() => {
      const t = B.getType(fx).slice(13);
      const k = (time, value) => ({
        time,
        value: { type: 'Float', value },
        easing: { type: 'Preset', preset: 'Linear' },
      });
      B.setTimedKeyframes(fx, `${t}/strength`, [k(0, 0), k(2, 1)]);
    });
    same(await see([[5, 5]], 1), [[0, 0, 128]], 2, 'animated');
    await ev(() => B.setEnum(fx, `${B.getType(fx).slice(13)}/mode`, 'hard'));
    same(await see([[5, 5]], 1), [[255, 255, 255]], 0, 'choice');
    // New code, same settings where they still fit.
    await ev(() => editor.engine.editor.addUndoStep());
    await ev(() =>
      E.shaders.write({
        id: 'mine',
        code: 'uniform float strength;\nuniform vec4 other; // = vec4(0.0, 1.0, 0.0, 1.0)\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(strength, other.g, 0.0, 1.0); }',
      }),
    );
    same(await see([[5, 5]], 1), [[128, 255, 0]], 2, 'replaced');
    await ev(() => {
      editor.engine.editor.addUndoStep();
      editor.engine.editor.undo();
    });
    assert.equal(
      await ev(() => B.findAllProperties(fx).some((k) => k.endsWith('/tint'))),
      true,
      'undo brings the old code back',
    );
    same(await see([[5, 5]], 1), [[255, 255, 255]], 0, 'and draws it');
  });
  await test('shaders: several passes, images and how they are read', async () => {
    const stripes = svg(
      '<rect width="1" height="2" fill="#f00"/><rect x="1" width="1" height="2" fill="#00f"/>',
      2,
      2,
    );
    await put(quarters, null);
    await ev(async (stripes) => {
      B.registerCustomShaderProgram('two', {
        commonSource: 'float twice(float v) { return v * 2.0; }',
        passes: [
          {
            name: 'A',
            source: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(-1.5, p.x, 7.0, 1.0); }',
            width: 8,
            height: 4,
          },
          {
            name: 'B',
            source:
              'void mainImage(out vec4 c, in vec2 p) { c = texelFetch(iChannel0, ivec2(3, 1), 0); c.x += twice(1.0); }',
            channels: [{ source: 'currentPass', name: 'A', filter: 'nearest' }],
          },
          {
            name: 'Image',
            source:
              'void mainImage(out vec4 c, in vec2 p) { vec4 b = texture(iChannel0, vec2(0.5)); if (p.x < iResolution.x * 0.5) c = vec4(b.x, b.y / 7.0, b.z / 14.0, 1.0); else c = texture(iChannel1, vec2(p.y / iResolution.y * 4.0, 0.5)); }',
            channels: [
              { source: 'currentPass', name: 'B' },
              { source: 'input', name: 'pattern', filter: 'nearest', wrap: 'repeat' },
            ],
          },
        ],
      });
      window.fx = B.createEffect('custom_shader', true);
      B.setCustomShaderProgram(fx, 'two');
      B.appendEffect(pic, fx);
      const f = B.createFill('image', true);
      B.setString(f, 'fill/image/imageFileURI', stripes);
      B.setCustomShaderInputs(fx, [{ name: 'pattern', source: f }]);
      window.inputs = B.getCustomShaderInputs(fx).map((x) => x.name + (x.source === f));
      window.of = B.getCustomShaderProgramId(fx);
    }, stripes);
    same(await see([[200, 500]]), [[128, 128, 128]], 2, 'buffers keep numbers beyond 0 to 1');
    same(
      await see([
        [1500, 1070],
        [1500, 930],
        [1500, 800],
        [1500, 660],
      ]),
      [
        [255, 0, 0],
        [0, 0, 255],
        [255, 0, 0],
        [0, 0, 255],
      ],
      2,
      'image, repeated',
    );
    assert.deepEqual(await ev(() => [window.inputs, window.of, B.findAllCustomShaderPrograms()]), [
      ['patterntrue'],
      'two',
      ['mine', 'two'],
    ]);
  });
  await test('shaders: mistakes are told, with their line, and change nothing', async () => {
    const fails = (f) =>
      ev(async (f) => {
        try {
          await new Function(`return (async () => { ${f} })()`)();
          return null;
        } catch (e) {
          return e.message;
        }
      }, f);
    assert.match(
      await fails(
        "E.shaders.write({ code: 'float a;\\n\\nvoid mainImage(out vec4 c, in vec2 p) {\\n  c = nope;\\n}' })",
      ),
      /line 4: nope: undeclared/,
    );
    assert.match(await fails("E.shaders.write({ code: 'void main() {}' })"), /mainImage/);
    assert.match(await fails("B.removeCustomShaderProgram('two')"), /still in use on 1 clip/);
    assert.match(await fails("B.getCustomShaderProgram('no')"), /no shader "no"/);
    assert.match(
      await fails(
        "B.replaceCustomShaderProgram('two', { passes: [{ name: 'Image', source: 'void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p); }', channels: [{ source: 'transition-outgoing' }] }] })",
      ),
      /in use as an effect/,
    );
    assert.match(
      await fails("B.registerCustomShaderProgram('two', B.getCustomShaderProgram('two'))"),
      /already/,
    );
    assert.equal(await ev(() => B.getCustomShaderProgram('two').passes.length), 3);
    await ev(() => {
      B.setCustomShaderProgram(fx, '');
    });
    same(await see([[200, 200]]), [[255, 0, 0]], 1, 'without a program the clip shows');
    assert.equal(await ev(() => B.getCustomShaderProgramId(fx)), '');
    await ev(() => B.removeCustomShaderProgram('two'));
  });
  await test('shaders: they are saved, copied and follow an original', async () => {
    await put(
      quarters,
      'uniform float k;\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(k, 0.0, 1.0, 1.0); }',
    );
    await ev(() => B.setFloat(fx, `${B.getType(fx).slice(13)}/k`, 1));
    const file = await ev(() => editor.engine.scene.saveToString());
    const clip = await ev(() => B.saveToString([pic]));
    await open('?empty&ui=advanced'); // A page that has never seen the shader.
    await ev(async (s) => {
      await editor.engine.scene.loadFromString(s);
    }, file);
    await wait(400);
    same(await see([[300, 300]]), [[255, 0, 255]], 1, 'loaded');
    assert.deepEqual(await ev(() => E.shaders.list().map((p) => p.label)), ['Mine']);
    await open('?empty&ui=advanced');
    await ev(async (s) => {
      const [id] = await B.loadFromString(s);
      const t = E.newTrack();
      B.appendChild(t, id);
      window.pic = id;
    }, clip);
    await wait(400);
    same(await see([[300, 300]]), [[255, 0, 255]], 1, 'pasted');
    assert.deepEqual(await ev(() => E.shaders.list().map((p) => p.label)), ['Mine']);
    // A copy of a reusable clip gets new code too, and another program put on the original.
    const g = await ev(async () => {
      B.convertToComponent(pic);
      const c = editor.engine.components.place(pic, 6);
      editor.engine.editor.addUndoStep();
      E.shaders.write({
        id: 'mine',
        code: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(0.0, 1.0, 0.0, 1.0); }',
      });
      editor.engine.editor.addUndoStep();
      const one = B.getType(B.getEffects(c)[0]) === B.getType(B.getEffects(pic)[0]);
      const other = E.shaders.write({
        code: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(0.0, 0.0, 1.0, 1.0); }',
        label: 'Other',
      });
      B.setCustomShaderProgram(B.getEffects(pic)[0], other);
      editor.engine.editor.addUndoStep();
      return [one, B.getCustomShaderProgramId(B.getEffects(c)[0]), B.getEffects(c).length];
    });
    assert.deepEqual(g, [true, 'other', 1]);
    same(await see([[300, 300]], 7), [[0, 0, 255]], 1, 'the copy');
  });
  await test('shaders: transitions between two clips, and at the end of one', async () => {
    const go = (code) =>
      ev(async (code) => {
        for (const t of B.getChildren(E.page())) {
          B.destroy(t);
        }
        const t = E.newTrack();
        const one = (c, start) => {
          const g = B.create('graphic', true);
          const f = B.createFill('color', true);
          B.setShape(g, B.createShape('rect', true));
          B.setFill(g, f);
          B.setColor(f, 'fill/color/value', c);
          B.setSize(g, 1920, 1080);
          B.setDuration(g, 2);
          B.appendChild(t, g);
          E.startAt(g, start);
          return g;
        };
        window.a = one({ r: 1, g: 0, b: 0, a: 1 }, 0);
        one({ r: 0, g: 0, b: 1, a: 1 }, 2);
        const s = E.shaders.write({ code, label: 'Cut', kind: 'transition' });
        E.transition(a, E.shaders.typeOf(s, 'transition').split('/')[1]);
        E.setTransitionDuration(a, 1);
        const x = B.getTransition(a);
        return {
          start: editor.engine.runtime.evaluator.end(a),
          type: B.getType(x),
          length: B.getDuration(x),
        };
      }, code);
    let r = await go(
      'void mainImage(out vec4 c, in vec2 p) { vec2 uv = p / iResolution.xy; c = uv.y > 1.0 - iProgress ? texture(iChannel1, uv) : texture(iChannel0, uv); }',
    );
    const mid = r.start - r.length / 2;
    same(
      await see(
        [
          [900, 100],
          [900, 1000],
        ],
        mid,
      ),
      [
        [0, 0, 255],
        [255, 0, 0],
      ],
      1,
      'from the top',
    );
    r = await go(
      'uniform float smoothness; // = 0.2\nvec4 transition(vec2 uv) { return mix(getFromColor(uv), getToColor(uv), step(uv.x, progress) + 0.0 * smoothness); }',
    );
    same(
      await see(
        [
          [300, 100],
          [1700, 1000],
        ],
        r.start - r.length / 2,
      ),
      [
        [0, 0, 255],
        [255, 0, 0],
      ],
      1,
      'the other way of writing them',
    );
    assert.match(r.type, /transition\/shader-/);
    await shot('shader-cut');
    await ev(() => {
      E.transition(a, null);
      E.edge(a, 'head', E.shaders.typeOf('cut', 'transition').split('/')[1]);
      E.setEdgeDuration(a, 'head', 1);
    });
    same(
      await see(
        [
          [300, 100],
          [1700, 1000],
        ],
        0.5,
      ),
      [
        [255, 0, 0],
        [0, 0, 0],
      ],
      1,
      'on its own',
    );
  });
  await test('shaders: written in the panel, seen at once', async () => {
    await put(quarters, null);
    await ev(() => {
      for (const p of E.shaders.list()) {
        if (!E.shaders.users(p.id).length) {
          E.shaders.remove(p.id);
        }
      }
      B.select(pic);
      editor.engine.editor.addUndoStep();
      editor.ui.setGlobalStateValue('nle.side', 'design');
    });
    await P().locator('.dock [data-id="effects"]').click();
    await P().locator('.card', { hasText: 'Write a shader' }).locator('button').first().click();
    const code = P().locator('[data-id="code"]');
    await code.waitFor();
    assert.equal(await ev(() => B.getEffects(pic).length), 1);
    assert.match(await code.inputValue(), /uniform float amount;/);
    await wait(500);
    await shot('shader-panel');
    assert.ok(
      await ev(() => {
        const b = editor.root.shadowRoot.querySelector('.program .editbar');
        return b.scrollWidth <= b.clientWidth + 1;
      }),
      'the viewer’s buttons fit',
    );
    await code.fill(
      'uniform float level; // = 0.25\nvoid mainImage(out vec4 c, in vec2 p) {\n  c = vec4(level, 0.0, 0.0, 1.0);\n}',
    );
    await wait(700);
    same(await see([[900, 500]]), [[64, 0, 0]], 1, 'typed');
    await P().getByRole('tab', { name: 'Effects', exact: true }).last().click();
    await wait(300);
    assert.equal((await P().getByText('Level', { exact: true }).count()) > 0, true, 'its slider shows');
    // Its control is described below the code.
    const row = P().locator('[data-setting="level"]');
    const box = (id) => row.locator(`[data-id="${id}"]`);
    const put1 = async (id, v) => {
      await box(id).fill(v);
      await box(id).press('Enter');
      await wait(300);
    };
    await put1('title', 'How red');
    await put1('maximum', '4');
    await put1('default', '9');
    assert.equal(await box('default').inputValue(), '4', 'the default stays in range');
    await put1('default', '0.25');
    await put1('minimum', 'x');
    assert.equal(await box('minimum').inputValue(), '0');
    assert.deepEqual(
      await ev(() => {
        const s = E.shaders.list()[0].settings.level;
        return [s.title, s.minimum, s.maximum, s.default];
      }),
      ['How red', 0, 4, 0.25],
    );
    assert.equal(
      (await P().getByText('How red', { exact: true }).count()) > 0,
      true,
      'renamed in the inspector',
    );
    await shot('shader-settings');
    await code.fill(
      'uniform int which;\nuniform float level;\nvoid mainImage(out vec4 c, in vec2 p) {\n  c = vec4(which == 1 ? 1.0 : level, 0.0, 0.0, 1.0);\n}',
    );
    await wait(700);
    assert.equal(await box('maximum').inputValue(), '4', 'kept while typing');
    const w = P().locator('[data-setting="which"]');
    await w.locator('[data-id="as-menu"]').click();
    await wait(300);
    await w.locator('[data-id="menu"]').fill('calm, loud');
    await w.locator('[data-id="menu"]').press('Enter');
    await wait(300);
    await ev(() => B.setEnum((fx = B.getEffects(pic)[0]), `${B.getType(fx).slice(13)}/which`, 'loud'));
    same(await see([[900, 500]]), [[255, 0, 0]], 1, 'a menu');
    await shot('shader-menu');
    await ev(() => B.setEnum(fx, `${B.getType(fx).slice(13)}/which`, 'calm'));
    await code.fill('void mainImage(out vec4 c, in vec2 p) {\n  c = vec4(nope);\n}');
    await wait(700);
    assert.match(await P().locator('.problems').innerText(), /Line 2.*nope/s);
    same(await see([[900, 500]]), [[64, 0, 0]], 1, 'what worked stays');
    await shot('shader-wrong');
    await P().locator('.problems button').first().click();
    assert.equal(
      await code.evaluate((a) => a.value.slice(a.selectionStart, a.selectionEnd)),
      '  c = vec4(nope);',
    );
    await code.press('Tab');
    assert.equal(await code.evaluate((a) => a.value.split('\n')[1]), '  ');
    await code.fill('void mainImage(out vec4 c, in vec2 p) { c = vec4(0.0, 1.0, 0.0, 1.0); }');
    await code.press('Escape');
    await wait(300);
    same(await see([[900, 500]]), [[0, 255, 0]], 1, 'on leaving the field');
    await P().keyboard.press('Control+z');
    await wait(500);
    same(await see([[900, 500]]), [[64, 0, 0]], 1, 'undo');
    assert.notEqual(
      await code.inputValue(),
      'void mainImage(out vec4 c, in vec2 p) { c = vec4(0.0, 1.0, 0.0, 1.0); }',
      'the code follows an undo',
    );
    // It is on the shelf for other clips, and a preset without shaders doesn't show any of it.
    await ev(() => editor.ui.closePanel('nle.panel.shader'));
    await P().locator('.dock [data-id="effects"]').click();
    await wait(400);
    assert.equal(await P().locator('.card', { hasText: 'My effect 1' }).count(), 1);
    await shot('shader-shelf');
    await ev(() => editor.ui.setFeature('shaders', false));
    await wait(500);
    assert.equal(await P().locator('.card', { hasText: 'Write a shader' }).count(), 0);
    assert.equal(await P().getByRole('button', { name: 'Edit the code' }).count(), 0);
    await ev(() => editor.ui.setFeature('shaders', true));
  });
  await test('shaders: commands for the assistant', async () => {
    await put(quarters, null);
    const r = await ev(async () => {
      const c = editor.commands;
      const a = await c.run('shader.write', {
        code: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0, 0.0, 1.0, 1.0); }',
        name: 'Pink',
        clips: [pic],
      });
      const l = await c.run('shader.list', {});
      let e = '';
      try {
        await c.run('shader.write', {
          code: 'void mainImage(out vec4 c, in vec2 p) { c = 1; }',
          shader: a.shader,
        });
      } catch (x) {
        e = x.message;
      }
      return { a, l, e };
    });
    assert.equal(r.a.blocks.length, 1);
    same(await see([[5, 5]]), [[255, 0, 255]], 1, 'drawn');
    assert.ok(r.l.some((x) => x.name === 'Pink' && x.blocks.length === 1 && x.kind === 'effect'));
    assert.match(r.e, /line 1/);
  });
  await test('shaders: with other effects before and after', async () => {
    await put(
      '<rect width="400" height="200" fill="#fff"/>',
      'void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p / iResolution.xy) * vec4(p.x < iResolution.x * 0.5 ? 1.0 : 0.0, 1.0, 1.0, 1.0); }',
      400,
      200,
    );
    const inv = () =>
      ev(() => {
        const e = B.createEffect('invert', true);
        B.appendEffect(pic, e);
        window.inv = e;
      });
    await inv();
    await ev(() => B.setPosition(pic, 1300, 700));
    await wait();
    same(
      await see([
        [1350, 800],
        [1650, 800],
      ]),
      [
        [0, 0, 0],
        [255, 0, 0],
      ],
      2,
      'not the last',
    );
    // The built-in ones that follow the clip were off when another effect came after them.
    await ev(() => {
      B.removeEffect(pic, 0);
      const c = B.createEffect('crop', true);
      B.setFloat(c, 'effect/crop/left', 0.5);
      B.insertEffect(pic, c, 0);
    });
    await wait();
    same(await see([[1350, 800]]), [[0, 0, 0]], 2, 'cropped');
    await ev(() => {
      B.destroy(window.inv);
      const e = B.createEffect('edge-vignette', true);
      B.setFloat(e, 'effect/edge-vignette/amount', 0);
      B.appendEffect(pic, e);
    });
    await wait();
    same(
      await see([
        [1350, 800],
        [1650, 800],
      ]),
      [
        [0, 0, 0],
        [255, 255, 255],
      ],
      2,
      'crop before another',
    );
  });
}
