/** Paths as data: into points and back, moved, measured, and cut out of one another. Works without a page. */
import {
  arcSegmentToCubics,
  FillRule,
  pathFromPathData,
  PathBoolean,
  PathBooleanOperation,
  pathToPathData,
} from 'path-bool';
import { EngineError } from '../../core/errors';
import type { Evaluator, Matrix } from '../document/evaluator';
import type { DesignBlockId, Point } from '../document/types';

export type BooleanOperation = 'Difference' | 'Intersection' | 'Union' | 'XOR' | 'Merge';
/** One line of a path. Handles are relative to their point. */
export interface Contour {
  points: Point[];
  closed: boolean;
}
type XY = readonly [number, number];
const same = (a: XY, b: XY): boolean => Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4;
const n = (v: number): string => String(Math.round(v * 1000) / 1000 + 0);

/** SVG path data as points with handles. Arcs and quadratic curves become cubic ones. */
export function contoursOf(d: string): Contour[] {
  const out: Contour[] = [];
  let raw: readonly any[];
  try {
    raw = pathFromPathData(d) as never;
  } catch {
    throw new EngineError('This path can’t be read');
  }
  let now: Contour | null = null;
  let at: XY = [NaN, NaN];
  const close = (): void => {
    if (!now) {
      return;
    }
    const l = now.points;
    const a = l[0]!;
    const z = l[l.length - 1]!;
    if (l.length > 2 && same([a.x, a.y], [z.x, z.y])) {
      if (z.ix || z.iy) {
        a.ix = z.ix;
        a.iy = z.iy;
      }
      l.pop();
      now.closed = true;
    }
    if (l.length > 1) {
      out.push(now);
    }
    now = null;
  };
  const add = (from: XY, c1: XY | null, c2: XY | null, to: XY): void => {
    // A new line begins where the last one didn't end, or after one that came back to its start.
    if (
      now &&
      (!same(from, at) || (now.points.length > 2 && same([now.points[0]!.x, now.points[0]!.y], at)))
    ) {
      close();
    }
    now ??= { points: [{ x: from[0], y: from[1] }], closed: false };
    const p = now.points[now.points.length - 1]!;
    if (c1 && !same(c1, from)) {
      p.ox = c1[0] - from[0];
      p.oy = c1[1] - from[1];
    }
    if (!c1 && same(from, to)) {
      at = to;
      return;
    }
    now.points.push({
      x: to[0],
      y: to[1],
      ...(c2 && !same(c2, to) ? { ix: c2[0] - to[0], iy: c2[1] - to[1] } : {}),
    });
    at = to;
  };
  const seg = (s: any): void => {
    if (s[0] === 'L') {
      add(s[1], null, null, s[2]);
    } else if (s[0] === 'C') {
      add(s[1], s[2], s[3], s[4]);
    } else if (s[0] === 'Q') {
      const [, a, q, b] = s as [string, XY, XY, XY];
      add(
        a,
        [a[0] + ((q[0] - a[0]) * 2) / 3, a[1] + ((q[1] - a[1]) * 2) / 3],
        [b[0] + ((q[0] - b[0]) * 2) / 3, b[1] + ((q[1] - b[1]) * 2) / 3],
        b,
      );
    } else {
      for (const c of arcSegmentToCubics(s)) {
        seg(c);
      }
    }
  };
  raw.forEach(seg);
  close();
  return out;
}
export function dataOf(list: readonly Contour[]): string {
  return list
    .filter((c) => c.points.length > 1)
    .map(({ points: l, closed }) => {
      let d = `M${n(l[0]!.x)} ${n(l[0]!.y)}`;
      for (let i = 1; i < l.length + (closed ? 1 : 0); i++) {
        const a = l[i - 1]!;
        const b = l[i % l.length]!;
        if (a.ox || a.oy || b.ix || b.iy) {
          d += `C${n(a.x + (a.ox ?? 0))} ${n(a.y + (a.oy ?? 0))} ${n(b.x + (b.ix ?? 0))} ${n(b.y + (b.iy ?? 0))} ${n(b.x)} ${n(b.y)}`;
        } else if (i < l.length) {
          d += `L${n(b.x)} ${n(b.y)}`;
        }
      }
      return closed ? `${d}Z` : d;
    })
    .join('');
}
export function moveContours(list: readonly Contour[], m: Matrix): Contour[] {
  const go = (x: number, y: number): XY => [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
  return list.map((c) => ({
    closed: c.closed,
    points: c.points.map((p) => {
      const [x, y] = go(p.x, p.y);
      const i = go(p.ix ?? 0, p.iy ?? 0);
      const o = go(p.ox ?? 0, p.oy ?? 0);
      return {
        x: x + m[4],
        y: y + m[5],
        ...(p.ix || p.iy ? { ix: i[0], iy: i[1] } : {}),
        ...(p.ox || p.oy ? { ox: o[0], oy: o[1] } : {}),
      };
    }),
  }));
}
/** A place on the piece after point `i`, from 0 to 1. */
export function onPiece(l: readonly Point[], i: number, t: number): { x: number; y: number } {
  const a = l[i]!;
  const b = l[(i + 1) % l.length]!;
  const s = 1 - t;
  const f = (p: number, q: number, r: number, u: number): number =>
    s * s * s * p + 3 * s * s * t * q + 3 * s * t * t * r + t * t * t * u;
  return {
    x: f(a.x, a.x + (a.ox ?? 0), b.x + (b.ix ?? 0), b.x),
    y: f(a.y, a.y + (a.oy ?? 0), b.y + (b.iy ?? 0), b.y),
  };
}
/** One more point, without changing the shape. */
export function addPoint(c: Contour, i: number, t: number): Contour {
  const l = c.points.map((p) => ({ ...p }));
  const j = (i + 1) % l.length;
  const a = l[i]!;
  const b = l[j]!;
  const mix = (u: Point, v: Point): Point => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  if (!(a.ox || a.oy || b.ix || b.iy)) {
    l.splice(i + 1, 0, mix(a, b));
    return { ...c, points: l };
  }
  const p1 = { x: a.x + (a.ox ?? 0), y: a.y + (a.oy ?? 0) };
  const p2 = { x: b.x + (b.ix ?? 0), y: b.y + (b.iy ?? 0) };
  const q0 = mix(a, p1);
  const q1 = mix(p1, p2);
  const q2 = mix(p2, b);
  const r0 = mix(q0, q1);
  const r1 = mix(q1, q2);
  const m = mix(r0, r1);
  l[i] = { ...a, ox: q0.x - a.x, oy: q0.y - a.y };
  l[j] = { ...b, ix: q2.x - b.x, iy: q2.y - b.y };
  l.splice(i + 1, 0, { ...m, ix: r0.x - m.x, iy: r0.y - m.y, ox: r1.x - m.x, oy: r1.y - m.y });
  return { ...c, points: l };
}
export function boundsOf(list: readonly Contour[]): { x: number; y: number; width: number; height: number } {
  let a = Infinity;
  let b = Infinity;
  let c = -Infinity;
  let d = -Infinity;
  const see = (x: number, y: number): void => {
    a = Math.min(a, x);
    b = Math.min(b, y);
    c = Math.max(c, x);
    d = Math.max(d, y);
  };
  for (const { points: l, closed } of list) {
    for (let i = 0; i < l.length; i++) {
      see(l[i]!.x, l[i]!.y);
      if (i === l.length - 1 && !closed) {
        break;
      }
      const p = l[i]!;
      const q = l[(i + 1) % l.length]!;
      if (p.ox || p.oy || q.ix || q.iy) {
        for (let s = 1; s < 32; s++) {
          const o = onPiece(l, i, s / 32);
          see(o.x, o.y);
        }
      }
    }
  }
  return a === Infinity ? { x: 0, y: 0, width: 0, height: 0 } : { x: a, y: b, width: c - a, height: d - b };
}
/** Any shape as path data, in the pixels of its block. */
export function dataOfShape(
  ev: Evaluator,
  shape: DesignBlockId | null,
  t: number,
  w: number,
  h: number,
): string {
  const type = shape === null ? 'shape/rect' : ev.block(shape).type;
  const v = (k: string): number => ev.num(shape!, k, t);
  if (type === 'shape/line') {
    return `M0 ${n(h / 2)}L${n(w)} ${n(h / 2)}`;
  }
  if (type === 'shape/ellipse') {
    return `M${n(w / 2)} 0A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} ${n(h)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} 0Z`;
  }
  if (type === 'shape/vector_path') {
    const s = shape!;
    return dataOf(
      moveContours(contoursOf(ev.raw<string>(s, 'shape/vector_path/path')), [
        w / ev.raw<number>(s, 'shape/vector_path/width'),
        0,
        0,
        h / ev.raw<number>(s, 'shape/vector_path/height'),
        0,
        0,
      ]),
    );
  }
  if (type === 'shape/compound') {
    return compound(ev, shape!, t, w, h);
  }
  if (type === 'shape/polygon' || type === 'shape/star') {
    const star = type === 'shape/star';
    const c = Math.round(star ? v('shape/star/points') * 2 : v('shape/polygon/sides'));
    const inner = star ? v('shape/star/innerDiameter') : 1;
    return `M${Array.from({ length: c }, (_, i) => {
      const a = (i / c) * Math.PI * 2 - Math.PI / 2;
      const r = star && i % 2 ? inner : 1;
      return `${n(w / 2 + (Math.cos(a) * r * w) / 2)} ${n(h / 2 + (Math.sin(a) * r * h) / 2)}`;
    }).join('L')}Z`;
  }
  const most = Math.min(w, h) / 2;
  const [tl, tr, br, bl] = ['TL', 'TR', 'BR', 'BL'].map((c) =>
    shape === null ? 0 : Math.min(most, v(`shape/rect/cornerRadius${c}`)),
  ) as [number, number, number, number];
  const arc = (r: number, x: number, y: number): string =>
    r ? `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}` : '';
  return `M${n(tl)} 0L${n(w - tr)} 0${arc(tr, w, tr)}L${n(w)} ${n(h - br)}${arc(br, w - br, h)}L${n(bl)} ${n(h)}${arc(bl, 0, h - bl)}L0 ${n(tl)}${arc(tl, tl, 0)}Z`;
}
/** Where a part of a compound shape is, in the pixels of the whole. */
export function partMatrix(ev: Evaluator, s: DesignBlockId, t: number): Matrix {
  const v = (k: string): number => ev.num(s, `shape/${k}`, t);
  const a = v('rotation');
  const sx = v('scale/x');
  const sy = v('scale/y');
  const tan = Math.tan(v('skew'));
  const ax = v('anchor/x');
  const ay = v('anchor/y');
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const m = [cos * sx, sin * sx, (cos * tan - sin) * sy, (sin * tan + cos) * sy] as const;
  const cx = v('width') / 2 + ax;
  const cy = v('height') / 2 + ay;
  return [
    ...m,
    v('position/x') + cx - (m[0] * cx + m[2] * cy),
    v('position/y') + cy - (m[1] * cx + m[3] * cy),
  ];
}
function compound(ev: Evaluator, s: DesignBlockId, t: number, w: number, h: number): string {
  const parts = ev
    .block(s)
    .children.map((c) => {
      const pw = ev.num(c, 'shape/width', t);
      const ph = ev.num(c, 'shape/height', t);
      return dataOf(moveContours(contoursOf(dataOfShape(ev, c, t, pw, ph)), partMatrix(ev, c, t)));
    })
    .filter(Boolean);
  if (!parts.length) {
    return '';
  }
  const mode = ev.raw<string>(s, 'shape/compound/mode');
  const d =
    parts.length === 1 && mode !== 'Merge'
      ? parts[0]!
      : combinePaths(
          parts,
          (
            {
              Merge: 'Merge',
              Add: 'Union',
              Subtract: 'Difference',
              Intersect: 'Intersection',
              Exclude: 'XOR',
            } as const
          )[mode as 'Merge'] ?? 'Merge',
        );
  const ruled =
    mode === 'Merge' && ev.raw<string>(s, 'shape/compound/fillRule') === 'EvenOdd' ? evenOdd(d) : d;
  return dataOf(
    moveContours(contoursOf(ruled), [
      w / Math.max(1e-3, ev.raw<number>(s, 'shape/compound/width')),
      0,
      0,
      h / Math.max(1e-3, ev.raw<number>(s, 'shape/compound/height')),
      0,
      0,
    ]),
  );
}
const ruled = new Map<string, string>();
/** The same area as a path where every overlap is a hole. */
export function evenOdd(d: string): string {
  const had = ruled.get(d);
  if (had !== undefined) {
    return had;
  }
  const closed = dataOf(contoursOf(d).map((c) => ({ ...c, closed: true })));
  const path = pathFromPathData(closed);
  const out = dataOf(
    new PathBoolean([{ path, fillRule: FillRule.EvenOdd }] as never)
      .get(PathBooleanOperation.Union)
      .flatMap((p) => contoursOf(pathToPathData(p as never)))
      .map((c) => ({ ...c, closed: true })),
  );
  if (ruled.size > 200) {
    ruled.clear();
  }
  ruled.set(d, out);
  return out;
}
/** Put shapes together. For `Difference` the first one is what the others are taken from. */
export function combinePaths(list: readonly string[], op: BooleanOperation): string {
  if (op === 'Merge') {
    return list.map((d) => dataOf(contoursOf(d))).join('');
  }
  const how = {
    Union: PathBooleanOperation.Union,
    Difference: PathBooleanOperation.Difference,
    Intersection: PathBooleanOperation.Intersection,
    XOR: PathBooleanOperation.Exclusion,
  }[op];
  if (how === undefined) {
    throw new EngineError(`There is no "${op}". Use Union, Difference, Intersection, XOR or Merge`);
  }
  const closed = list.map((d) => dataOf(contoursOf(d).map((c) => ({ ...c, closed: true }))));
  const r = new PathBoolean(
    closed.map((d) => ({ path: pathFromPathData(d), fillRule: FillRule.NonZero })) as never,
  ).get(how);
  return dataOf(
    r
      .flatMap((p) => contoursOf(pathToPathData(p as never)))
      .map((c) => ({ ...c, closed: true }))
      .filter((c) => {
        const b = boundsOf([c]);
        return b.width > 1e-3 && b.height > 1e-3;
      }),
  );
}
/** Walks along a path at an even pace. */
export interface Walk {
  length: number;
  closed: boolean;
  at(d: number): { x: number; y: number; angle: number };
}
const walks = new Map<string, Walk>();
export function walkOf(d: string): Walk | null {
  const had = walks.get(d);
  if (had) {
    return had;
  }
  let c: Contour | undefined;
  try {
    c = contoursOf(d)[0];
  } catch {
    return null;
  }
  if (!c) {
    return null;
  }
  const l = c.points;
  const xs: number[] = [l[0]!.x];
  const ys: number[] = [l[0]!.y];
  for (let i = 0; i < l.length - (c.closed ? 0 : 1); i++) {
    const a = l[i]!;
    const b = l[(i + 1) % l.length]!;
    const steps = a.ox || a.oy || b.ix || b.iy ? 64 : 1;
    for (let s = 1; s <= steps; s++) {
      const p = onPiece(l, i, s / steps);
      xs.push(p.x);
      ys.push(p.y);
    }
  }
  const sums = [0];
  for (let i = 1; i < xs.length; i++) {
    sums.push(sums[i - 1]! + Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!));
  }
  const length = sums[sums.length - 1]!;
  if (!(length > 0)) {
    return null;
  }
  const walk: Walk = {
    length,
    closed: c.closed,
    at(v) {
      const d = c!.closed ? ((v % length) + length) % length : v;
      const near = Math.min(length, Math.max(0, d));
      let lo = 0;
      let hi = sums.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (sums[m]! <= near) {
          lo = m;
        } else {
          hi = m;
        }
      }
      const span = sums[hi]! - sums[lo]! || 1;
      const f = (near - sums[lo]!) / span;
      const turn = (i: number): number => Math.atan2(ys[i + 1]! - ys[i]!, xs[i + 1]! - xs[i]!);
      const a = turn(lo);
      // The direction changes smoothly from one short piece to the next, not in steps.
      const j = f < 0.5 ? lo - 1 : lo + 1;
      let angle = a;
      if (j >= 0 && j < xs.length - 1) {
        const e = Math.atan2(Math.sin(turn(j) - a), Math.cos(turn(j) - a));
        if (Math.abs(e) < 0.5) {
          angle += e * Math.abs(f - 0.5);
        }
      }
      // Past an open end it goes straight on.
      return {
        x: xs[lo]! + (xs[hi]! - xs[lo]!) * f + Math.cos(angle) * (d - near),
        y: ys[lo]! + (ys[hi]! - ys[lo]!) * f + Math.sin(angle) * (d - near),
        angle,
      };
    },
  };
  if (walks.size > 300) {
    walks.clear();
  }
  walks.set(d, walk);
  return walk;
}
/** The other way round, so that text runs along its other side. */
export const reversePath = (d: string): string =>
  dataOf(
    contoursOf(d).map((c) => ({
      ...c,
      points: [...c.points].reverse().map((p) => ({
        x: p.x,
        y: p.y,
        ...(p.ox || p.oy ? { ix: p.ox, iy: p.oy } : {}),
        ...(p.ix || p.iy ? { ox: p.ix, oy: p.iy } : {}),
      })),
    })),
  );
