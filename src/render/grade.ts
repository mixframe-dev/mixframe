/** The color correction shader, with its curves and lookup table as float textures. */
import { BufferImageSource, defaultFilterVert, Filter, GlProgram } from 'pixi.js';
import { type CurvePoint, type Lut, sampleCurve } from '../scene/effects/color';
import type { Evaluator } from '../scene/document/evaluator';
import type { DesignBlockId } from '../scene/document/types';

const N = 1024;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp sampler2D uCurves;
uniform highp sampler2D uLut;
uniform vec4 uBalance, uTone, uChroma, uFlags, uLift, uGamma, uGain, uOffset, uKeyRange, uKeyMore, uKeyFix, uKeyFlags, uLutInfo, uLutMin, uLutMax;
const vec3 L = vec3(0.2126, 0.7152, 0.0722);
vec4 row(float x, int y) { float p = clamp(x, 0.0, 1.0) * ${N - 1}.0; int i = int(p); return mix(texelFetch(uCurves, ivec2(i, y), 0), texelFetch(uCurves, ivec2(min(i + 1, ${N - 1}), y), 0), p - float(i)); }
vec4 cell(ivec3 p, int n, int cols) { return texelFetch(uLut, ivec2((p.z % cols) * n + p.x, (p.z / cols) * n + p.y), 0); }
vec3 lut(vec3 c) {
  int n = int(uLutInfo.x), cols = int(uLutInfo.y);
  vec3 u = clamp((c - uLutMin.rgb) / (uLutMax.rgb - uLutMin.rgb), 0.0, 1.0) * float(n - 1);
  ivec3 a = ivec3(min(floor(u), vec3(float(n - 2)))); vec3 f = u - vec3(a);
  if (uLutInfo.z < 2.0) { ivec3 w = a + 1; vec3 o; for (int k = 0; k < 3; k++) { int i = a[k]; o[k] = mix(texelFetch(uLut, ivec2(i % cols, i / cols), 0)[k], texelFetch(uLut, ivec2(w[k] % cols, w[k] / cols), 0)[k], f[k]); } return o; }
  // Tetrahedral: keeps neutrals neutral, unlike a plain blend of eight corners.
  ivec3 s1, s2; vec3 v = f;
  if (f.r >= f.g) { if (f.g >= f.b) { s1 = ivec3(1,0,0); s2 = ivec3(1,1,0); } else if (f.r >= f.b) { s1 = ivec3(1,0,0); s2 = ivec3(1,0,1); v = f.rbg; } else { s1 = ivec3(0,0,1); s2 = ivec3(1,0,1); v = f.brg; } }
  else { if (f.b >= f.g) { s1 = ivec3(0,0,1); s2 = ivec3(0,1,1); v = f.bgr; } else if (f.b >= f.r) { s1 = ivec3(0,1,0); s2 = ivec3(0,1,1); v = f.gbr; } else { s1 = ivec3(0,1,0); s2 = ivec3(1,1,0); v = f.grb; } }
  return ((1.0 - v.x) * cell(a, n, cols) + (v.x - v.y) * cell(a + s1, n, cols) + (v.y - v.z) * cell(a + s2, n, cols) + v.z * cell(a + 1, n, cols)).rgb;
}
vec3 toHsv(vec3 c) { vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0); vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g)); vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r)); float d = q.x - min(q.w, q.y); return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-6)), d / (q.x + 1e-6), q.x); }
vec3 spin(vec3 c, float turns) { float a = turns * 6.2831853, k = cos(a), s = sin(a); vec3 w = vec3(0.57735027); return c * k + cross(w, c) * s + w * dot(w, c) * (1.0 - k); }
vec3 balance(vec3 c, float t, float g, float stops) { vec3 m = exp2(vec3(0.55 * t + 0.12 * g, -0.42 * g, -0.75 * t + 0.12 * g)); m *= exp2(stops) / dot(m, L); return pow(pow(max(c, 0.0), vec3(2.2)) * m, vec3(1.0 / 2.2)); }
float band(float v, float lo, float hi, float soft) { return smoothstep(lo - soft - 1e-4, lo, v) * (1.0 - smoothstep(hi, hi + soft + 1e-4, v)); }
vec3 grade(vec3 c) {
  if (uFlags.z > 0.5 && uFlags.w > 0.5) c = mix(c, lut(c), uLutInfo.w);
  c = balance(c, uBalance.x, uBalance.y, uBalance.z);
  c = (c - 0.435) * (uBalance.w > 0.0 ? 1.0 + 1.3 * uBalance.w : 1.0 + 0.85 * uBalance.w) + 0.435;
  float l = max(dot(c, L), 0.0), h = 1.0 - min(l, 1.0);
  float d = uTone.x * 0.32 * smoothstep(0.35, 0.95, l) + uTone.y * 0.32 * (1.0 - smoothstep(0.05, 0.6, l)) * smoothstep(0.0, 0.14, l) + uTone.z * 0.35 * l * l * l * l + uTone.w * 0.25 * h * h * h * h * h * h;
  c += d * mix(vec3(1.0), c / max(l, 0.04), 0.6 * step(0.04, l));
  c = c + uLift.rgb * (1.0 - c);
  c = pow(max(c * uGain.rgb, 0.0), uGamma.rgb) + uOffset.rgb;
  if (uFlags.x > 0.5) c = vec3(row(c.r, 0).r, row(c.g, 0).g, row(c.b, 0).b);
  if (uFlags.y > 0.5) {
    vec3 v = toHsv(max(c, 0.0)); vec4 q = row(v.x, 1) - 0.5; float w = smoothstep(0.0, 0.12, v.y);
    c = spin(c, q.r * w * 0.34); float g = dot(c, L); c = mix(vec3(g), c, 1.0 + 2.0 * q.g * w); c *= exp2(q.b * 2.4 * w * v.y);
  }
  if (uChroma.z != 0.0) c = spin(c, uChroma.z * 0.5);
  float g = dot(c, L), hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), s = hi > 0.0 ? (hi - lo) / hi : 0.0;
  // Vibrance helps weak colors most and leaves skin alone.
  float skin = 1.0 - 0.5 * band(toHsv(max(c, 0.0)).x, 0.02, 0.11, 0.03);
  c = mix(vec3(g), c, max(0.0, (1.0 + uChroma.x) * (1.0 + uChroma.y * (1.0 - s) * (uChroma.y > 0.0 ? 1.3 * skin : 0.9))));
  if (uKeyFlags.x > 0.5) {
    vec3 v = toHsv(max(c, 0.0)); float far = abs(fract(v.x - uKeyRange.x + 0.5) - 0.5), soft = uKeyMore.z;
    float m = (1.0 - smoothstep(uKeyRange.y * 0.5, uKeyRange.y * 0.5 + soft * 0.35 + 1e-4, far)) * band(v.y, uKeyRange.z, uKeyRange.w, soft * 0.5) * band(dot(c, L), uKeyMore.x, uKeyMore.y, soft * 0.5);
    if (uKeyFlags.z > 0.5) m = 1.0 - m;
    if (uKeyFlags.y > 0.5) return vec3(m);
    vec3 k = balance(spin(c, uKeyFix.x * 0.5), uKeyFlags.w, uKeyMore.w, uKeyFix.z * 2.0); float y = dot(k, L);
    c = mix(c, mix(vec3(y), k, 1.0 + uKeyFix.y), m);
  }
  if (uFlags.z > 0.5 && uFlags.w < 0.5) c = mix(c, lut(c), uLutInfo.w);
  return c;
}
void main() {
  vec4 t = texture(uTexture, vTextureCoord);
  if (t.a <= 0.0) { finalColor = t; return; }
  vec3 c = t.rgb / t.a;
  finalColor = vec4(mix(c, clamp(grade(c), 0.0, 1.0), uKeyFix.w) * t.a, t.a);
}`;

const floats = (data: Float32Array, width: number, height: number): BufferImageSource =>
  new BufferImageSource({
    resource: data,
    width,
    height,
    format: 'rgba32float',
    scaleMode: 'nearest',
    alphaMode: 'no-premultiply-alpha',
    autoGenerateMipmaps: false,
  });
const NO_LUT = new Float32Array(4);
/** A lookup table as a texture: slices of a cube side by side in a square. */
export function lutTexture(l: Lut): { source: BufferImageSource; columns: number } {
  if (l.dimensions === 1) {
    const columns = Math.min(4096, l.size);
    const rows = Math.ceil(l.size / columns);
    const data = new Float32Array(columns * rows * 4);
    data.set(l.data);
    return { source: floats(data, columns, rows), columns };
  }
  const n = l.size;
  const columns = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / columns);
  const data = new Float32Array(columns * rows * n * n * 4);
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      data.set(
        l.data.subarray((z * n + y) * n * 4, ((z * n + y) * n + n) * 4),
        ((Math.floor(z / columns) * n + y) * columns * n + (z % columns) * n) * 4,
      );
    }
  }
  return { source: floats(data, columns * n, rows * n), columns };
}
export type LutTexture = ReturnType<typeof lutTexture> & { lut: Lut };

export class Grade {
  readonly filter: Filter;
  private curves = floats(new Float32Array(N * 2 * 4), N, 2);
  private none = floats(NO_LUT, 1, 1);
  private curveKey = '';
  constructor() {
    const u = Object.fromEntries(
      [
        'uBalance',
        'uTone',
        'uChroma',
        'uFlags',
        'uLift',
        'uGamma',
        'uGain',
        'uOffset',
        'uKeyRange',
        'uKeyMore',
        'uKeyFix',
        'uKeyFlags',
        'uLutInfo',
        'uLutMin',
        'uLutMax',
      ].map((k) => [k, { value: new Float32Array(4), type: 'vec4<f32>' }]),
    );
    this.filter = new Filter({
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: FRAGMENT, name: 'color' }),
      resources: { grade: u, uCurves: this.curves, uLut: this.none } as never,
    });
  }

  update(ev: Evaluator, id: DesignBlockId, t: number, lutOf: (uri: string) => LutTexture | null): void {
    const n = (k: string): number => ev.num(id, `effect/color/${k}`, t);
    const on = (k: string): number => Number(ev.raw<boolean>(id, `effect/color/${k}`));
    const r = this.filter.resources as {
      grade: { uniforms: Record<string, Float32Array> };
      uCurves: unknown;
      uLut: unknown;
    };
    const curve = (k: string): CurvePoint[] =>
      ev.raw(id, `effect/color/curve/${k}`) as unknown as CurvePoint[];
    const straight = (p: CurvePoint[]): boolean => p.length === 2 && p.every((q) => q.x === q.y);
    const rgb = ['master', 'red', 'green', 'blue'].map(curve);
    const hues = ['hueHue', 'hueSaturation', 'hueLuma'].map(curve);
    const key = JSON.stringify([rgb, hues]);
    if (key !== this.curveKey) {
      this.curveKey = key;
      const data = this.curves.resource as Float32Array;
      const [m, ...c] = rgb.map((p) => sampleCurve(p, N, false));
      const h = hues.map((p) => sampleCurve(p, N, true));
      for (let i = 0; i < N; i++) {
        const at = Math.min(1, Math.max(0, m![i]!)) * (N - 1);
        const j = Math.floor(at);
        const f = at - j;
        for (let k = 0; k < 3; k++) {
          data[i * 4 + k] = c[k]![j]! * (1 - f) + c[k]![Math.min(N - 1, j + 1)]! * f;
          data[(N + i) * 4 + k] = h[k]![i]!;
        }
      }
      this.curves.update();
    }
    // Red sits at the wheel's right edge; hue runs counterclockwise, as on a vectorscope drawn upright.
    const wheel = (k: string): [number, number, number, number] => {
      const x = n(`${k}/x`);
      const y = n(`${k}/y`);
      return [x, -0.5 * x + 0.8660254 * y, -0.5 * x - 0.8660254 * y, n(`${k}/level`)];
    };
    const uri = ev.raw<string>(id, 'effect/color/lut/fileURI');
    const lut = uri ? lutOf(uri) : null;
    const off = wheel('offset');
    const lift = wheel('lift');
    const gamma = wheel('gamma');
    const gain = wheel('gain');
    const set = (k: string, ...v: number[]): void => {
      r.grade.uniforms[k] = new Float32Array(v);
    };
    set('uBalance', n('temperature'), n('tint'), n('exposure'), n('contrast'));
    set('uTone', n('highlights'), n('shadows'), n('whites'), n('blacks'));
    set('uChroma', n('saturation'), n('vibrance'), n('hue'), 0);
    set(
      'uFlags',
      Number(!rgb.every(straight)),
      Number(hues.some((p) => p.length > 0)),
      Number(!!lut),
      Number(ev.raw(id, 'effect/color/lut/when') === 'First'),
    );
    const three = (w: number[], f: (v: number) => number): [number, number, number, number] => [
      f(w[0]!),
      f(w[1]!),
      f(w[2]!),
      0,
    ];
    set('uLift', ...three(lift, (v) => v * 0.25 + lift[3]! * 0.3));
    set('uGamma', ...three(gamma, (v) => 2 ** -(v * 0.7 + gamma[3]! * 1.2)));
    set('uGain', ...three(gain, (v) => Math.max(0, 1 + v * 0.5 + gain[3]!)));
    set('uOffset', ...three(off, (v) => v * 0.2 + off[3]! * 0.25));
    set('uKeyRange', n('key/hue'), n('key/hueWidth'), n('key/saturationMin'), n('key/saturationMax'));
    set('uKeyMore', n('key/lumaMin'), n('key/lumaMax'), n('key/softness'), n('key/tint'));
    set('uKeyFix', n('key/shiftHue'), n('key/saturation'), n('key/exposure'), n('amount'));
    set('uKeyFlags', on('key/enabled'), on('key/show'), on('key/invert'), n('key/temperature'));
    if (lut) {
      set('uLutInfo', lut.lut.size, lut.columns, lut.lut.dimensions, n('lut/intensity'));
      set('uLutMin', ...lut.lut.min, 0);
      set('uLutMax', ...lut.lut.max, 0);
    }
    const next = lut?.source ?? this.none;
    if (r.uLut !== next) {
      r.uLut = next;
    }
  }

  /** The filter itself is destroyed with its stack. */
  destroy(): void {
    this.curves.destroy();
    this.none.destroy();
  }
}
