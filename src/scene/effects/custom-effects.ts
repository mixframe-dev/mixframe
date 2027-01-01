/** Effects, transitions and animations added at runtime. Their properties appear in the inspector, keyframes, files and the assistant on their own. */
import { propertiesOf, registerType, TYPES, type PropertyDefinition } from '../document/schema';
import type { Color, PropertyValue } from '../document/types';

type Simple = number | boolean | string | Color | (Partial<PropertyDefinition> & { default: PropertyValue });
interface Base {
  /** Letters, digits, dashes. */
  id: string;
  label: string;
  properties?: Record<string, Simple>;
  /** Shelf in the library. */
  group?: string;
}
export interface CustomEffect extends Base {
  /**
   * GLSL ES 3.00 body of `vec4 effect(vec2 uv)`, or a full set of functions that includes it. Read the
   * picture with `source(uv)`. `inClip(uv)` is the same place across the clip itself, 0 to 1, however it is
   * moved, turned or cut off by the frame, and `clipSize` the clip's size. Each property is a uniform of the same name; `time` is seconds from the
   * clip's start and `resolution` the picture in pixels. Colors are premultiplied by alpha.
   */
  glsl: string;
  /** Text properties that hold the address of a picture. The shader gets each as `picture0`, `picture1`… */
  pictures?: string[];
  /** Reads another clip, set with `setEffectSource`, as `picture0`. */
  map?: boolean;
  /** Extra room around the clip, in pixels, for effects that draw outside it. */
  padding?(values: Values): number;
}
export interface Values {
  [property: string]: any;
}
export interface CustomTransition extends Base {
  /** How `progress` runs over the length of the transition, unless someone picks another. Default Linear. */
  easing?: string;
  /**
   * GLSL ES 3.00 body of `vec4 transition(vec2 uv)`, or functions that include it. `before(uv)` and `after(uv)`
   * read the two clips, `progress` runs from 0 to 1, and each property is a uniform. Use this or `frame`.
   */
  glsl?: string;
  /** How each side looks at `progress` 0 to 1. */
  frame?(o: { role: 'in' | 'out'; progress: number; width: number; height: number; values: Values }): {
    x?: number;
    y?: number;
    scale?: number;
    opacity?: number;
    reveal?: number;
    edge?: 'Left' | 'Right' | 'Up' | 'Down';
    hidden?: boolean;
  };
}
export interface CustomAnimation extends Base {
  /** `loop` animations get 0 to 1 over and over; others arrive as progress goes from 0 to 1. */
  kind?: 'inout' | 'loop';
  frame(o: { progress: number; width: number; height: number; values: Values }): {
    x?: number;
    y?: number;
    scale?: number;
    rotation?: number;
    opacity?: number;
    blur?: number;
  };
}

export const customEffects = new Map<string, CustomEffect>();
export const customTransitions = new Map<string, CustomTransition>();
export const customAnimations = new Map<string, CustomAnimation>();

function define(family: string, o: Base, base: Record<string, PropertyDefinition>): string {
  if (!/^[a-z][a-z0-9_-]*$/i.test(o.id)) {
    throw new TypeError(`"${o.id}" is not a valid id: use letters, digits and dashes`);
  }
  const type = `${family}/${o.id}`;
  if (
    TYPES[type] &&
    !customEffects.has(type) &&
    !customTransitions.has(type) &&
    !customAnimations.has(type)
  ) {
    throw new TypeError(`"${o.id}" is already taken`);
  }
  registerType(type, {
    ...base,
    ...Object.fromEntries(
      Object.entries(o.properties ?? {}).map(([k, v]) => {
        if (!/^[a-zA-Z]\w*$/.test(k)) {
          throw new TypeError(`"${k}" is not a valid property name`);
        }
        const d = v && typeof v === 'object' && 'default' in v ? v : { default: v as PropertyValue };
        const value = d.default;
        return [
          `${type}/${k}`,
          {
            type:
              typeof value === 'number'
                ? 'Float'
                : typeof value === 'boolean'
                  ? 'Bool'
                  : typeof value === 'string'
                    ? 'values' in d && d.values
                      ? 'Enum'
                      : 'String'
                    : 'Color',
            animatable: family === 'effect' && typeof value !== 'boolean' && typeof value !== 'string',
            ...d,
          } as PropertyDefinition,
        ];
      }),
    ),
  });
  return type;
}
const EASE: PropertyDefinition = {
  type: 'Enum',
  default: 'EaseOut',
  values: TYPES['animation/fade']!.animationEasing!.values,
};
export function registerEffect(e: CustomEffect): string {
  const t = define('effect', e, { 'effect/enabled': { type: 'Bool', default: true } });
  customEffects.set(t, e);
  return t;
}
export function registerTransition(e: CustomTransition): string {
  if (!e.glsl && !e.frame) {
    throw new TypeError(`The transition "${e.id}" needs either glsl or frame`);
  }
  const t = define('transition', e, {
    'playback/duration': { type: 'Double', default: 0.6, min: 0 },
    'transition/easing': { ...EASE, default: e.easing ?? 'Linear' },
  });
  customTransitions.set(t, e);
  return t;
}
export function registerAnimation(e: CustomAnimation): string {
  const t = define('animation', e, {
    'playback/duration': { type: 'Double', default: e.kind === 'loop' ? 2 : 0.6, min: 0 },
    animationEasing: EASE,
  });
  customAnimations.set(t, e);
  return t;
}
/** `time` is taken by the clock. */
export const uniformName = (k: string): string => (k === 'time' ? 'time_' : k);
/** A choice reaches the shader as its place in the list. */
export const uniformsFor = (type: string, values: Record<string, unknown>): Record<string, unknown> => {
  const d = propertiesOf(type);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const own = d[`${type}/${k}`];
    out[own ? uniformName(k) : k] = own?.values ? Math.max(0, own.values.indexOf(v as string)) : v;
  }
  return out;
};
export const valuesOf = (type: string, read: (property: string) => unknown): Values =>
  Object.fromEntries(
    Object.keys(TYPES[type] ?? {})
      .filter((k) => k.startsWith(`${type}/`))
      .map((k) => [k.slice(type.length + 1), read(k)]),
  );