/** Lines to set text on, for a text of some width and letters of some size. The box is what the curve and its letters fill. */
export const CURVES = ['Circle', 'Arch', 'Smile', 'Wave', 'Rise'] as const;
export type Curve = (typeof CURVES)[number];
export function curveFor(
  kind: Curve,
  width: number,
  size: number,
): { path: string; width: number; height: number } {
  const s = size * 1.1;
  const w = Math.max(width, size);
  if (kind === 'Circle') {
    const r = Math.max(size * 0.9, (w * 1.06) / (Math.PI * 2));
    const c = r + s;
    return {
      path: `M${n(c)} ${n(c + r)}A${n(r)} ${n(r)} 0 1 1 ${n(c + 0.01)} ${n(c + r)}Z`,
      width: c * 2,
      height: c * 2,
    };
  }
  if (kind === 'Arch' || kind === 'Smile') {
    const a = 1.9;
    const r = w / a;
    const half = Math.sin(a / 2) * r;
    const up = r - Math.cos(a / 2) * r;
    const W = half * 2 + s;
    const H = up + s * 1.35;
    const x = s / 2;
    return kind === 'Arch'
      ? {
          path: `M${n(x)} ${n(s + up)}A${n(r)} ${n(r)} 0 0 1 ${n(x + half * 2)} ${n(s + up)}`,
          width: W,
          height: H,
        }
      : { path: `M${n(x)} ${n(s)}A${n(r)} ${n(r)} 0 0 0 ${n(x + half * 2)} ${n(s)}`, width: W, height: H };
  }
  if (kind === 'Wave') {
    const h = Math.min(w * 0.12, size);
    const y = s + h * 1.28;
    return {
      path: `M0 ${n(y)}C${n(w * 0.17)} ${n(y - h * 1.7)} ${n(w * 0.33)} ${n(y - h * 1.7)} ${n(w * 0.5)} ${n(y)}C${n(w * 0.67)} ${n(y + h * 1.7)} ${n(w * 0.83)} ${n(y + h * 1.7)} ${n(w)} ${n(y)}`,
      width: w,
      height: h * 2.56 + s * 1.35,
    };
  }
  const h = w * 0.2;
  return {
    path: `M0 ${n(s + h)}C${n(w * 0.4)} ${n(s + h)} ${n(w * 0.6)} ${n(s)} ${n(w)} ${n(s)}`,
    width: w,
    height: h + s * 1.35,
  };
}
