/**
 * Shaders people write themselves, as effects and transitions.
 *
 * A program is GLSL in the form shader sites use: `void mainImage(out vec4 color, in vec2 at)`, with up to four
 * channels a pass and any number of passes before the last. Each one becomes a type of its own, so its settings
 * show in the inspector, can be keyframed and are found by the assistant like those of any other effect. Every
 * block that runs a program carries it along, so copies, templates and saved clips work anywhere.
 */
import { EngineError, NotSupportedError } from '../../core/errors';
import { registerEffect, registerTransition } from './custom-effects';
import type { SceneEngine } from '../engine';
import { definitionOf, propertiesOf, type PropertyDefinition } from '../document/schema';
import { choices, HEX, type InputField, type InputSchema } from '../../core/schema/fields';
import { fieldsFrom, type ZodInputs } from '../../core/schema/zod';
import type { Block, Color, DesignBlockId, PropertyValue } from '../document/types';

type Id = DesignBlockId;
export type ShaderSource =
  | 'empty'
  | 'input'
  | 'currentPass'
  | 'previousPass'
  | 'effect-input'
  | 'backdrop'
  | 'transition-outgoing'
  | 'transition-incoming';
export interface CustomShaderChannelDefinition {
  source?: ShaderSource;
  /** Of the pass or the image. */
  name?: string;
  filter?: 'nearest' | 'linear';
  wrap?: 'clamp' | 'repeat';
}
export interface CustomShaderPassDefinition {
  name: string;
  /** Has a `mainImage`. */
  source: string;
  channels?: (CustomShaderChannelDefinition | undefined)[];
  format?: 'rgba16f' | 'rgba32f';
  width?: number;
  height?: number;
}
export type CustomShaderParameterDefinition = {
  name: string;
  label?: Record<string, string>;
  step?: number;
} & (
  | { type: 'float'; defaultValue: number; minimum: number; maximum: number }
  | { type: 'int'; defaultValue: number; minimum: number; maximum: number }
  | { type: 'bool'; defaultValue: boolean }
  | { type: 'enum'; options: { value: string; label?: Record<string, string> }[]; defaultValue: string }
  | { type: 'color'; defaultValue: { r: number; g: number; b: number; a: number } }
);
export interface CustomShaderProgramDefinition {
  /** Put before every pass. */
  commonSource?: string;
  /** The last one is the picture. */
  passes: CustomShaderPassDefinition[];
  parameters?: CustomShaderParameterDefinition[];
}
export interface CustomShaderInputBinding {
  name: string;
  /** An image fill. */
  source: Id;
}
export type ShaderKind = 'effect' | 'transition';
/** What a shader's controls are: a Zod object, a JSON Schema or plain fields, like the inputs of a model. */
export type ShaderSettings = ZodInputs | InputSchema | Record<string, unknown>;
/** A program in a project. `code` and `settings` are what was written, for programs that are one piece of text. */
export interface ShaderProgram {
  id: string;
  label: string;
  definition: CustomShaderProgramDefinition;
  code?: string;
  settings?: InputSchema;
}
type More = { label?: string; code?: string; settings?: InputSchema };

const SCENE = 'nle/shaders';
const META = 'nle/shader';
const INPUTS = 'nle/shader-inputs';
const BASE: Record<ShaderKind, string> = {
  effect: 'effect/custom_shader',
  transition: 'transition/custom-shader',
};
const CUT: readonly ShaderSource[] = ['transition-outgoing', 'transition-incoming'];
const NOT_YET: readonly ShaderSource[] = ['previousPass', 'backdrop'];
/** Without a program an effect changes nothing and a transition keeps showing the clip that goes. */
registerEffect({ id: 'custom_shader', label: 'Your own shader', glsl: 'return source(uv);' });
registerTransition({ id: 'custom-shader', label: 'Your own shader', glsl: 'return before(uv);' });

/** The program behind a type, for whoever draws it. */
export const shaderPrograms = new Map<string, ShaderProgram>();
export const isShader = (type: string): boolean =>
  shaderPrograms.has(type) || type === BASE.effect || type === BASE.transition;
const familyOf = (type: string): ShaderKind => (type.startsWith('transition/') ? 'transition' : 'effect');
const hash = (s: string): string => {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
};

// --- definitions ---
const NAME = /^[A-Za-z]\w*$/;
const allChannels = (d: CustomShaderProgramDefinition): CustomShaderChannelDefinition[] =>
  d.passes.flatMap((p) => (p.channels ?? []).filter((c): c is CustomShaderChannelDefinition => !!c));
export const kindsOf = (d: CustomShaderProgramDefinition): ShaderKind[] => {
  const all = allChannels(d);
  return all.some((c) => CUT.includes(c.source ?? 'empty'))
    ? ['transition']
    : all.some((c) => c.source === 'effect-input')
      ? ['effect']
      : ['effect', 'transition'];
};
export const imagesOf = (d: CustomShaderProgramDefinition): string[] => [
  ...new Set(
    allChannels(d)
      .filter((c) => c.source === 'input')
      .map((c) => c.name!),
  ),
];

