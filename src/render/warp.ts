/** Draws a clip in perspective: each pixel on screen looks up where on the flat picture it came from. */
import { defaultFilterVert, GlProgram } from 'pixi.js';
import { at, PlacedFilter } from './placed-filter';
import type { Matrix } from '../scene/document/evaluator';
import {
  compose,
  cornersOf,
  flat,
  inverse,
  project,
  PLACES,
  type Projection,
} from '../scene/canvas/perspective';

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uPlace;
uniform vec4 uInputClamp;
uniform vec4 uA;
uniform vec4 uB;
uniform vec4 uC;
vec4 look(vec2 at) {
  vec3 p = vec3(at, 1.0); float w = dot(uC.xyz, p);
  if (w <= 1e-6) return vec4(0.0);
  vec2 q = vec2(dot(uA.xyz, p), dot(uB.xyz, p)) / w - uPlace.xy, inside = step(vec2(0.0), q) * step(q, uOutputFrame.zw);
  return texture(uTexture, clamp(q * uInputSize.zw, uInputClamp.xy, uInputClamp.zw)) * inside.x * inside.y;
}
void main() {
  // Several looks for each pixel keep slanted edges and squeezed detail smooth.
  vec2 at = vTextureCoord * uInputSize.xy + uPlace.xy, step1 = vec2(length(dFdx(at)), length(dFdy(at)));
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) sum += look(at + (vec2(float(x), float(y)) - 1.0) / 3.0 * step1);
  finalColor = sum / 9.0;
}`;
export class WarpFilter extends PlacedFilter {
  constructor() {
    super({
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: FRAGMENT, name: 'perspective' }),
      resources: {
        at: at(),
        warp: {
          uA: { value: new Float32Array(4), type: 'vec4<f32>' },
          uB: { value: new Float32Array(4), type: 'vec4<f32>' },
          uC: { value: new Float32Array(4), type: 'vec4<f32>' },
        },
      },
    });
    this.clipToViewport = false;
  }

  /** False when the clip can't be seen this way. */
  set(map: Projection, screen: Matrix, width: number, height: number): boolean {
    const to = flat(screen);
    const from = inverse(to);
    const back = from && inverse(compose(to, compose(map, from)));
    const corners = cornersOf(map, width, height);
    if (!from || !back || !corners) {
      return false;
    }
    // Scaled so that the visible side is the positive one.
    const middle = project(map, width / 2, height / 2);
    const m = middle && project(to, ...middle);
    if (!m) {
      return false;
    }
    const sign = back[6] * m[0] + back[7] * m[1] + back[8] < 0 ? -1 : 1;
    const u = (this.resources as { warp: { uniforms: Record<string, Float32Array> } }).warp.uniforms;
    u.uA = new Float32Array([back[0] * sign, back[1] * sign, back[2] * sign, 0]);
    u.uB = new Float32Array([back[3] * sign, back[4] * sign, back[5] * sign, 0]);
    u.uC = new Float32Array([back[6] * sign, back[7] * sign, back[8] * sign, 0]);
    // Room for corners that move outside the flat picture, within what a texture can hold.
    const old = PLACES.map(([x, y]) => project(to, x * width, y * height)!);
    const now = corners.map((c) => project(to, ...c)!);
    const side = (l: (readonly [number, number])[], k: 0 | 1, f: (...n: number[]) => number): number =>
      f(...l.map((p) => p[k]));
    const out = Math.max(
      side(old, 0, Math.min) - side(now, 0, Math.min),
      side(old, 1, Math.min) - side(now, 1, Math.min),
      side(now, 0, Math.max) - side(old, 0, Math.max),
      side(now, 1, Math.max) - side(old, 1, Math.max),
    );
    this.padding = Math.min(2400, Math.max(2, Math.ceil(out) + 2));
    return true;
  }
}
