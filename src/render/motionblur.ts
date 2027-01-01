/** Motion blur from the clip's real path: every pixel is averaged along where it travels while the shutter is open. */
import { defaultFilterVert, GlProgram } from 'pixi.js';
import { type Evaluator, invert, type Matrix, multiply } from '../scene/document/evaluator';
import { at, PlacedFilter } from './placed-filter';
import type { DesignBlockId } from '../scene/document/types';
import { type Motion, motionAt } from './motion';

const KNOTS = 13;
/** Block space to its parent's, with the animation's offset, turn and size around the middle. */
export function moved(local: Matrix, motion: Motion, cx: number, cy: number): Matrix {
  const cos = Math.cos(motion.rotation) * motion.scale;
  const sin = Math.sin(motion.rotation) * motion.scale;
  const turned = multiply(
    [1, 0, 0, 1, motion.dx, motion.dy],
    multiply(local, [cos, sin, -sin, cos, cx - (cos * cx - sin * cy), cy - (sin * cx + cos * cy)]),
  );
  const { sx, sy } = motion;
  if (sx === 1 && sy === 1) {
    return turned;
  }
  const ax = motion.ax * cx * 2;
  const ay = motion.ay * cy * 2;
  return multiply(turned, [sx, 0, 0, sy, ax - ax * sx, ay - ay * sy]);
}
export interface Trail {
  steps: Float32Array;
  reach: number;
}
/** For each moment the shutter is open, how a pixel on screen now maps to the picture then. Null when nothing moves enough to see. */
export function trailOf(
  ev: Evaluator,
  id: DesignBlockId,
  time: number,
  frame: { width: number; height: number },
  scale: number,
  space: Matrix,
  now: Matrix,
  width: number,
  height: number,
): Trail | null {
  const start = ev.start(id);
  const end = start + ev.duration(id) - 1e-4;
  const fps = ev.state.scene === null ? 30 : ev.raw<number>(ev.state.scene, 'scene/frameRate');
  const open = ev.num(id, 'motionBlur/shutter', time - start) / 360 / fps;
  if (Math.abs(now[0] * now[3] - now[1] * now[2]) < 1e-9 || open <= 0) {
    return null;
  }
  const back = invert(space);
  const toScreen: Matrix = multiply([scale, 0, 0, scale, 0, 0], space);
  const fromScreen = invert(toScreen);
  const steps = new Float32Array(KNOTS * 6);
  let reach = 0;
  const corners: [number, number][] = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  const at = (m: Matrix, [x, y]: [number, number]): [number, number] => [
    m[0] * x + m[2] * y + m[4],
    m[1] * x + m[3] * y + m[5],
  ];
  const screen = multiply(toScreen, now);
  for (let i = 0; i < KNOTS; i++) {
    const t = Math.min(end, Math.max(start, time + (i / (KNOTS - 1) - 0.5) * open));
    const size = ev.size(id, t);
    let then = moved(
      multiply(back, ev.worldMatrix(id, t)),
      motionAt(ev, id, t, frame),
      size.width / 2,
      size.height / 2,
    );
    if (Math.abs(then[0] * then[3] - then[1] * then[2]) < 1e-9) {
      then = now;
    }
    const s = multiply(toScreen, then);
    for (const c of corners) {
      const p = at(screen, c);
      const q = at(s, c);
      reach = Math.max(reach, Math.hypot(p[0] - q[0], p[1] - q[1]));
    }
    steps.set(multiply(multiply(toScreen, multiply(now, invert(then))), fromScreen), i * 6);
  }
  return reach < 0.7 ? null : { steps, reach };
}
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uPlace;
uniform vec4 uInputClamp;
uniform vec3 uX[${KNOTS}];
uniform vec3 uY[${KNOTS}];
uniform float uCount;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 p = vec3(vTextureCoord * uInputSize.xy + uPlace.xy, 1.0);
  vec4 sum = vec4(0.0); float jitter = hash(gl_FragCoord.xy); int n = int(uCount);
  for (int i = 0; i < n; i++) {
    float t = (float(i) + jitter) / uCount * ${KNOTS - 1}.0; int k = min(int(t), ${KNOTS - 2}); float f = t - float(k);
    vec2 q = mix(vec2(dot(uX[k], p), dot(uY[k], p)), vec2(dot(uX[k + 1], p), dot(uY[k + 1], p)), f) - uPlace.xy;
    vec2 inside = step(vec2(0.0), q) * step(q, uOutputFrame.zw);
    sum += texture(uTexture, clamp(q * uInputSize.zw, uInputClamp.xy, uInputClamp.zw)) * inside.x * inside.y;
  }
  finalColor = sum / uCount;
}`;
export class MotionBlurFilter extends PlacedFilter {
  constructor() {
    super({
      glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: FRAGMENT, name: 'motion-blur' }),
      resources: {
        at: at(),
        trail: {
          uX: { value: new Float32Array(KNOTS * 3), type: 'vec3<f32>', size: KNOTS },
          uY: { value: new Float32Array(KNOTS * 3), type: 'vec3<f32>', size: KNOTS },
          uCount: { value: 16, type: 'f32' },
        },
      },
    });
    this.clipToViewport = false;
  }

  set({ steps, reach }: Trail): void {
    const u = (this.resources as { trail: { uniforms: Record<string, unknown> } }).trail.uniforms;
    const x = new Float32Array(KNOTS * 3);
    const y = new Float32Array(KNOTS * 3);
    for (let i = 0; i < KNOTS; i++) {
      const [a, b, c, d, e, f] = steps.subarray(i * 6, i * 6 + 6) as unknown as Matrix;
      x.set([a, c, e], i * 3);
      y.set([b, d, f], i * 3);
    }
    u.uX = x;
    u.uY = y;
    u.uCount = Math.min(48, Math.max(12, Math.ceil(reach / 4)));
    // Room for the trail, within what a texture can hold.
    this.padding = Math.min(1200, Math.ceil(reach) + 2);
  }
}