/** Checks a definition and fills in what was left out. */
export function complete(d: CustomShaderProgramDefinition): CustomShaderProgramDefinition {
  if (!d || !Array.isArray(d.passes) || !d.passes.length) {
    throw new EngineError('A shader needs at least one pass');
  }
  const names = new Set<string>();
  const params = d.parameters ?? [];
  if (params.length > 32) {
    throw new EngineError('A shader can have 32 parameters at most');
  }
  if (
    /\biAudio(Level|Spectrum|Waveform)\b/.test([d.commonSource, ...d.passes.map((p) => p.source)].join('\n'))
  ) {
    throw new NotSupportedError('Sound in a shader');
  }
  const passes = d.passes.map((p, i) => {
    if (!p.name || names.has(p.name)) {
      throw new EngineError(p.name ? `There are two passes called "${p.name}"` : `Pass ${i + 1} has no name`);
    }
    if (typeof p.source !== 'string' || !/\bmainImage\s*\(/.test(p.source)) {
      throw new EngineError(`The pass "${p.name}" has no mainImage function`);
    }
    if ((p.channels?.length ?? 0) > 4) {
      throw new EngineError('A pass can have four channels at most');
    }
    if (!!p.width !== !!p.height || (p.width ?? 0) < 0 || (p.width ?? 0) > 4096 || (p.height ?? 0) > 4096) {
      throw new EngineError(`The size of the pass "${p.name}" has to be two numbers up to 4096`);
    }
    const channels = Array.from({ length: 4 }, (_, k) => {
      const c = p.channels?.[k];
      const source = c?.source ?? 'empty';
      const name = c?.name ?? '';
      if (NOT_YET.includes(source)) {
        throw new NotSupportedError(
          source === 'backdrop'
            ? 'A shader that reads what is behind the clip (put it on an adjustment layer instead)'
            : 'A shader that reads its own previous frame',
        );
      }
      if (source === 'currentPass' && !names.has(name)) {
        throw new EngineError(
          `Channel ${k} of "${p.name}" reads the pass "${name}", which has to come before it`,
        );
      }
      if (source === 'input' && !NAME.test(name)) {
        throw new EngineError(`Channel ${k} of "${p.name}" needs the name of an image`);
      }
      return {
        source,
        name: source === 'input' || source === 'currentPass' ? name : '',
        filter: c?.filter ?? 'linear',
        wrap: c?.wrap ?? 'clamp',
      } as Required<CustomShaderChannelDefinition>;
    });
    names.add(p.name);
    return {
      name: p.name,
      source: p.source,
      channels,
      ...(p.format ? { format: p.format } : {}),
      width: p.width ?? 0,
      height: p.height ?? 0,
    };
  });
  const seen = new Set<string>();
  const parameters = params.map((q) => {
    if (!NAME.test(q.name) || /^i[A-Z]|^ubq|^nle_|^gl_/.test(q.name)) {
      throw new EngineError(`"${q.name}" can't be the name of a parameter`);
    }
    if (seen.has(q.name)) {
      throw new EngineError(`There are two parameters called "${q.name}"`);
    }
    seen.add(q.name);
    if (q.type === 'float' || q.type === 'int') {
      if (
        ![q.defaultValue, q.minimum, q.maximum].every(Number.isFinite) ||
        !(q.minimum < q.maximum) ||
        q.defaultValue < q.minimum ||
        q.defaultValue > q.maximum
      ) {
        throw new EngineError(`"${q.name}" needs a minimum below its maximum, with its default in between`);
      }
    } else if (q.type === 'bool') {
      if (typeof q.defaultValue !== 'boolean') {
        throw new EngineError(
          `"${String((q as never as Record<string, unknown>).name)}" needs true or false as its default`,
        );
      }
    } else if (q.type === 'enum') {
      if (!q.options?.length || !q.options.some((o) => o.value === q.defaultValue)) {
        throw new EngineError(`"${q.name}" needs options, with its default among them`);
      }
    } else if (q.type === 'color') {
      if (
        !q.defaultValue ||
        !(['r', 'g', 'b', 'a'] as const).every((k) => q.defaultValue[k] >= 0 && q.defaultValue[k] <= 1)
      ) {
        throw new EngineError(`"${q.name}" needs a color with parts from 0 to 1`);
      }
    } else {
      throw new EngineError(
        `"${(q as { name: string }).name}" is of no known type. Use float, int, bool, enum or color`,
      );
    }
    return structuredClone(q);
  });
  const out: CustomShaderProgramDefinition = { commonSource: d.commonSource ?? '', passes, parameters };
  if (
    allChannels(out).some((c) => CUT.includes(c.source!)) &&
    allChannels(out).some((c) => c.source === 'effect-input')
  ) {
    throw new EngineError(
      'A shader is either an effect or a transition: it cannot read both "effect-input" and a transition’s clips',
    );
  }
  for (const n of imagesOf(out)) {
    if (seen.has(n)) {
      throw new EngineError(`"${n}" is both an image and a parameter`);
    }
  }
  return out;
}

/** `#rgb`, `#rrggbb` or `#rrggbbaa`. */
export const fromHex = (s: string): { r: number; g: number; b: number; a: number } => {
  const t = s.replace('#', '');
  const h = t.length < 6 ? [...t].map((c) => c + c).join('') : t;
  const at = (i: number): number => (h.length > i ? parseInt(h.slice(i, i + 2), 16) / 255 : 1);
  return { r: at(0), g: at(2), b: at(4), a: at(6) };
};
export const toHex = (c: Color): string => {
  const { r, g, b, a } = c as { r: number; g: number; b: number; a: number };
  const two = (v: number): string =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${two(r)}${two(g)}${two(b)}${a < 1 ? two(a) : ''}`;
};
/** What a setting is in GLSL. */
function glslOf(name: string, f: InputField): string {
  if (f.enum && f.type === 'string') {
    return 'int';
  }
  if (f.type === 'string' && f.format === 'color') {
    return 'vec4';
  }
  if (f.type === 'media' && (!f.accept || [f.accept].flat().includes('image'))) {
    return 'sampler2D';
  }
  const t = f.enum
    ? undefined
    : ({ number: 'float', integer: 'int', boolean: 'bool' } as Partial<Record<InputField['type'], string>>)[
        f.type
      ];
  if (!t) {
    throw new EngineError(
      `"${name}" can't be a setting of a shader. Use a number, a whole number, a boolean, an enum of words, a color or an image`,
    );
  }
  return t;
}
function parameterOf(name: string, f: InputField): CustomShaderParameterDefinition | null {
  const about = { name, ...(f.title ? { label: { en: f.title } } : {}) };
  switch (glslOf(name, f)) {
    case 'sampler2D':
      return null;
    case 'bool':
      return { ...about, type: 'bool', defaultValue: f.default === true };
    case 'vec4':
      if (f.default !== undefined && !HEX.test(String(f.default))) {
        throw new EngineError(`"${name}" needs a color such as #ff8800 as its default`);
      }
      return { ...about, type: 'color', defaultValue: fromHex((f.default as string) ?? '#ffffff') };
    default: {
      if (f.enum) {
        const l = choices(f);
        return {
          ...about,
          type: 'enum',
          options: l.map((c) => ({ value: c.id, ...(c.label !== c.id ? { label: { en: c.label } } : {}) })),
          defaultValue: (f.default as string) ?? l[0]!.id,
        };
      }
      const d = f.default as number | undefined;
      const minimum = f.minimum ?? Math.min(0, d ?? 0);
      const maximum = f.maximum ?? Math.max(minimum + (f.type === 'integer' ? 10 : 1), d ?? 0);
      return {
        ...about,
        type: f.type === 'integer' ? 'int' : 'float',
        defaultValue: d ?? Math.min(maximum, Math.max(minimum, 0)),
        minimum,
        maximum,
        ...(f.step ? { step: f.step } : {}),
      };
    }
  }
}
/** The settings of a program as fields, also for one that was registered as passes and parameters. */
export function settingsOf(p: Pick<ShaderProgram, 'settings' | 'definition'>): InputSchema {
  if (p.settings) {
    return p.settings;
  }
  return Object.fromEntries([
    ...(p.definition.parameters ?? []).map((q): [string, InputField] => {
      const title = wordy(q.label);
      const about = title ? { title } : {};
      if (q.type === 'bool') {
        return [q.name, { ...about, type: 'boolean', default: q.defaultValue }];
      }
      if (q.type === 'color') {
        return [q.name, { ...about, type: 'string', format: 'color', default: toHex(q.defaultValue) }];
      }
      if (q.type === 'enum') {
        return [
          q.name,
          {
            ...about,
            type: 'string',
            enum: q.options.map((o) => (wordy(o.label) ? { id: o.value, label: wordy(o.label)! } : o.value)),
            default: q.defaultValue,
          },
        ];
      }
      return [
        q.name,
        {
          ...about,
          type: q.type === 'int' ? 'integer' : 'number',
          minimum: q.minimum,
          maximum: q.maximum,
          default: q.defaultValue,
        },
      ];
    }),
    ...imagesOf(p.definition).map((n): [string, InputField] => [n, { type: 'media', accept: 'image' }]),
  ]);
}
/** A plain control for a uniform nobody described. */
function fieldFor(type: string, name: string, value: string): InputField | null {
  const n = parseFloat(value);
  const has = Number.isFinite(n);
  switch (type) {
    case 'float':
      return {
        type: 'number',
        default: has ? n : 0.5,
        minimum: has ? Math.min(0, n * 4) : 0,
        maximum: has ? Math.max(1, n * 4) : 1,
      };
    case 'int':
      return {
        type: 'integer',
        default: has ? Math.round(n) : 0,
        minimum: has ? Math.min(0, Math.round(n) * 4) : 0,
        maximum: has ? Math.max(10, Math.round(n) * 4) : 10,
      };
    case 'bool':
      return { type: 'boolean', default: value === 'true' };
    case 'sampler2D':
      return { type: 'media', accept: 'image' };
    case 'vec4': {
      const v = (/^vec4\s*\(([^)]*)\)/.exec(value)?.[1] ?? '').split(',').map(Number).filter(Number.isFinite);
      const [r = 1, g = r, b = r, a = v.length === 1 ? r : 1] = v;
      return { type: 'string', format: 'color', default: toHex({ r, g, b, a }) };
    }
    default:
      if (value) {
        return null;
      }
      throw new EngineError(
        `There is no control for the ${type} "${name}". Use float for a number or vec4 for a color`,
      );
  }
}
/**
 * Turns one piece of code into a program. Its controls are described by `settings`, and each is a uniform in the
 * code, which may declare it or leave that out. A uniform without a description gets a plain control.
 *
 * Images are read by their own name. A transition reads the clip that goes as `iChannel0` and the one that comes
 * as `iChannel1`. Code with `vec4 transition(vec2 uv)`, `getFromColor` and `getToColor` works too.
 */
