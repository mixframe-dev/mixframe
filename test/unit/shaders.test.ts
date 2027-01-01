import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CreativeEngine } from '../../src/engine/creative-engine';
import { typesOf } from '../../src/scene/document/schema';
import {
  complete,
  imagesOf,
  kindsOf,
  passSource,
  readShader,
  settingsOf,
} from '../../src/scene/effects/shaders';
import { checkInput, toJsonSchema } from '../../src/core/schema/fields';
import { colorInput, fieldsFrom, mediaInput } from '../../src/core/schema/zod';

const MAIN = 'void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }';
let engine: CreativeEngine;
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.createVideo({ styled: true });
});

describe('reading code', () => {
  const SETTINGS = z.object({
    a: z.number().min(0).max(2).default(0.5).meta({ title: 'Amount' }),
    n: z.int().min(1).max(8).default(3),
    on: z.boolean().default(true),
    c: colorInput().default('#f80'),
    mode: z.enum(['soft light', 'hard']),
    pic: mediaInput('image').optional(),
  });
  it('takes its controls from a Zod schema', () => {
    const { definition: d, settings } = readShader(MAIN, { settings: SETTINGS });
    expect(d.parameters).toEqual([
      { name: 'a', label: { en: 'Amount' }, type: 'float', defaultValue: 0.5, minimum: 0, maximum: 2 },
      { name: 'n', type: 'int', defaultValue: 3, minimum: 1, maximum: 8 },
      { name: 'on', type: 'bool', defaultValue: true },
      { name: 'c', type: 'color', defaultValue: { r: 1, g: 0x88 / 255, b: 0, a: 1 } },
      {
        name: 'mode',
        type: 'enum',
        options: [{ value: 'soft light' }, { value: 'hard' }],
        defaultValue: 'soft light',
      },
    ]);
    expect(imagesOf(d)).toEqual(['pic']);
    expect(d.passes[0]!.channels!.map((c) => c!.source)).toEqual(['effect-input', 'input', 'empty', 'empty']);
    expect(kindsOf(d)).toEqual(['effect']);
    expect(JSON.parse(JSON.stringify(settings))).toEqual(settings);
  });
  it('takes the same from JSON Schema and from plain fields', () => {
    const json = {
      type: 'object',
      properties: {
        a: { type: 'number', title: 'Amount', minimum: 0, maximum: 2, default: 0.5 },
        n: { type: 'integer', minimum: 1, maximum: 8, default: 3 },
        on: { type: 'boolean', default: true },
        c: { type: 'string', format: 'color', default: '#f80' },
        mode: { type: 'string', enum: ['soft light', 'hard'] },
        pic: { type: 'string', contentMediaType: 'image/*' },
      },
    };
    const want = readShader(MAIN, { settings: SETTINGS });
    expect(readShader(MAIN, { settings: json }).definition).toEqual(want.definition);
    expect(readShader(MAIN, { settings: want.settings }).definition).toEqual(want.definition);
    expect(settingsOf({ definition: want.definition })).toMatchObject({
      a: { type: 'number', maximum: 2 },
      c: { format: 'color', default: '#ff8800' },
      pic: { type: 'media' },
    });
  });
  it('gives uniforms nobody described a plain control', () => {
    const { settings } = readShader(
      `uniform float a, b;\nuniform highp float k; // = 0.3\n// uniform float gone;\nuniform int n;\nuniform bool on;\nuniform vec4 tint; // = vec4(1.0, 0.5, 0.0, 1.0)\nuniform sampler2D pic;\nuniform float iTime;\n${MAIN}`,
    );
    expect(settings).toEqual({
      a: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
      b: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
      k: { type: 'number', default: 0.3, minimum: 0, maximum: 1.2 },
      n: { type: 'integer', default: 0, minimum: 0, maximum: 10 },
      on: { type: 'boolean', default: false },
      tint: { type: 'string', format: 'color', default: '#ff8000' },
      pic: { type: 'media', accept: 'image' },
    });
    expect(() => readShader(`uniform vec2 at;\n${MAIN}`)).toThrow('no control for the vec2 "at"');
  });
  it('comments are only comments', () => {
    expect(readShader(`// slider a = 0.5, 0 to 2\n// color b = #fff\n${MAIN}`).settings).toEqual({});
  });
  it('says what cannot be a setting', () => {
    expect(() => readShader(MAIN, { settings: z.object({ name: z.string() }) })).toThrow(
      '"name" can\'t be a setting',
    );
    expect(() => readShader(MAIN, { settings: z.object({ list: z.array(z.number()) }) })).toThrow('"list"');
    expect(() => readShader(`uniform vec4 a;\n${MAIN}`, { settings: z.object({ a: z.number() }) })).toThrow(
      'make "a" a float, but the code has it as a vec4',
    );
    expect(() =>
      readShader(MAIN, { settings: { a: { type: 'string', format: 'color', default: 'red' } } }),
    ).toThrow('#ff8800');
  });
  it('keeps descriptions while the code changes, as long as they fit', () => {
    const before = readShader(
      'uniform float a;\nuniform int m;\nuniform float old;\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(a); }',
      {
        settings: {
          a: { type: 'number', title: 'Amount', default: 2, minimum: 1, maximum: 5 },
          m: { type: 'string', enum: ['x', 'y'] },
          old: { type: 'number' },
          free: { type: 'number', maximum: 9 },
          lost: { type: 'number' },
        },
      },
    ).settings;
    const { settings } = readShader(
      'uniform float a;\nuniform bool m;\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(a * free); }',
      { before },
    );
    expect(settings).toEqual({ a: before.a, m: { type: 'boolean', default: false }, free: before.free });
  });
  it('takes transitions the way they are usually shared, and keeps their lines', () => {
    const { definition: d } = readShader(
      '// Author: someone\nuniform float smoothness; // = 0.3\nuniform vec2 direction /* = vec2(0.0, 1.0) */;\nuniform int count; // = 4\nuniform sampler2D luma;\nvec4 transition(vec2 uv) { return getFromColor(uv); }',
    );
    expect(kindsOf(d)).toEqual(['transition']);
    expect(d.parameters!.map((q) => q.name)).toEqual(['smoothness', 'count']);
    expect(imagesOf(d)).toEqual(['luma']);
    const s = d.passes[0]!.source.split('#line 1\n')[1]!.split('\n');
    expect(s[2]).toBe('const vec2 direction = vec2(0.0, 1.0);');
    expect(s[3]).toBe('');
    expect(s[5]).toMatch(/^vec4 transition/);
  });
  it('gives each pass what it needs', () => {
    const d = complete({
      passes: [
        { name: 'A', source: MAIN },
        { name: 'B', source: MAIN, channels: [{ source: 'currentPass', name: 'A' }] },
      ],
      parameters: [{ name: 'k', type: 'enum', options: [{ value: 'x' }], defaultValue: 'x' }],
    });
    expect(passSource(d, 0, 'effect')).toContain('gl_FragCoord');
    expect(passSource(d, 0, 'effect')).toContain('uniform int k;');
    expect(passSource(d, 1, 'effect')).toContain('nle_origin');
    expect(passSource(d, 1, 'transition')).not.toContain('nle_origin');
    expect(kindsOf(d)).toEqual(['effect', 'transition']);
  });
  it('turns down what makes no sense', () => {
    const one = (more: object) => () =>
      complete({ passes: [{ name: 'Image', source: MAIN }], ...more } as never);
    expect(one({ passes: [] })).toThrow('at least one');
    expect(
      one({
        passes: [
          { name: 'A', source: MAIN, channels: [{ source: 'currentPass', name: 'B' }] },
          { name: 'B', source: MAIN },
        ],
      }),
    ).toThrow('come before');
    expect(
      one({
        passes: [
          { name: 'A', source: MAIN },
          { name: 'A', source: MAIN },
        ],
      }),
    ).toThrow('two passes');
    expect(
      one({ passes: [{ name: 'A', source: MAIN, channels: [{ source: 'previousPass', name: 'A' }] }] }),
    ).toThrow('previous frame');
    expect(
      one({
        passes: [
          {
            name: 'A',
            source: MAIN,
            channels: [{ source: 'effect-input' }, { source: 'transition-incoming' }],
          },
        ],
      }),
    ).toThrow('either');
    expect(
      one({ parameters: [{ name: 'iTime', type: 'float', defaultValue: 0, minimum: 0, maximum: 1 }] }),
    ).toThrow("can't be the name");
    expect(
      one({ parameters: [{ name: 'a', type: 'float', defaultValue: 5, minimum: 0, maximum: 1 }] }),
    ).toThrow('in between');
    expect(one({ commonSource: 'float l() { return iAudioLevel; }' })).toThrow('Sound');
  });
});
describe('colors in any schema', () => {
  it('are checked, described and filled in', () => {
    const inputs = fieldsFrom(z.object({ c: colorInput().default('#ff0000'), d: colorInput() }));
    expect(inputs.c).toMatchObject({ type: 'string', format: 'color', default: '#ff0000' });
    expect(checkInput(inputs, { d: '#0f0' })).toEqual({ c: '#ff0000', d: '#0f0' });
    expect(() => checkInput(inputs, { d: 'green' })).toThrow('D must be a color such as #ff8800');
    expect(toJsonSchema(inputs)).toMatchObject({ properties: { c: { type: 'string', format: 'color' } } });
    expect(fieldsFrom(toJsonSchema(inputs))).toEqual(inputs);
  });
});
describe('a project’s shaders', () => {
  const make = (code: string, settings?: object) =>
    engine.edits.shaders.write({ id: 'x', code, label: 'X', settings: settings as never });
  it('are not offered to other projects', () => {
    make(MAIN);
    expect(engine.block.findAllCustomShaderPrograms()).toEqual(['x']);
    engine.edits.shaders.typeOf('x', 'effect');
    expect(typesOf('effect').some((t) => /shader/.test(t))).toBe(false);
    engine.scene.createVideo({ styled: true });
    expect(engine.block.findAllCustomShaderPrograms()).toEqual([]);
  });
  it('keep values that still fit, and drop the rest', () => {
    const B = engine.block;
    make(
      MAIN,
      z.object({ a: z.number().min(0).max(1).default(0.5), m: z.enum(['one', 'two']), c: colorInput() }),
    );
    const e = B.createEffect('custom_shader', true);
    B.setCustomShaderProgram(e, 'x');
    const P = 'effect/custom_shader/parameter';
    B.setFloat(e, `${P}/float/a`, 0.8);
    B.setEnum(e, `${P}/enum/m`, 'two');
    B.setColor(e, `${P}/color/c`, { r: 1, g: 0, b: 0, a: 1 });
    B.setBool(e, 'effect/enabled', false);
    make(MAIN, z.object({ a: z.number().min(0).max(0.7).default(0.1), m: z.enum(['one', 'three']) }));
    expect(B.getFloat(e, `${P}/float/a`)).toBe(0.7);
    expect(B.getEnum(e, `${P}/enum/m`)).toBe('one');
    expect(B.getBool(e, 'effect/enabled')).toBe(false);
    expect(() => B.getColor(e, `${P}/color/c`)).toThrow();
  });
  it('are changed all or nothing', () => {
    const B = engine.block;
    const a = B.createEffect('custom_shader', true);
    const t = B.createTransition('custom-shader', true);
    engine.edits.shaders.write({ id: 'cut', code: 'vec4 transition(vec2 uv) { return getToColor(uv); }' });
    expect(() => B.setCustomShaderProgram([t, a], 'cut')).toThrow('is a transition');
    expect(B.getCustomShaderProgramId(t)).toBe('');
    B.setCustomShaderProgram(t, 'cut');
    expect(B.getCustomShaderProgramId(t)).toBe('cut');
  });
  it('undo and redo with everything else', () => {
    make(MAIN);
    engine.editor.addUndoStep();
    engine.edits.shaders.remove('x');
    engine.editor.addUndoStep();
    expect(engine.edits.shaders.list()).toEqual([]);
    engine.editor.undo();
    expect(engine.edits.shaders.list().map((p) => p.id)).toEqual(['x']);
  });
  it('give images back as fills, also after loading', async () => {
    const B = engine.block;
    make(MAIN, z.object({ pic: mediaInput('image') }));
    const e = B.createEffect('custom_shader', true);
    const f = B.createFill('image', true);
    const g = B.create('graphic', true);
    B.setString(f, 'fill/image/imageFileURI', 'https://example.com/a.png');
    B.setCustomShaderProgram(e, 'x');
    B.setCustomShaderInputs(e, [{ name: 'pic', source: f }]);
    expect(B.getCustomShaderInputs(e)).toEqual([{ name: 'pic', source: f }]);
    B.appendEffect(g, e);
    const [h] = await B.loadFromString(await B.saveToString([g]));
    const again = B.getCustomShaderInputs(B.getEffects(h!)[0]!);
    expect(again.map((i) => [i.name, B.getString(i.source, 'fill/image/imageFileURI')])).toEqual([
      ['pic', 'https://example.com/a.png'],
    ]);
    expect(() =>
      B.setCustomShaderInputs(e, [
        { name: 'a', source: f },
        { name: 'a', source: f },
      ]),
    ).toThrow('two inputs');
    expect(() => B.setCustomShaderInputs(e, [{ name: 'a', source: B.createFill('video', true) }])).toThrow(
      'Video',
    );
  });
});
