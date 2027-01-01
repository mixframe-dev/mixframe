/** Effect blocks to GPU filters. Shaders come from the media library; parameters are ours. */
import { getEffectRenderer, type ActiveEffect } from '@miraiclip/renderer';
import {
  defaultFilterVert,
  Filter,
  type FilterSystem,
  GlProgram,
  type RenderSurface,
  type Texture,
} from 'pixi.js';
import type { Evaluator } from '../scene/document/evaluator';
import { customEffects, fragmentOf, uniformsFor, valuesOf } from '../scene/effects/custom-effects';
import type { Color, DesignBlockId } from '../scene/document/types';
import { shaderPrograms } from '../scene/effects/shaders';
import { BlurFilter, type BlurMode, type BlurValues } from './blurs';
import { Grade, type LutTexture } from './grade';
import { originOf, shaderFilter as ownFilter } from './shaders';

const css = (c: Color): string =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
type Read = { n: (k: string) => number; c: (k: string) => string };
type Step = { kind: string; params: Record<string, unknown> };

const MORE = ['highlights', 'shadows', 'whites', 'blacks', 'clarity', 'sharpness', 'temperature'];
const STEPS: Record<string, (r: Read, height: number) => Step[]> = {
  adjustments: ({ n }) => [
    {
      kind: 'colorAdjust',
      params: { brightness: n('brightness'), contrast: n('contrast'), saturation: n('saturation'), hue: 0 },
    },
    ...(n('exposure') ? [{ kind: 'exposure', params: { stops: n('exposure') * 2 } }] : []),
    ...(n('gamma') ? [{ kind: 'gamma', params: { gamma: 2 ** n('gamma') } }] : []),
    ...(MORE.some((k) => n(k))
      ? [{ kind: 'effect/adjust_more', params: Object.fromEntries(MORE.map((k) => [k, n(k)])) }]
      : []),
  ],
  glow: ({ n }) => [
    {
      kind: 'glow',
      params: { intensity: n('amount'), radius: lerp(0.0011, 0.0225, n('size')), threshold: n('darkness') },
    },
  ],
  green_screen: ({ n, c }) => [
    {
      kind: 'chromaKey',
      params: {
        color: c('fromColor'),
        similarity: n('colorMatch'),
        smoothness: n('smoothness'),
        spill: n('spill'),
      },
    },
  ],
  duotone_filter: ({ n, c }) => [
    {
      kind: 'duotone',
      params: { intensity: n('intensity'), shadow: c('darkColor'), highlight: c('lightColor') },
    },
  ],
  pixelize: ({ n }, h) => [{ kind: 'pixelate', params: { size: n('horizontalPixelSize') / h } }],
  half_tone: ({ n }) => [{ kind: 'halftone', params: { size: lerp(0.0023, 0.0281, n('scale')) } }],
  posterize: ({ n }) => [{ kind: 'posterize', params: { levels: Math.round(n('levels')) } }],
  vignette: ({ n }) => [{ kind: 'vignette', params: { intensity: n('darkness'), size: n('offset') } }],
  tilt_shift: ({ n }) => [
    {
      kind: 'tiltShift',
      params: { blur: lerp(0.0011, 0.0169, n('amount')), focus: n('position'), band: 0.25 },
    },
  ],
  tv_glitch: ({ n }) => [{ kind: 'glitch', params: { intensity: n('distortion'), seed: 7 } }],
  shifter: ({ n }) => [{ kind: 'rgbSplit', params: { amount: n('amount') * 0.0169 } }],
  threshold: ({ n }) => [{ kind: 'threshold', params: { threshold: n('level') } }],
  mirror: () => [{ kind: 'mirrorX', params: {} }],
};

const plain = (v: unknown): unknown =>
  typeof v === 'boolean'
    ? Number(v)
    : v && typeof v === 'object'
      ? new Float32Array([(v as Color).r, (v as Color).g, (v as Color).b, (v as Color).a])
      : v;
