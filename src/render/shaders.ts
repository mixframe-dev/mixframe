/** Draws the shaders people write: each pass into a picture of the clip's own size, upright and bottom up, the last one in place. */
import {
  defaultFilterVert,
  Filter,
  type FilterSystem,
  GlProgram,
  Matrix,
  type RenderSurface,
  RenderTexture,
  type Texture,
  Texture as T,
} from 'pixi.js';
import {
  failsToRun,
  passSource,
  type ShaderKind,
  shaderPrograms,
  WHOLE_VERTEX,
} from '../scene/effects/shaders';
import type { Color } from '../scene/document/types';

type Uniforms = Record<string, unknown>;
type Pictures = (uri: string) => Texture | null;
const own = (f: Filter): Uniforms => (f.resources as { own: { uniforms: Uniforms } }).own.uniforms;
const HEAD =
  '#version 300 es\nprecision highp float;\nin vec2 vTextureCoord;\nout vec4 finalColor;\nuniform sampler2D uTexture;\nuniform vec4 uInputSize;\n';
/** Colors are handed over without their alpha multiplied in, which is what shared shaders expect. */
const PLAIN = 'vec4 plain(vec4 c) { return vec4(c.a > 0.0 ? min(c.rgb / c.a, 1.0) : vec3(0.0), c.a); }\n';
/** The clip as it is on screen, straightened out. */
const LIFT = `${HEAD}uniform vec3 uX;\nuniform vec3 uY;\nuniform vec2 uOrigin;\nuniform vec2 uFrame;\n${PLAIN}void main() {
  vec3 at = vec3(vTextureCoord.x, 1.0 - vTextureCoord.y, 1.0); vec2 p = vec2(dot(uX, at), dot(uY, at)) - uOrigin;
  vec2 in_ = step(vec2(0.0), p) * step(p, uFrame); finalColor = plain(texture(uTexture, clamp(p, vec2(0.5), uFrame - 0.5) * uInputSize.zw)) * in_.x * in_.y;
}`;
const TURN = `${HEAD}${PLAIN}void main() { finalColor = plain(texture(uTexture, vec2(vTextureCoord.x, 1.0 - vTextureCoord.y))); }`;
const none = (): Uniforms => ({
  iChannel0: T.EMPTY.source,
  iChannel1: T.EMPTY.source,
  iChannel2: T.EMPTY.source,
  iChannel3: T.EMPTY.source,
});
const program = (fragment: string, name: string, vertex = WHOLE_VERTEX): GlProgram =>
  GlProgram.from({ vertex, fragment, name });

export interface ShaderState {
  /** By name: numbers, colors, option names and picture addresses. */
  values: Record<string, unknown>;
  time: number;
  rate: number;
  progress?: number;
  /** From 0..1 across the clip to pixels, and back. */
  to?: { x: readonly [number, number, number]; y: readonly [number, number, number] };
  from?: { x: readonly [number, number, number]; y: readonly [number, number, number] };
  width: number;
  height: number;
}
/** Where the area a filter works on begins, in pixels of the output. */
const SPOT = {
  worldTransform: new Matrix(),
  renderGroup: null,
  parentRenderGroup: null,
  texture: { orig: { width: 1, height: 1 } },
  anchor: { x: 0, y: 0 },
};
const spot = new Matrix();
export function originOf(system: FilterSystem): Float32Array {
  system.calculateSpriteMatrix(spot, SPOT as never);
  return new Float32Array([spot.tx, spot.ty]);
}