export function readShader(
  code: string,
  o: {
    kind?: ShaderKind;
    settings?: ShaderSettings;
    /** From an earlier version of the code; kept where it still fits. */
    before?: InputSchema;
  } = {},
): { definition: CustomShaderProgramDefinition; settings: InputSchema } {
  const given =
    o.settings === undefined
      ? {}
      : (JSON.parse(JSON.stringify(fieldsFrom(o.settings, 'The settings'))) as InputSchema);
  const before = o.settings === undefined ? { ...o.before } : {};
  const settings: InputSchema = { ...given };
  for (const [k, f] of Object.entries(given)) {
    glslOf(k, f);
  }
  const bare = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const cut = /\bvec4\s+transition\s*\(/.test(bare) && !/\bmainImage\s*\(/.test(bare);
  const kind = cut ? 'transition' : (o.kind ?? 'effect');
  let source = code.replace(
    /^[ \t]*uniform[ \t]+(?:(?:high|medium|low)p[ \t]+)?(\w+)[ \t]+(\w+(?:[ \t]*,[ \t]*\w+)*)[ \t]*(?:\/\*[ \t]*=?[ \t]*(.*?)\*\/[ \t]*;|;[ \t]*(?:\/\/[ \t]*=?[ \t]*(.*))?)[ \t]*$/gm,
    (_, type: string, names: string, a?: string, b?: string) =>
      names
        .split(',')
        .map((x) => x.trim())
        .map((name) => {
          if (/^(iChannel\d|iTime|iResolution|iProgress|iFrame|progress|ratio|from|to)$/.test(name)) {
            return '';
          }
          const mine = given[name];
          if (mine) {
            const want = glslOf(name, mine);
            if (want !== type) {
              throw new EngineError(
                `The settings make "${name}" a ${want}, but the code has it as a ${type}`,
              );
            }
            return '';
          }
          const old = before[name];
          const value = (a ?? b ?? '').replace(/;.*$/, '').trim();
          // The uniform decides what it is; an older description still says how far it goes and what it is called.
          const f = old && glslOf(name, old) === type ? old : fieldFor(type, name, value);
          delete before[name];
          if (!f) {
            return `const ${type} ${name} = ${value};`;
          }
          settings[name] = f;
          return '';
        })
        .join(' ')
        .trim(),
  );
  for (const [k, f] of Object.entries(before)) {
    if (new RegExp(`\\b${k}\\b`).test(bare)) {
      settings[k] = f;
    }
  }
  if (cut) {
    source = `vec4 getFromColor(vec2 uv) { return texture(iChannel0, uv); }\nvec4 getToColor(vec2 uv) { return texture(iChannel1, uv); }\n#define progress iProgress\n#define ratio (iResolution.x / iResolution.y)\n#line 1\n${source}\nvoid mainImage(out vec4 nle_c, in vec2 nle_p) { nle_c = transition(nle_p / iResolution.xy); }`;
  }
  if (!/\bmainImage\s*\(/.test(source)) {
    throw new EngineError(
      'The code needs a function called mainImage: void mainImage(out vec4 color, in vec2 at)',
    );
  }
  const images = Object.keys(settings).filter((k) => settings[k]!.type === 'media');
  const first: CustomShaderChannelDefinition[] =
    kind === 'transition'
      ? [{ source: 'transition-outgoing' }, { source: 'transition-incoming' }]
      : [{ source: 'effect-input' }];
  if (images.length > 4 - first.length) {
    throw new EngineError(`There is room for ${4 - first.length} images`);
  }
  const definition = complete({
    commonSource: images.map((n, i) => `#define ${n} iChannel${i + first.length}`).join('\n'),
    passes: [
      {
        name: 'Image',
        source,
        channels: [
          ...first,
          ...images.map((name) => ({ source: 'input' as const, name, wrap: 'repeat' as const })),
        ],
      },
    ],
    parameters: Object.entries(settings).flatMap(([k, f]) => parameterOf(k, f) ?? []),
  });
  return { definition, settings };
}

// --- GLSL ---
export const WHOLE_VERTEX = `#version 300 es
in vec2 aPosition;
out vec2 vTextureCoord;
void main() { gl_Position = vec4(aPosition * 2.0 - 1.0, 0.0, 1.0); vTextureCoord = aPosition; }`;
/** The complete fragment shader of one pass. A `mainImage` that leaves alpha alone stays opaque, so it gets the color to change, not a blank.  The last one draws in place, upright and cut to the clip. */
export function passSource(d: CustomShaderProgramDefinition, index: number, kind: ShaderKind): string {
  const p = d.passes[index]!;
  const last = index === d.passes.length - 1;
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 vTextureCoord;
out vec4 nle_out;
uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrameRate;
uniform int iFrame;
uniform float iProgress;
uniform vec3 iChannelResolution[4];
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
const vec4 iMouse = vec4(0.0);
const vec4 iDate = vec4(2000.0, 0.0, 1.0, 0.0);
const float iSampleRate = 48000.0;
const float iChannelTime[4] = float[4](0.0, 0.0, 0.0, 0.0);
#define texture2D texture
${(d.parameters ?? []).map((q) => `uniform ${{ float: 'float', int: 'int', bool: 'bool', enum: 'int', color: 'vec4' }[q.type]} ${q.name};`).join('\n')}
${last ? `uniform vec4 uInputSize;\nuniform vec4 uOutputFrame;\n${kind === 'effect' ? 'uniform vec2 nle_origin;\nuniform vec3 nle_x;\nuniform vec3 nle_y;' : ''}` : ''}
#line 1
${d.commonSource ?? ''}
#line 1
${p.source.replace(/(\bmainImage\s*\(\s*)out\b/g, '$1inout')}
void main() {
  vec4 nle_color = vec4(0.0, 0.0, 0.0, 1.0);
${
  !last
    ? '  mainImage(nle_color, gl_FragCoord.xy);\n  nle_out = nle_color;'
    : `${
        kind === 'effect'
          ? `  vec3 nle_px = vec3(vTextureCoord * uInputSize.xy + nle_origin, 1.0);
  vec2 nle_at = vec2(dot(nle_x, nle_px), dot(nle_y, nle_px));
  vec2 nle_edge = clamp(0.5 + min(nle_at, 1.0 - nle_at) / vec2(length(nle_x.xy), length(nle_y.xy)), 0.0, 1.0);
  float nle_cover = nle_edge.x * nle_edge.y;`
          : '  vec2 nle_at = vTextureCoord * uInputSize.xy / uOutputFrame.zw;\n  float nle_cover = 1.0;'
      }
  mainImage(nle_color, vec2(nle_at.x, 1.0 - nle_at.y) * iResolution.xy);
  nle_color = clamp(nle_color, 0.0, 1.0);
  nle_out = vec4(nle_color.rgb * nle_color.a, nle_color.a) * nle_cover;`
}
}`;
}
export interface ShaderProblem {
  pass: string;
  /** In the code as written. */
  line: number | null;
  message: string;
}
let gl: WebGL2RenderingContext | null | undefined;
/** What is wrong with a program, or nothing. Finds nothing where there is no WebGL to ask. */
export function problemsOf(
  d: CustomShaderProgramDefinition,
  kind: ShaderKind = kindsOf(d)[0]!,
): ShaderProblem[] {
  if (gl === undefined || gl?.isContextLost()) {
    gl =
      typeof OffscreenCanvas === 'undefined'
        ? null
        : (new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext | null);
  }
  if (!gl) {
    return [];
  }
  const g = gl;
  return d.passes.flatMap((p, i): ShaderProblem[] => {
    const s = g.createShader(g.FRAGMENT_SHADER)!;
    g.shaderSource(s, passSource(d, i, kind));
    g.compileShader(s);
    const log = g.getShaderParameter(s, g.COMPILE_STATUS) ? null : (g.getShaderInfoLog(s) ?? '');
    g.deleteShader(s);
    if (log === null) {
      return [];
    }
    const found = [...log.matchAll(/^ERROR:\s*\d+:(\d+):\s*(.*)$/gm)].map(([, line, message]) => ({
      pass: p.name,
      line: Number(line),
      message: message!.replace(/^'([^']*)'\s*:\s*/, (_, w: string) => (w ? `${w}: ` : '')).trim(),
    }));
    return found.length
      ? found
      : [{ pass: p.name, line: null, message: log.trim() || 'The shader does not compile' }];
  });
}
const broken = new Map<string, boolean>();
/** Whether a program can't run on this machine. Files can come from anywhere. */
export function failsToRun(type: string): boolean {
  let b = broken.get(type);
  if (b === undefined) {
    broken.set(type, (b = problemsOf(shaderPrograms.get(type)!.definition, familyOf(type)).length > 0));
  }
  return b;
}

// --- types ---
const wordy = (l: Record<string, string> | undefined): string | undefined =>
  l?.en ?? (l && Object.values(l)[0]);
/** Make sure a program has its type, and return it. A document can bring the name it used. */
function typeFor(
  p: ShaderProgram,
  kind: ShaderKind,
  id = `shader-${hash(JSON.stringify([p.id, p.label, p.definition, p.settings]))}`,
): string {
  const type = `${kind}/${id}`;
  if (shaderPrograms.has(type)) {
    return type;
  }
  const properties: Record<string, Partial<PropertyDefinition> & { default: PropertyValue }> = {};
  for (const q of p.definition.parameters ?? []) {
    properties[q.name] = {
      ...(q.type === 'float' || q.type === 'int'
        ? {
            default: q.defaultValue,
            min: q.minimum,
            max: q.maximum,
            ...(q.type === 'int' ? { type: 'Int' as const } : {}),
            ...(q.step ? { step: q.step } : {}),
          }
        : q.type === 'bool'
          ? { default: q.defaultValue }
          : q.type === 'enum'
            ? {
                default: q.defaultValue,
                values: q.options.map((o) => o.value),
                labels: Object.fromEntries(
                  q.options.flatMap((o) => (wordy(o.label) ? [[o.value, wordy(o.label)!]] : [])),
                ),
              }
            : { default: { ...q.defaultValue } }),
      ...(wordy(q.label) ? { label: wordy(q.label) } : {}),
    } as (typeof properties)[string];
  }
  for (const n of imagesOf(p.definition)) {
    properties[`${n}FileURI`] = {
      default: '',
      label: p.settings?.[n]?.title ?? n,
    } as (typeof properties)[string];
  }
  const o = {
    id,
    label: p.label,
    properties,
    glsl: kind === 'effect' ? 'return source(uv);' : 'return before(uv);',
  };
  if (kind === 'effect') {
    registerEffect(o);
  } else {
    registerTransition(o);
  }
  shaderPrograms.set(type, p);
  return type;
}
/** Programs that arrive with a document get their types before anything reads its blocks. */
export function learnShaders(blocks: Iterable<Pick<Block, 'type' | 'meta'>>): void {
  for (const b of blocks) {
    const kept = b.meta?.[META];
    if (!kept || shaderPrograms.has(b.type)) {
      continue;
    }
    try {
      const p = JSON.parse(kept) as ShaderProgram;
      typeFor({ ...p, definition: complete(p.definition) }, familyOf(b.type), b.type.split('/')[1]);
    } catch (e) {
      console.error('A shader in this project could not be read', e);
    }
  }
}
/** What a new block of this type has to carry. */
export const shaderMeta = (type: string): Record<string, string> | null => {
  const p = shaderPrograms.get(type);
  return p ? { [META]: JSON.stringify(p) } : null;
};
/** `effect/custom_shader/parameter/float/strength` is `strength` of whatever program the block runs. */
export function shaderProperty(type: string, property: string): string | null {
  const m =
    /^(?:effect\/custom_shader|transition\/custom-shader)\/parameter\/(?:float|int|bool|enum|color)\/(\w+)$/.exec(
      property,
    );
  return m && shaderPrograms.has(type) ? `${type}/${m[1]}` : null;
}

const written = ({ code, settings }: More): Partial<ShaderProgram> =>
  code === undefined ? {} : { code, ...(settings ? { settings } : {}) };
/** A narrower range holds for values from before it, too. */
const within = (type: string, props: Record<string, PropertyValue>): Record<string, PropertyValue> =>
  Object.fromEntries(
    Object.entries(props).map(([k, v]) => {
      const d = definitionOf(type, k);
      return [
        k,
        typeof v === 'number' && k.startsWith(`${type}/`) && d
          ? Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, v))
          : v,
      ];
    }),
  );

// --- a project's programs ---
export class Shaders {
  constructor(private readonly engine: SceneEngine) {}
  private get store() {
    return this.engine.store;
  }

  private kept(): Record<string, Omit<ShaderProgram, 'id'>> {
    const s = this.engine.scene.get();
    const m = s === null ? undefined : this.store.get(s).meta[SCENE];
    if (!m) {
      return {};
    }
    try {
      return JSON.parse(m) as Record<string, Omit<ShaderProgram, 'id'>>;
    } catch {
      return {};
    }
  }

  private keep(all: Record<string, Omit<ShaderProgram, 'id'>>): void {
    const s = this.engine.scene.get();
    if (s === null) {
      throw new EngineError('There is no scene to keep the shader in');
    }
    const { [SCENE]: _, ...meta } = this.store.get(s).meta;
    this.store.patch(s, { meta: Object.keys(all).length ? { ...meta, [SCENE]: JSON.stringify(all) } : meta });
  }

  /** Every program of the project, also ones that came along with a template or a pasted clip. */
  list(): ShaderProgram[] {
    const out = new Map(Object.entries(this.kept()).map(([id, p]) => [id, { ...p, id } as ShaderProgram]));
    for (const b of this.store.all()) {
      const p = shaderPrograms.get(b.type);
      if (p && !out.has(p.id)) {
        out.set(p.id, p);
      }
    }
    return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  has(id: string): boolean {
    return this.list().some((p) => p.id === id);
  }

  get(id: string): ShaderProgram {
    const p = this.list().find((x) => x.id === id);
    if (!p) {
      throw new EngineError(`There is no shader "${id}"`);
    }
    return structuredClone(p);
  }

  /** The type to give `createEffect` or `createTransition`. */
  typeOf(id: string, kind: ShaderKind): string {
    const p = this.get(id);
    if (!kindsOf(p.definition).includes(kind)) {
      throw new EngineError(
        kind === 'effect'
          ? `"${p.label}" is a transition, not an effect`
          : `"${p.label}" is an effect, not a transition`,
      );
    }
    return typeFor(p, kind);
  }

  private checked(d: CustomShaderProgramDefinition): CustomShaderProgramDefinition {
    const full = complete(d);
    const [bad] = problemsOf(full);
    if (bad) {
      throw new EngineError(
        `The shader does not compile. ${full.passes.length > 1 ? `${bad.pass}, ` : ''}${bad.line === null ? '' : `line ${bad.line}: `}${bad.message}`,
      );
    }
    return full;
  }

  register(id: string, d: CustomShaderProgramDefinition, more: More = {}): void {
    if (!id) {
      throw new EngineError('A shader needs an id');
    }
    if (this.has(id)) {
      throw new EngineError(`There already is a shader "${id}"`);
    }
    const definition = this.checked(d);
    this.keep({ ...this.kept(), [id]: { label: more.label || id, definition, ...written(more) } });
  }

  /** Change a program everywhere it is used. Settings keep their values by name. */
  replace(id: string, d: CustomShaderProgramDefinition, more: More = {}): void {
    const was = this.get(id);
    const definition = this.checked(d);
    const users = this.users(id);
    const kinds = kindsOf(definition);
    for (const b of users) {
      if (!kinds.includes(familyOf(b.type))) {
        throw new EngineError(
          `"${was.label}" is in use as ${familyOf(b.type) === 'effect' ? 'an effect' : 'a transition'}, which the new code can't be`,
        );
      }
    }
    const next: ShaderProgram = { id, label: more.label || was.label, definition, ...written(more) };
    const { id: _, ...rest } = next;
    this.keep({ ...this.kept(), [id]: rest });
    for (const b of users) {
      this.become(b.id, next);
    }
  }

  remove(id: string): void {
    const { label } = this.get(id);
    const n = this.users(id).length;
    if (n) {
      throw new EngineError(`"${label}" is still in use on ${n} clip${n > 1 ? 's' : ''}`);
    }
    const { [id]: _, ...rest } = this.kept();
    this.keep(rest);
  }

  /** Blocks that run a program. */
  users(id: string): Block[] {
    return this.store.all().filter((b) => shaderPrograms.get(b.type)?.id === id);
  }

  programOf(block: Id): string {
    const { type } = this.store.get(block);
    if (!isShader(type)) {
      throw new EngineError(`Block ${block} is not a custom shader`);
    }
    return shaderPrograms.get(type)?.id ?? '';
  }

  private become(block: Id, p: ShaderProgram | null): void {
    const b = this.store.get(block);
    const kind = familyOf(b.type);
    const type = p ? typeFor(p, kind) : BASE[kind];
    const from = `${b.type}/`;
    const fits = (k: string): string | null => {
      if (!k.startsWith(from)) {
        return k;
      }
      const to = `${type}/${k.slice(from.length)}`;
      const a = definitionOf(b.type, k);
      const z = definitionOf(type, to);
      return z && a?.type === z.type ? to : null;
    };
    const move = <T>(
      o: Readonly<Record<string, T>>,
      ok: (key: string, v: T) => boolean = () => true,
    ): Record<string, T> =>
      Object.fromEntries(
        Object.entries(o).flatMap(([k, v]) => {
          const to = fits(k);
          return to !== null && ok(to, v) ? [[to, v] as const] : [];
        }),
      );
    const { [META]: _, ...meta } = b.meta;
    this.store.patch(block, {
      type,
      props: within(
        type,
        move(b.props, (k, v) => {
          const d = definitionOf(type, k);
          return !d?.values || d.values.includes(v as string);
        }),
      ),
      keyframes: move(b.keyframes),
      meta: p ? { ...meta, ...shaderMeta(type) } : meta,
    } as Partial<Block>);
  }

  assign(blocks: Id | Id[], id: string): void {
    const list = [...new Set([blocks].flat())];
    const p = id ? this.get(id) : null;
    for (const b of list) {
      this.programOf(b);
      if (p) {
        this.typeOf(id, familyOf(this.store.get(b).type));
      }
    }
    for (const b of list) {
      if (this.programOf(b) === id) {
        continue;
      }
      this.become(b, p);
      // Another program makes it another effect: copies of an original get it anew, and a copy keeps it as its own.
      const { 'nle/of': _, ...meta } = this.store.get(b).meta;
      this.store.patch(b, { uuid: globalThis.crypto.randomUUID(), meta } as Partial<Block>);
    }
  }

  setInputs(blocks: Id | Id[], inputs: CustomShaderInputBinding[]): void {
    const list = [...new Set([blocks].flat())];
    const names = new Set<string>();
    const found = inputs.map(({ name, source }) => {
      if (!NAME.test(name) || names.has(name)) {
        throw new EngineError(
          names.has(name)
            ? `There are two inputs called "${name}"`
            : `"${name}" can't be the name of an input`,
        );
      }
      names.add(name);
      const b = this.store.get(source);
      if (b.type !== 'fill/image') {
        if (b.type === 'fill/video' || b.type === 'audio') {
          throw new NotSupportedError(
            b.type === 'audio' ? 'Sound in a shader' : 'Video as a second picture of a shader',
          );
        }
        throw new EngineError(`The input "${name}" has to be an image fill`);
      }
      return { name, source, uri: this.engine.block.getString(source, 'fill/image/imageFileURI') };
    });
    for (const b of list) {
      this.programOf(b);
    }
    for (const id of list) {
      const b = this.store.get(id);
      const props = { ...b.props };
      for (const k of Object.keys(propertiesOf(b.type))) {
        if (k.startsWith(`${b.type}/`) && k.endsWith('FileURI')) {
          const f = found.find((x) => k === `${b.type}/${x.name}FileURI`);
          if (f) {
            props[k] = f.uri;
          } else {
            delete props[k];
          }
        }
      }
      this.store.patch(id, {
        props,
        meta: { ...b.meta, [INPUTS]: JSON.stringify(found.map(({ name, source }) => [name, source])) },
      });
    }
  }

  inputs(block: Id): CustomShaderInputBinding[] {
    this.programOf(block);
    const b = this.store.get(block);
    const tied = new Map(JSON.parse(b.meta[INPUTS] ?? '[]') as [string, Id][]);
    return Object.keys(propertiesOf(b.type))
      .filter((k) => k.startsWith(`${b.type}/`) && k.endsWith('FileURI') && b.props[k])
      .map((k) => {
        const name = k.slice(b.type.length + 1, -7);
        const uri = b.props[k] as string;
        const had = tied.get(name);
        const B = this.engine.block;
        if (
          had !== undefined &&
          this.store.has(had) &&
          this.store.get(had).props['fill/image/imageFileURI'] === uri
        ) {
          return { name, source: had };
        }
        const source = B.createFill('image', true);
        B.setString(source, 'fill/image/imageFileURI', uri);
        return { name, source };
      });
  }

  /** Put a program on clips. A transition goes where a clip touches another, or at both ends of one that stands alone. Returns the effects or transitions. */
  use(id: string, clips: Id[], kind: ShaderKind = kindsOf(this.get(id).definition)[0]!): Id[] {
    const type = this.typeOf(id, kind).slice(kind.length + 1);
    const { block: B, edits: E } = this.engine;
    const out: Id[] = [];
    if (kind === 'effect') {
      for (const c of clips) {
        if (!B.supportsEffects(c)) {
          throw new EngineError(`Clip ${c} can't have effects`);
        }
      }
    }
    for (const c of clips) {
      if (kind === 'effect') {
        const e = B.createEffect(type, true);
        B.appendEffect(c, e);
        out.push(e);
        continue;
      }
      if (E.next(c) !== null) {
        E.place(c, 'tail', type);
      } else if (E.previous(c) !== null) {
        E.place(c, 'head', type);
      } else {
        E.edge(c, 'head', type);
        E.edge(c, 'tail', type);
      }
      const before = E.previous(c);
      for (const x of [
        B.getTransition(c),
        before === null ? null : B.getTransition(before),
        B.getEdgeTransition(c, 'head'),
        B.getEdgeTransition(c, 'tail'),
      ]) {
        if (x !== null && !out.includes(x) && this.store.get(x).type.endsWith(type)) {
          out.push(x);
        }
      }
    }
    return out;
  }

  /**
   * From one piece of code, new or in place of what `id` had. Returns the id. `settings` describe its controls.
   * A uniform without one gets a plain control, and code that changes without them keeps those it still uses.
   */
  write(o: {
    code: string;
    settings?: ShaderSettings;
    id?: string;
    label?: string;
    kind?: ShaderKind;
  }): string {
    const was = o.id && this.has(o.id) ? this.get(o.id) : null;
    const { definition: d, settings } = readShader(o.code, {
      kind: o.kind ?? (was ? kindsOf(was.definition)[0] : 'effect'),
      settings: o.settings,
      before: was ? settingsOf(was) : {},
    });
    if (was) {
      this.replace(was.id, d, { label: o.label, code: o.code, settings });
      return was.id;
    }
    const label = o.label?.trim() || 'Shader';
    const stem =
      o.id ||
      label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      'shader';
    let id = stem;
    for (let i = 2; this.has(id); i++) {
      id = `${stem}-${i}`;
    }
    this.register(id, d, { label, code: o.code, settings });
    return id;
  }
}