type Size = { width: number; height: number };
/** Knows where it draws, also when another filter follows. */
class Placed extends Filter {
  override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
    (this.resources as { own: { uniforms: Record<string, unknown> } }).own.uniforms.uOrigin =
      originOf(system);
    super.apply(system, input, output, clear);
  }
}
/** A filter around a plugin-style shader, with a uniform for each property. */
function shaderFilter(
  type: string,
  params: Record<string, unknown>,
  size: Size,
  more: Record<string, number> = {},
  textures: Record<string, unknown> = {},
): Filter {
  const uniforms: Record<string, { value: unknown; type: string }> = {
    time: { value: 0, type: 'f32' },
    resolution: { value: new Float32Array([size.width, size.height]), type: 'vec2<f32>' },
    clipX: { value: new Float32Array([1, 0, 0]), type: 'vec3<f32>' },
    clipY: { value: new Float32Array([0, 1, 0]), type: 'vec3<f32>' },
    clipSize: { value: new Float32Array([size.width, size.height]), type: 'vec2<f32>' },
    uOrigin: { value: new Float32Array(2), type: 'vec2<f32>' },
    ...Object.fromEntries(
      [...Object.entries(uniformsFor(type, params)), ...Object.entries(more)]
        .filter(([n, v]) => typeof v !== 'string' && !n.startsWith('$'))
        .map(([n, v]) => [n, { value: plain(v), type: typeof v === 'object' ? 'vec4<f32>' : 'f32' }]),
    ),
  };
  return new Placed({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: fragmentOf(type),
      name: type.replace(/\W/g, '-'),
    }),
    resources: { own: uniforms, ...textures } as never,
  });
}
export function setUniforms(filter: Filter, values: Record<string, unknown>, size: Size): void {
  const u = (filter.resources as { own: { uniforms: Record<string, unknown> } }).own.uniforms;
  for (const [k, v] of Object.entries(values)) {
    if (typeof v !== 'string' && k in u) {
      u[k] = plain(v);
    }
  }
  u.resolution = new Float32Array([size.width, size.height]);
}
/** Where a clip is on screen: from pixels of the output to 0..1 across it, its size, and how large the output is. */
export interface Place {
  x: [number, number, number];
  y: [number, number, number];
  width: number;
  height: number;
  scale: number;
}
/** Effects with passes of their own, in pixels of a frame 1080 high. */
const PASSES: Record<string, { mode: BlurMode; values(p: Record<string, any>, unit: number): BlurValues }> = {
  'effect/gaussian-blur': {
    mode: 'blur',
    values: (p, u) => ({
      sigma: (p.blurriness / 2) * u,
      horizontal: p.direction !== 'Vertical',
      vertical: p.direction !== 'Horizontal',
      keep: !!p.keepEdges,
    }),
  },
  'effect/unsharp-mask': {
    mode: 'unsharp',
    values: (p, u) => ({ sigma: p.radius * u, a: [p.amount, p.threshold] }),
  },
  'effect/bloom': {
    mode: 'glow',
    values: (p, u) => ({ sigma: (p.radius / 2) * u, a: [p.amount, p.threshold] }),
  },
  'effect/feather-edges': { mode: 'feather', values: (p, u) => ({ sigma: (p.amount / 3) * u }) },
};
function passFilter(
  type: string,
  params: Record<string, unknown>,
  frame: () => Size,
  place: () => Place,
): ActiveEffect {
  const def = PASSES[type]!;
  const filter = new BlurFilter(def.mode);
  const update = (p: Record<string, unknown>): void =>
    filter.set(def.values(p, (frame().height / 1080) * place().scale));
  update(params);
  return { filter, update } as unknown as ActiveEffect;
}
function customFilter(
  type: string,
  params: Record<string, unknown>,
  frame: () => Size,
  place: () => Place,
): ActiveEffect {
  const grow = customEffects.get(type)!.padding;
  const filter = shaderFilter(type, params, frame(), type === 'effect/letterbox' ? { shape: 1 } : {});
  const update = (p: Record<string, unknown>): void => {
    const at = place();
    const u = (filter.resources as { own: { uniforms: Record<string, unknown> } }).own.uniforms;
    setUniforms(
      filter,
      {
        ...uniformsFor(type, p),
        time: p.$time,
        ...(type === 'effect/letterbox' ? { shape: Number(p.ratio) } : {}),
      },
      frame(),
    );
    u.clipX = new Float32Array(at.x);
    u.clipY = new Float32Array(at.y);
    u.clipSize = new Float32Array([at.width, at.height]);
    if (grow) {
      filter.padding = Math.ceil(grow(p));
    }
  };
  update(params);
  return { filter, update } as ActiveEffect;
}
/** The shader of a transition, reading the outgoing picture as a second texture. */
export function cutFilter(
  type: string,
  params: Record<string, unknown>,
  before: Texture,
  size: Size,
): Filter {
  const f = shaderFilter(
    type,
    params,
    size,
    { progress: 0 },
    { uBefore: before.source, uBeforeSampler: before.source.style },
  );
  f.clipToViewport = false;
  f.antialias = 'off';
  f.resolution = 'inherit';
  return f;
}