export class ShaderFilter extends Filter {
  private readonly passes: Filter[] = [];
  private readonly lift: Filter;
  private readonly turn = new Filter({ glProgram: program(TURN, 'shader-turn'), resources: {} as never });
  private targets = new Map<string, RenderTexture>();
  private turned = new Map<string, unknown>();
  private state: ShaderState = { values: {}, time: 0, rate: 30, width: 1, height: 1 };
  constructor(
    private readonly type: string,
    private readonly kind: ShaderKind,
    private readonly pictures: Pictures,
    private readonly sides: { before: Texture; after: Texture } | null = null,
  ) {
    const { definition: d } = shaderPrograms.get(type)!;
    const last = d.passes.length - 1;
    const uniforms = (): Record<string, { value: unknown; type: string; size?: number }> => ({
      iResolution: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
      iTime: { value: 0, type: 'f32' },
      iTimeDelta: { value: 0, type: 'f32' },
      iFrameRate: { value: 30, type: 'f32' },
      iFrame: { value: 0, type: 'i32' },
      iProgress: { value: 0, type: 'f32' },
      iChannelResolution: { value: new Float32Array(12), type: 'vec3<f32>', size: 4 },
      ...Object.fromEntries(
        (d.parameters ?? []).map((q) => [
          q.name,
          q.type === 'color'
            ? { value: new Float32Array(4), type: 'vec4<f32>' }
            : { value: 0, type: q.type === 'float' ? 'f32' : 'i32' },
        ]),
      ),
    });
    super({
      glProgram: program(passSource(d, last, kind), type.replace(/\W/g, '-'), defaultFilterVert),
      resources: {
        own: {
          ...uniforms(),
          ...(kind === 'effect'
            ? {
                nle_origin: { value: new Float32Array(2), type: 'vec2<f32>' },
                nle_x: { value: new Float32Array(3), type: 'vec3<f32>' },
                nle_y: { value: new Float32Array(3), type: 'vec3<f32>' },
              }
            : {}),
        },
        ...none(),
      } as never,
    });
    for (let i = 0; i < last; i++) {
      this.passes.push(
        new Filter({
          glProgram: program(passSource(d, i, kind), `${type.replace(/\W/g, '-')}-${i}`),
          resources: { own: uniforms(), ...none() } as never,
          blend: false,
        } as never),
      );
    }
    for (const f of [...this.passes, this.turn]) {
      f.blendMode = 'none';
    }
    this.lift = new Filter({
      glProgram: program(LIFT, 'shader-lift'),
      resources: {
        own: {
          uX: { value: new Float32Array(3), type: 'vec3<f32>' },
          uY: { value: new Float32Array(3), type: 'vec3<f32>' },
          uOrigin: { value: new Float32Array(2), type: 'vec2<f32>' },
          uFrame: { value: new Float32Array(2), type: 'vec2<f32>' },
        },
      } as never,
    });
    this.lift.blendMode = 'none';
    // The shader sees the whole clip, also the part outside the frame.
    this.clipToViewport = false;
    this.antialias = 'off';
    this.resolution = 'inherit';
  }

  set(s: ShaderState): void {
    this.state = s;
  }

  /** A picture to draw into, of exactly this size. */
  private target(key: string, width: number, height: number, format?: string): RenderTexture {
    const w = Math.max(1, Math.min(4096, Math.round(width)));
    const h = Math.max(1, Math.min(4096, Math.round(height)));
    const had = this.targets.get(key);
    if (had && had.source.pixelWidth === w && had.source.pixelHeight === h) {
      return had;
    }
    had?.destroy(true);
    this.turned.delete(key);
    const made = RenderTexture.create({
      width: w,
      height: h,
      resolution: 1,
      antialias: false,
      ...(format ? { format: format as never } : {}),
    });
    this.targets.set(key, made);
    return made;
  }

  private flat(system: FilterSystem, key: string, from: Texture, always: boolean): RenderTexture {
    const t = this.target(key, from.source.pixelWidth, from.source.pixelHeight);
    if (always || this.turned.get(key) !== from.source) {
      system.applyFilter(this.turn, from, t, true);
      this.turned.set(key, from.source);
    }
    return t;
  }

