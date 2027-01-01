/** Effects that need several passes: a true Gaussian at any size, and what is built on one. */
import {
  defaultFilterVert,
  Filter,
  type FilterSystem,
  GlProgram,
  type RenderSurface,
  Texture,
  TexturePool,
} from 'pixi.js';
import { originOf } from './shaders';

const HEAD = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
`;
/** 16 taps to each side, out to three standard deviations. */
const PASS = `${HEAD}uniform vec2 uStep;
uniform float uSigma;
void main() {
  vec4 sum = texture(uTexture, vTextureCoord); float all = 1.0, gap = length(uStep);
  for (int i = 1; i <= 16; i++) {
    float x = float(i) * gap, w = exp(-0.5 * x * x / (uSigma * uSigma)); vec2 d = uStep * float(i) * uInputSize.zw;
    sum += w * (texture(uTexture, clamp(vTextureCoord + d, uInputClamp.xy, uInputClamp.zw)) + texture(uTexture, clamp(vTextureCoord - d, uInputClamp.xy, uInputClamp.zw))); all += 2.0 * w;
  }
  finalColor = sum / all;
}`;
const PLACE = `uniform vec2 uOrigin;
uniform vec3 uX;
uniform vec3 uY;
uniform vec2 uClip;
uniform vec4 uShape;
uniform vec3 uSize;
`;
/** How much of the blur a place gets. */
const MUCH = `float much(vec2 at) {
  vec3 q = vec3(at, 1.0); vec2 p = vec2(dot(uX, q), dot(uY, q)) * uClip, a = uShape.xy * uClip, b = uShape.zw * uClip;
  if (uSize.x < 0.5) { vec2 d = b - a; return clamp(dot(p - a, d) / max(dot(d, d), 1e-4), 0.0, 1.0); }
  float far = uSize.x < 1.5 ? abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / max(length(b - a), 1e-4) : length(p - a);
  return clamp((far - uSize.y) / max(uSize.z, 1e-3), 0.0, 1.0);
}
`;
/** The same, by as much as each place asks for: nothing in the sharp part, all of it past the ramp. \`uShape\` is two points or a middle, \`uSize\` what kind, how far it stays sharp, how long the ramp is. */
const TILT = `${HEAD}uniform vec2 uStep;
uniform float uSigma;
${PLACE}${MUCH}void main() {
  float k = much(vTextureCoord * uInputSize.xy + uOrigin); vec4 sum = texture(uTexture, vTextureCoord); if (k < 0.004) { finalColor = sum; return; }
  float all = 1.0, gap = length(uStep) * k, s = uSigma * k;
  for (int i = 1; i <= 16; i++) {
    float x = float(i) * gap, w = exp(-0.5 * x * x / (s * s)); vec2 d = uStep * k * float(i) * uInputSize.zw;
    sum += w * (texture(uTexture, clamp(vTextureCoord + d, uInputClamp.xy, uInputClamp.zw)) + texture(uTexture, clamp(vTextureCoord - d, uInputClamp.xy, uInputClamp.zw))); all += 2.0 * w;
  }
  finalColor = sum / all;
}`;
const COMBINE = `${HEAD}uniform sampler2D uFirst;
uniform float uMode;
uniform vec4 uA;
uniform float uBox;
${PLACE}${MUCH}// The share of a normal curve this wide that lies inside 0 to l, seen from x.
float within(float x, float l, float s) { vec2 z = vec2(l - x, x) / (max(s, 1e-3) * 1.7); vec2 g = 1.0 / (1.0 + exp(-z * 2.9)); return g.x + g.y - 1.0; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 b = texture(uTexture, vTextureCoord), c = texture(uFirst, vTextureCoord);
  if (uMode < 0.5 && uBox > 0.0) {
    // A plain rectangle: what lies outside is left out of the blur instead of darkening the edge (upright, the edge of the texture does that already), and holes in the picture blur along.
    vec2 at = vTextureCoord * uInputSize.xy + uOrigin; vec3 q = vec3(at, 1.0); vec2 p = vec2(dot(uX, q), dot(uY, q)) * uClip; float s = uBox * (uSize.x < -0.5 ? 1.0 : much(at));
    float all = s < 0.05 || abs(uX.y * uX.x) < 1e-9 ? 1.0 : max(0.05, within(p.x, uClip.x, s) * within(p.y, uClip.y, s)); vec2 e = min(p, uClip - p) / max(vec2(length(uX.xy), length(uY.xy)) * uClip, vec2(1e-4)); finalColor = clamp(b / all, 0.0, 1.0) * clamp(min(e.x, e.y) + 0.5, 0.0, 1.0); return;
  }
  if (uMode < 0.5) { finalColor = uA.x > 0.5 ? vec4(b.rgb / max(b.a, 1e-4), 1.0) * c.a : b; return; }
  if (uMode < 1.5) {
    // Unsharp mask: what the blur took away is added back, where it is more than noise.
    vec3 soft = b.rgb / max(b.a, 1e-4) * c.a, d = c.rgb - soft; float k = smoothstep(uA.y, uA.y * 1.5 + 1e-4, abs(luma(d)));
    finalColor = vec4(clamp(c.rgb + d * uA.x * (uA.y > 0.0 ? k : 1.0), 0.0, c.a), c.a); return;
  }
  if (uMode < 2.5) { vec3 g = clamp(b.rgb * uA.x, 0.0, 1.0); finalColor = vec4(c.rgb + g - c.rgb * g, max(c.a, min(1.0, luma(g)))); return; }
  // Feathered edge: the blurred outline is one half on the edge, and nothing outside is kept.
  finalColor = c * smoothstep(0.5, 1.0, b.a);
}`;
const BRIGHT = `${HEAD}uniform vec4 uA;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() { vec4 c = texture(uTexture, vTextureCoord); float l = luma(c.rgb); finalColor = vec4(c.rgb * smoothstep(uA.y - 0.1, uA.y + 0.1, l), c.a * smoothstep(uA.y - 0.1, uA.y + 0.1, l)); }`;
type Uniforms = Record<string, unknown>;
const uniformsOf = (f: Filter): Uniforms => (f.resources as { own: { uniforms: Uniforms } }).own.uniforms;
const make = (
  fragment: string,
  name: string,
  own: Record<string, { value: unknown; type: string }>,
  more: Record<string, unknown> = {},
): Filter =>
  new Filter({
    glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment, name }),
    resources: { own, ...more } as never,
  });

export type BlurMode = 'blur' | 'unsharp' | 'glow' | 'feather';
/** Where a blur begins and how it grows, across the clip. */
export interface Tilt {
  kind: 0 | 1 | 2;
  points: [number, number, number, number];
  size: number;
  ramp: number;
  place: { x: [number, number, number]; y: [number, number, number]; width: number; height: number };
}
/** Where the clip is, for a rectangle whose edge stays sharp. `sigma` is in the clip's own pixels. */
export interface Box {
  sigma: number;
  place: Tilt['place'];
}
export interface BlurValues {
  tilt?: Tilt;
  box?: Box;
  /** Standard deviation in pixels of the output. */
  sigma: number;
  horizontal?: boolean;
  vertical?: boolean;
  a?: [number, number];
  keep?: boolean;
}
/** Splits a large blur into a few, each with steps no wider than the one before has smoothed. Variances add up. */
export function sigmas(sigma: number): number[] {
  const out: number[] = [];
  let rest = sigma;
  let cap = 8;
  while (rest > 0.05 && out.length < 5) {
    const s = Math.min(rest, cap);
    out.push(s);
    rest = Math.sqrt(Math.max(0, rest * rest - s * s));
    cap = s * 4;
  }
  return out;
}
export class BlurFilter extends Filter {
  private readonly plain = make(PASS, 'gauss', {
    uStep: { value: new Float32Array(2), type: 'vec2<f32>' },
    uSigma: { value: 1, type: 'f32' },
  });

  private tilted: Filter | null = null;
  private get pass(): Filter {
    const v3 = () => ({ value: new Float32Array(3), type: 'vec3<f32>' });
    return this.values.tilt
      ? (this.tilted ??= make(TILT, 'gauss-tilt', {
          uStep: { value: new Float32Array(2), type: 'vec2<f32>' },
          uSigma: { value: 1, type: 'f32' },
          uOrigin: { value: new Float32Array(2), type: 'vec2<f32>' },
          uX: v3(),
          uY: v3(),
          uClip: { value: new Float32Array(2), type: 'vec2<f32>' },
          uShape: { value: new Float32Array(4), type: 'vec4<f32>' },
          uSize: v3(),
        }))
      : this.plain;
  }

  private readonly bright: Filter | null;
  private values: BlurValues = { sigma: 0 };
  constructor(private readonly mode: BlurMode) {
    super({
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: COMBINE, name: 'blur-combine' }),
      resources: {
        own: {
          uMode: { value: ['blur', 'unsharp', 'glow', 'feather'].indexOf(mode), type: 'f32' },
          uA: { value: new Float32Array(4), type: 'vec4<f32>' },
          uBox: { value: 0, type: 'f32' },
          uOrigin: { value: new Float32Array(2), type: 'vec2<f32>' },
          uX: { value: new Float32Array(3), type: 'vec3<f32>' },
          uY: { value: new Float32Array(3), type: 'vec3<f32>' },
          uClip: { value: new Float32Array(2), type: 'vec2<f32>' },
          uShape: { value: new Float32Array(4), type: 'vec4<f32>' },
          uSize: { value: new Float32Array(3), type: 'vec3<f32>' },
        },
        uFirst: Texture.EMPTY.source,
      } as never,
    });
    this.bright =
      mode === 'glow'
        ? make(BRIGHT, 'bright', { uA: { value: new Float32Array(4), type: 'vec4<f32>' } })
        : null;
    // A feather has to see where the clip ends, also when that is outside the frame.
    if (mode === 'feather') {
      this.clipToViewport = false;
    }
  }

  set(v: BlurValues): void {
    this.values = v;
    const a = new Float32Array([v.a?.[0] ?? (v.keep ? 1 : 0), v.a?.[1] ?? 0, 0, 0]);
    uniformsOf(this).uA = a;
    if (this.bright) {
      uniformsOf(this.bright).uA = a;
    }
    this.padding =
      this.mode === 'unsharp' || (this.mode === 'blur' && v.keep)
        ? 0
        : Math.min(1200, Math.ceil(v.sigma * 3));
  }

  override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
    const { sigma, horizontal = true, vertical = true } = this.values;
    const spare: Texture[] = [];
    const fresh = (): Texture => {
      const t = TexturePool.getSameSizeTexture(input);
      spare.push(t);
      return t;
    };
    if (this.values.tilt) {
      const u = uniformsOf(this.pass);
      const t = this.values.tilt;
      u.uOrigin = originOf(system);
      u.uX = new Float32Array(t.place.x);
      u.uY = new Float32Array(t.place.y);
      u.uClip = new Float32Array([t.place.width, t.place.height]);
      u.uShape = new Float32Array(t.points);
      u.uSize = new Float32Array([t.kind, t.size, t.ramp]);
    }
    let from = input;
    let pair: [Texture, Texture] | null = null;
    const step = (f: Filter): void => {
      pair ??= [fresh(), fresh()];
      const to = from === pair[0] ? pair[1] : pair[0];
      system.applyFilter(f, from, to, true);
      from = to;
    };
    if (this.bright) {
      step(this.bright);
    }
    for (const s of sigmas(sigma)) {
      for (const [on, x, y] of [
        [horizontal, 1, 0],
        [vertical, 0, 1],
      ] as const) {
        if (on) {
          const u = uniformsOf(this.pass);
          const gap = Math.max(0.05, (s * 3) / 16);
          u.uStep = new Float32Array([x * gap, y * gap]);
          u.uSigma = s;
          step(this.pass);
        }
      }
    }
    const own = uniformsOf(this);
    const box = this.values.box;
    own.uBox = box?.sigma ?? 0;
    if (box) {
      const t = this.values.tilt;
      own.uOrigin = originOf(system);
      own.uX = new Float32Array(box.place.x);
      own.uY = new Float32Array(box.place.y);
      own.uClip = new Float32Array([box.place.width, box.place.height]);
      own.uShape = new Float32Array(t?.points ?? [0, 0, 0, 0]);
      own.uSize = new Float32Array(t ? [t.kind, t.size, t.ramp] : [-1, 0, 0]);
    }
    (this.resources as { uFirst: unknown }).uFirst = input.source;
    system.applyFilter(this, from, output, clear);
    for (const t of spare) {
      TexturePool.returnTexture(t as never);
    }
  }

  override destroy(): void {
    this.plain.destroy();
    this.tilted?.destroy();
    this.bright?.destroy();
    super.destroy();
  }
}