/** From 0..1 across the clip to pixels, from the way back. */
const forward = ({ x, y }: Place): { x: [number, number, number]; y: [number, number, number] } => {
  const det = x[0] * y[1] - x[1] * y[0] || 1e-9;
  const a = y[1] / det;
  const b = -x[1] / det;
  const c = -y[0] / det;
  const d = x[0] / det;
  return { x: [a, b, -(a * x[2] + b * y[2])], y: [c, d, -(c * x[2] + d * y[2])] };
};
/** A shader of the project's own, evaluated across the clip however it sits in the frame. */
function writtenFilter(
  type: string,
  params: Record<string, unknown>,
  place: () => Place,
  pictures: (uri: string) => Texture | null,
): ActiveEffect | null {
  const filter = ownFilter(type, 'effect', pictures);
  if (!filter) {
    return null;
  }
  const update = (p: Record<string, unknown>): void => {
    const at = place();
    filter.set({
      values: p,
      time: p.$time as number,
      rate: p.$rate as number,
      from: at,
      to: forward(at),
      width: at.width * at.scale,
      height: at.height * at.scale,
    });
  };
  update(params);
  return { filter, update } as unknown as ActiveEffect;
}

/** The live filters of one block. Parameters update in place; shaders rebuild only when the stack changes. */
export class EffectStack {
  private shape = '';
  private active: ActiveEffect[] = [];
  private grades: Grade[] = [];
  private place: Place = { x: [1, 0, 0], y: [0, 1, 0], width: 1, height: 1, scale: 1 };
  sync(
    ev: Evaluator,
    effects: readonly DesignBlockId[],
    local: number,
    frame: () => { width: number; height: number },
    lut: (uri: string) => LutTexture | null = () => null,
    place?: Place,
    pictures: (uri: string) => Texture | null = () => null,
  ): Filter[] {
    if (place) {
      this.place = place;
    }
    const graded: DesignBlockId[] = [];
    const steps = effects.flatMap((id) => {
      const type = ev.block(id).type;
      if (!ev.raw<boolean>(id, 'effect/enabled')) {
        return [];
      }
      if (type === 'effect/color') {
        graded.push(id);
        return [{ kind: type, params: {} }];
      }
      if (customEffects.has(type)) {
        return [
          {
            kind: type,
            params: {
              ...valuesOf(type, (k) => {
                const v = ev.raw(id, k);
                return typeof v === 'number'
                  ? ev.num(id, k, local)
                  : v && typeof v === 'object'
                    ? ev.color(id, k, local)
                    : v;
              }),
              $time: local,
              $rate: ev.state.scene === null ? 30 : ev.raw<number>(ev.state.scene, 'scene/frameRate'),
            },
          },
        ];
      }
      return (
        STEPS[type.slice(7)]?.(
          { n: (k) => ev.num(id, `${type}/${k}`, local), c: (k) => css(ev.color(id, `${type}/${k}`, local)) },
          frame().height,
        ) ?? []
      );
    });
    const shape = steps.map((s) => s.kind).join();
    if (shape !== this.shape) {
      this.destroy();
      this.shape = shape;
      this.active = steps.map((s) =>
        s.kind === 'effect/color'
          ? this.grade()
          : shaderPrograms.has(s.kind)
            ? (writtenFilter(s.kind, s.params, () => this.place, pictures) ??
              customFilter('effect/custom_shader', {}, frame, () => this.place))
            : PASSES[s.kind]
              ? passFilter(s.kind, s.params, frame, () => this.place)
              : customEffects.has(s.kind)
                ? customFilter(s.kind, s.params, frame, () => this.place)
                : getEffectRenderer(s.kind)!(s.params, { compositionSize: frame }),
      );
    } else {
      steps.forEach((s, i) => this.active[i]!.update(s.params));
    }
    graded.forEach((id, i) => this.grades[i]!.update(ev, id, local, lut));
    return this.active.map((a) => a.filter);
  }

  private grade(): ActiveEffect {
    const g = new Grade();
    this.grades.push(g);
    return { filter: g.filter, update() {} } as unknown as ActiveEffect;
  }

  destroy(): void {
    for (const g of this.grades) {
      g.destroy();
    }
    this.grades = [];
    for (const a of this.active) {
      a.filter.destroy();
    }
    this.active = [];
    this.shape = '';
  }
}