  override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
    const { state: s, kind } = this;
    const { definition: d } = shaderPrograms.get(this.type)!;
    const origin = originOf(system);
    const size = {
      width: Math.max(1, Math.min(4096, Math.round(s.width))),
      height: Math.max(1, Math.min(4096, Math.round(s.height))),
    };
    // Buffers keep more than 8 bits a channel where the machine can draw such pictures.
    const float = !!(
      system.renderer as unknown as { context?: { extensions?: { colorBufferFloat?: unknown } } }
    ).context?.extensions?.colorBufferFloat;
    const format = (f?: string): string | undefined =>
      float ? (f === 'rgba32f' ? 'rgba32float' : 'rgba16float') : undefined;
    const done = new Map<string, RenderTexture>();
    const read = (source: string, name: string): RenderTexture | null => {
      const key = `${source}:${name}`;
      const had = done.get(key);
      if (had) {
        return had;
      }
      let t: RenderTexture | null = null;
      if (source === 'effect-input') {
        t = this.target(key, size.width, size.height);
        const u = own(this.lift);
        u.uX = new Float32Array(s.to!.x);
        u.uY = new Float32Array(s.to!.y);
        u.uOrigin = origin;
        u.uFrame = new Float32Array([input.frame.width, input.frame.height]);
        system.applyFilter(this.lift, input, t, true);
      } else if (source === 'transition-outgoing') {
        t = this.flat(system, key, this.sides!.before, true);
      } else if (source === 'transition-incoming') {
        t = this.flat(system, key, this.sides!.after, true);
      } else if (source === 'input') {
        const uri = String(s.values[`${name}FileURI`] ?? '');
        const p = uri ? this.pictures(uri) : null;
        if (p) {
          t = this.flat(system, key, p, false);
        }
      }
      if (t) {
        done.set(key, t);
      }
      return t;
    };
    d.passes.forEach((p, i) => {
      const last = i === d.passes.length - 1;
      const f = last ? this : this.passes[i]!;
      const sizes = new Float32Array(12);
      const r = f.resources as Record<string, unknown>;
      const channels = (p.channels ?? []).map((c) =>
        c && c.source !== 'empty' ? read(c.source!, c.name ?? '') : null,
      );
      channels.forEach((t, k) => {
        const c = p.channels![k]!;
        r[`iChannel${k}`] = (t ?? T.EMPTY).source;
        if (!t) {
          return;
        }
        sizes.set([t.source.pixelWidth, t.source.pixelHeight, 1], k * 3);
        const style = t.source.style;
        const wrap = c.wrap === 'repeat' ? 'repeat' : 'clamp-to-edge';
        const filter = c.filter ?? 'linear';
        if (style.addressMode !== wrap || style.scaleMode !== filter) {
          style.addressMode = wrap;
          style.scaleMode = filter;
          style.update();
        }
      });
      const to = last
        ? null
        : this.target(
            `currentPass:${p.name}`,
            p.width || size.width,
            p.height || size.height,
            format(p.format),
          );
      const u = own(f);
      u.iResolution = new Float32Array([
        to?.source.pixelWidth ?? size.width,
        to?.source.pixelHeight ?? size.height,
        1,
      ]);
      u.iTime = s.time;
      u.iTimeDelta = 1 / s.rate;
      u.iFrameRate = s.rate;
      u.iFrame = Math.floor(s.time * s.rate + 1e-4);
      u.iProgress = s.progress ?? 0;
      u.iChannelResolution = sizes;
      for (const q of d.parameters ?? []) {
        const v = s.values[q.name];
        if (q.type === 'color') {
          const c = v as Color & { r: number; g: number; b: number; a: number };
          u[q.name] = new Float32Array([c.r, c.g, c.b, c.a]);
        } else {
          u[q.name] =
            q.type === 'int'
              ? Math.round(v as number)
              : q.type === 'bool'
                ? Number(!!v)
                : q.type === 'enum'
                  ? Math.max(
                      0,
                      q.options.findIndex((o) => o.value === v),
                    )
                  : v;
        }
      }
      if (last) {
        if (kind === 'effect') {
          u.nle_origin = origin;
          u.nle_x = new Float32Array(s.from!.x);
          u.nle_y = new Float32Array(s.from!.y);
        }
        system.applyFilter(this, input, output, clear);
      } else {
        system.applyFilter(f, input, to!, true);
        done.set(`currentPass:${p.name}`, to!);
      }
    });
  }

  override destroy(): void {
    for (const t of this.targets.values()) {
      t.destroy(true);
    }
    this.targets.clear();
    for (const f of [...this.passes, this.lift, this.turn]) {
      f.destroy();
    }
    super.destroy();
  }
}
/** Null when the program can't run here, so the clip shows without it. */
export const shaderFilter = (
  type: string,
  kind: ShaderKind,
  pictures: Pictures,
  sides?: { before: Texture; after: Texture },
): ShaderFilter | null => (failsToRun(type) ? null : new ShaderFilter(type, kind, pictures, sides ?? null));
