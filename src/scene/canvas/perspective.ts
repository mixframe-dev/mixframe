/** Corner pin and 3D tilt: a flat clip seen at an angle, as one projective map of its own box. */
import type { Evaluator, Matrix } from '../document/evaluator';
import type { DesignBlockId } from '../document/types';

export type Point = readonly [number, number];
export type Quad = readonly [Point, Point, Point, Point];
/** Row by row; maps (x, y, 1) to (X, Y, W). */
export type Projection = readonly [number, number, number, number, number, number, number, number, number];
/** Clockwise from the top left, as the corners are named. */
export const CORNERS = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const;
export const PLACES: Quad = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

export const compose = (a: Projection, b: Projection): Projection =>
  [0, 1, 2].flatMap((r) =>
    [0, 1, 2].map((c) => a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!),
  ) as unknown as Projection;
export const flat = (m: Matrix): Projection => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
export const determinant = ([a, b, c, d, e, f, g, h, i]: Projection): number =>
  a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
export function inverse(p: Projection): Projection | null {
  const [a, b, c, d, e, f, g, h, i] = p;
  const det = determinant(p);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    return null;
  }
  return [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ].map((v) => v / det) as unknown as Projection;
}
/** Where a point lands. Null behind the camera. */
export function project(p: Projection, x: number, y: number): Point | null {
  const w = p[6] * x + p[7] * y + p[8];
  return w > 1e-9 ? [(p[0] * x + p[1] * y + p[2]) / w, (p[3] * x + p[4] * y + p[5]) / w] : null;
}
/** The map from a box onto four corners. Null when they don't make a surface that can be seen, such as three in a line or a bow tie. */
export function onto(width: number, height: number, [a, b, c, d]: Quad): Projection | null {
  const turn = (p: Point, q: Point, r: Point): number =>
    (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
  const turns = [turn(a, b, c), turn(b, c, d), turn(c, d, a), turn(d, a, b)];
  const least = 1e-5 * width * height;
  if (!(turns.every((v) => v > least) || turns.every((v) => v < -least))) {
    return null;
  }
  const sx = a[0] - b[0] + c[0] - d[0];
  const sy = a[1] - b[1] + c[1] - d[1];
  const dx1 = b[0] - c[0];
  const dx2 = d[0] - c[0];
  const dy1 = b[1] - c[1];
  const dy2 = d[1] - c[1];
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [
    (b[0] - a[0] + g * b[0]) / width,
    (d[0] - a[0] + h * d[0]) / height,
    a[0],
    (b[1] - a[1] + g * b[1]) / width,
    (d[1] - a[1] + h * d[1]) / height,
    a[1],
    g / width,
    h / height,
    1,
  ];
}
/** The tilt alone, around the clip's pivot. The camera stands `distance` clip-diagonals away. */
export function tiltOf(
  ev: Evaluator,
  id: DesignBlockId,
  local: number,
  width: number,
  height: number,
): Projection | null {
  const x = ev.num(id, 'tilt/x', local);
  const y = ev.num(id, 'tilt/y', local);
  if (!x && !y) {
    return null;
  }
  const far = Math.max(0.6, ev.num(id, 'tilt/distance', local)) * Math.hypot(width, height);
  const cx = ev.num(id, 'transform/anchor/x', local) * width;
  const cy = ev.num(id, 'transform/anchor/y', local) * height;
  const ca = Math.cos(x);
  const sa = Math.sin(x);
  const cb = Math.cos(y);
  const sb = Math.sin(y);
  // Turn around the upright axis, then the level one; depth divides.
  const m: Projection = [cb, 0, 0, sa * sb, ca, 0, (-ca * sb) / far, sa / far, 1];
  return compose([1, 0, cx, 0, 1, cy, 0, 0, 1], compose(m, [1, 0, -cx, 0, 1, -cy, 0, 0, 1]));
}
/** Where the pinned corners are, in the clip's own space, before any tilt. */
export const pinsOf = (
  ev: Evaluator,
  id: DesignBlockId,
  local: number,
  width: number,
  height: number,
): Quad =>
  CORNERS.map((c, i) => [
    (PLACES[i]![0] + ev.num(id, `pin/${c}/x`, local)) * width,
    (PLACES[i]![1] + ev.num(id, `pin/${c}/y`, local)) * height,
  ]) as unknown as Quad;
export type Look =
  | { /** Nothing to do. */ kind: 'flat' }
  | { /** Edge-on, or corners that make no surface. */ kind: 'gone' }
  | { kind: 'seen'; map: Projection };
const FLAT: Look = { kind: 'flat' };
const GONE: Look = { kind: 'gone' };
/** How a clip's box appears: corner pin first, then tilt. */
export function lookOf(ev: Evaluator, id: DesignBlockId, local: number, width: number, height: number): Look {
  const type = ev.block(id).type;
  if ((type !== 'graphic' && type !== 'text' && type !== 'group') || !(width > 0 && height > 0)) {
    return FLAT;
  }
  const pinned = ev.raw<boolean>(id, 'pin/enabled');
  const tilt = tiltOf(ev, id, local, width, height);
  if (!pinned && !tilt) {
    return FLAT;
  }
  const pin = pinned ? onto(width, height, pinsOf(ev, id, local, width, height)) : null;
  if (pinned && !pin) {
    return GONE;
  }
  const map = pin && tilt ? compose(tilt, pin) : (pin ?? tilt)!;
  if (Math.abs(determinant(map)) < 1e-4) {
    return GONE;
  }
  return { kind: 'seen', map };
}
export const cornersOf = (map: Projection, width: number, height: number): Quad | null => {
  const q = PLACES.map(([x, y]) => project(map, x * width, y * height));
  return q.every(Boolean) ? (q as unknown as Quad) : null;
};