/** Whether an animation type loops. Built-in names say so; custom ones were asked. */
export const isLoop = (short: string): boolean =>
  short.endsWith('_loop') || customAnimations.get(`animation/${short}`)?.kind === 'loop';
const LABELS: Record<string, string> = {
  'effect/duotone_filter': 'Tint',
  'effect/pixelize': 'Mosaic',
  'effect/green_screen': 'Remove green',
  'effect/color': 'Color correction',
  'effect/tv_glitch': 'Glitch',
  'effect/shifter': 'RGB split',
  'effect/half_tone': 'Halftone',
  'transition/cross-fade': 'Dissolve',
  'transition/fade-to-black': 'Dip to black',
  'transition/fade-to-white': 'Dip to white',
  'transition/cross-zoom': 'Zoom',
};
export const labelOfType = (type: string): string | undefined =>
  LABELS[type] ??
  (customEffects.get(type) ?? customTransitions.get(type) ?? customAnimations.get(type))?.label;
/** Take a type away again. Blocks that use it stay in the document and simply stop drawing. */
export function unregister(type: string): void {
  if (customEffects.delete(type) || customTransitions.delete(type) || customAnimations.delete(type)) {
    delete TYPES[type];
  }
}
/** The whole fragment shader around a plugin's `effect` function. */
export function fragmentOf(type: string): string {
  const cut = customTransitions.get(type);
  const glsl = cut?.glsl ?? customEffects.get(type)!.glsl;
  const d = propertiesOf(type);
  const uniforms = Object.keys(d)
    .filter((k) => k.startsWith(`${type}/`) && (typeof d[k]!.default !== 'string' || d[k]!.values))
    .map(
      (k) =>
        `uniform ${typeof d[k]!.default === 'object' ? 'vec4' : 'float'} ${uniformName(k.slice(type.length + 1))};`,
    );
  const pictures = customEffects.get(type)?.map ? 1 : (customEffects.get(type)?.pictures?.length ?? 0);
  return `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uInputClamp;
uniform float time;
uniform vec2 resolution;
uniform vec3 clipX;
uniform vec3 clipY;
uniform vec2 clipSize;
uniform vec2 uOrigin;
vec2 inClip(vec2 uv) { vec3 p = vec3(uv * uOutputFrame.zw + uOrigin, 1.0); return vec2(dot(clipX, p), dot(clipY, p)); }
vec2 fromClip(vec2 l) { float det = clipX.x * clipY.y - clipX.y * clipY.x; vec2 p = l - vec2(clipX.z, clipY.z); return (vec2(clipY.y * p.x - clipX.y * p.y, clipX.x * p.y - clipY.x * p.x) / det - uOrigin) / uOutputFrame.zw; }
${uniforms.join('\n')}
${Array.from({ length: pictures }, (_, i) => `uniform sampler2D picture${i};\nuniform vec2 picture${i}Size;`).join('\n')}
${cut ? 'uniform sampler2D uBefore;\nuniform float progress;\nvec4 before(vec2 uv) { return texture(uBefore, clamp(uv, 0.0, 1.0)); }' : ''}
vec4 source(vec2 uv) { return texture(uTexture, clamp(uv * uOutputFrame.zw * uInputSize.zw, uInputClamp.xy, uInputClamp.zw)); }
${cut ? 'vec4 after(vec2 uv) { return source(clamp(uv, 0.0, 1.0)); }' : ''}
${new RegExp(`vec4\\s+${cut ? 'transition' : 'effect'}\\s*\\(`).test(glsl) ? glsl : `vec4 ${cut ? 'transition' : 'effect'}(vec2 uv) {\n${glsl}\n}`}
void main() { finalColor = ${cut ? 'transition' : 'effect'}(vTextureCoord * uInputSize.xy / uOutputFrame.zw); }`;
}
/** Compile a shader now, so a mistake shows up where the effect is registered. Does nothing without WebGL. */
export function checkEffect(type: string): void {
  const gl = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('webgl2');
  if (!gl) {
    return;
  }
  const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(shader, fragmentOf(type));
  gl.compileShader(shader);
  const problem = gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? null : gl.getShaderInfoLog(shader);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (problem) {
    throw new TypeError(`The shader for "${type.split('/')[1]}" does not compile: ${problem.trim()}`);
  }
}
