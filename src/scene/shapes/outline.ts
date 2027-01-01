/** What path modifiers do to an outline: offset, rounded corners, pucker and bloat, twist and zigzag. */
import type { Evaluator } from '../document/evaluator';
import type { DesignBlockId, Point } from '../document/types';
import { combinePaths, type Contour, contoursOf, dataOf, onPiece } from './vector';

const curved = (a: Point, b: Point): boolean => !!(a.ox || a.oy || b.ix || b.iy);
const pieces = (c: Contour): [Point, Point][] =>
  c.points.slice(0, c.closed ? undefined : -1).map((p, i) => [p, c.points[(i + 1) % c.points.length]!]);
const clean = (l: readonly Contour[]): Contour[] => contoursOf(dataOf(l));
/** Straight steps along a contour, none longer than \`step\`. */
function steps(c: Contour, step: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  pieces(c).forEach(([a, b], i) => {
    const long =
      Math.hypot(b.x - a.x, b.y - a.y) +
      (curved(a, b) ? Math.hypot(a.ox ?? 0, a.oy ?? 0) + Math.hypot(b.ix ?? 0, b.iy ?? 0) : 0);
    const n = Math.max(curved(a, b) ? 12 : 1, Math.min(400, Math.ceil(long / step)));
    for (let k = 0; k < n; k++) {
      out.push(onPiece(c.points, i, k / n));
    }
  });
  if (!c.closed) {
    out.push({ ...c.points[c.points.length - 1]! });
  }
  return out;
}
/** Corners between straight sides become arcs. A side is never used up by more than half. */
export function roundCorners(list: readonly Contour[], radius: number): Contour[] {
  if (!(radius > 0)) {
    return [...list];
  }
  return clean(list).map((c) => {
    const l = c.points;
    const n = l.length;
    const out: Point[] = [];
    l.forEach((p, i) => {
      const a = l[(i + n - 1) % n]!;
      const b = l[(i + 1) % n]!;
      if ((!c.closed && (i === 0 || i === n - 1)) || curved(a, p) || curved(p, b)) {
        out.push({ ...p });
        return;
      }
      const u = [a.x - p.x, a.y - p.y] as const;
      const v = [b.x - p.x, b.y - p.y] as const;
      const lu = Math.hypot(...u);
      const lv = Math.hypot(...v);
      if (lu < 1e-6 || lv < 1e-6) {
        out.push({ ...p });
        return;
      }
      const angle = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / lu / lv)));
      if (angle > Math.PI - 1e-3 || angle < 1e-3) {
        out.push({ ...p });
        return;
      }
      const cut = Math.min(radius / Math.tan(angle / 2), lu / 2, lv / 2);
      const r = cut * Math.tan(angle / 2);
      const k = (4 / 3) * Math.tan((Math.PI - angle) / 4) * r;
      const du = [u[0] / lu, u[1] / lu] as const;
      const dv = [v[0] / lv, v[1] / lv] as const;
      out.push(
        { x: p.x + du[0] * cut, y: p.y + du[1] * cut, ox: -du[0] * k, oy: -du[1] * k },
        { x: p.x + dv[0] * cut, y: p.y + dv[1] * cut, ix: -dv[0] * k, iy: -dv[1] * k },
      );
    });
    return { closed: c.closed, points: out };
  });
}
/** Points go to the middle and handles away from it, or the other way round. */
export function puckerBloat(list: readonly Contour[], amount: number): Contour[] {
  if (!amount) {
    return [...list];
  }
  const k = amount;
  return clean(list).map((c) => {
    const n = c.points.length;
    const cx = c.points.reduce((s, p) => s + p.x, 0) / n;
    const cy = c.points.reduce((s, p) => s + p.y, 0) / n;
    const to = (x: number, y: number, f: number): [number, number] => [x + (cx - x) * f, y + (cy - y) * f];
    return {
      closed: c.closed,
      points: c.points.map((p) => {
        const [x, y] = to(p.x, p.y, k);
        const i = to(p.x + (p.ix ?? 0), p.y + (p.iy ?? 0), -k);
        const o = to(p.x + (p.ox ?? 0), p.y + (p.oy ?? 0), -k);
        return { x, y, ix: i[0] - x, iy: i[1] - y, ox: o[0] - x, oy: o[1] - y };
      }),
    };
  });
}
/** The middle turns by the whole angle, the edge not at all. */
export function twist(
  list: readonly Contour[],
  angle: number,
  cx: number,
  cy: number,
  reach: number,
): Contour[] {
  if (!angle) {
    return [...list];
  }
  return list.map((c) => ({
    closed: c.closed,
    points: steps(c, Math.max(1.5, reach / 80)).map((p) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const a = angle * Math.max(0, 1 - Math.hypot(dx, dy) / reach);
      return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
    }),
  }));
}
export function zigzag(list: readonly Contour[], size: number, ridges: number, smooth: boolean): Contour[] {
  const count = Math.max(0, Math.round(ridges));
  if (!size) {
    return [...list];
  }
  return clean(list).map((c) => {
    const out: Point[] = [];
    let side = 1;
    const put = (x: number, y: number, nx: number, ny: number, near: number): void => {
      const p: Point = { x: x + nx * size * side, y: y + ny * size * side };
      if (smooth) {
        p.ix = ny * near * -1;
        p.iy = nx * near;
        p.ox = ny * near;
        p.oy = nx * near * -1;
      }
      out.push(p);
      side = -side;
    };
    pieces(c).forEach(([a, b], i) => {
      const n = count + 1;
      const at = (t: number): { x: number; y: number } => onPiece(c.points, i, t);
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const p = at(t);
        const e = 1e-3;
        const q = at(Math.min(1, t + e));
        const o = k
          ? at(t - e)
          : i || c.closed
            ? onPiece(c.points, (i + c.points.length - 1) % c.points.length, 1 - e)
            : p;
        let nx = q.y - o.y;
        let ny = -(q.x - o.x);
        const l = Math.hypot(nx, ny) || 1;
        nx /= l;
        ny /= l;
        const next = at(Math.min(1, (k + 1) / n));
        put(p.x, p.y, nx, ny, -Math.hypot(next.x - p.x, next.y - p.y) * 0.33);
      }
      if (!c.closed && i === c.points.length - 2) {
        const p = at(1);
        const o = at(1 - 1e-3);
        const l = Math.hypot(p.x - o.x, p.y - o.y) || 1;
        put(p.x, p.y, (p.y - o.y) / l, -(p.x - o.x) / l, 0);
      }
      void a;
      void b;
    });
    return { closed: c.closed, points: out };
  });
}
/** Grown outward, or shrunk when below zero. */
export function offset(list: readonly Contour[], amount: number, join: string, limit: number): Contour[] {
  if (!amount) {
    return [...list];
  }
  const shape = list.filter((c) => c.closed);
  const lines = list.filter((c) => !c.closed);
  if (!shape.length) {
    return lines;
  }
  // Every side as a band as wide as the offset, and a piece in every corner. Together with the shape they are the grown one; cut out of it, the shrunk one.
  const w = Math.abs(amount);
  const parts: string[] = [];
  const n = (v: number): string => v.toFixed(3);
  for (const c of shape) {
    const p = steps(c, 6).filter((q, i, all) => {
      const o = all[(i + all.length - 1) % all.length]!;
      return Math.hypot(q.x - o.x, q.y - o.y) > 1e-4;
    });
    const dir = p.map((q, i) => {
      const r = p[(i + 1) % p.length]!;
      const l = Math.hypot(r.x - q.x, r.y - q.y);
      return [(r.x - q.x) / l, (r.y - q.y) / l] as const;
    });
    p.forEach((q, i) => {
      const r = p[(i + 1) % p.length]!;
      const d = dir[i]!;
      const nx = -d[1] * w;
      const ny = d[0] * w;
      parts.push(
        `M${n(q.x + nx)} ${n(q.y + ny)}L${n(r.x + nx)} ${n(r.y + ny)}L${n(r.x - nx)} ${n(r.y - ny)}L${n(q.x - nx)} ${n(q.y - ny)}Z`,
      );
      const e = dir[(i + 1) % p.length]!;
      const cross = d[0] * e[1] - d[1] * e[0];
      const dot = d[0] * e[0] + d[1] * e[1];
      if (Math.abs(cross) < 1e-3 && dot > 0) {
        return;
      }
      const s = cross > 0 ? -1 : 1;
      const a = [r.x - d[1] * w * s, r.y + d[0] * w * s] as const;
      const b = [r.x - e[1] * w * s, r.y + e[0] * w * s] as const;
      const half = Math.sqrt(Math.max(0, (1 + dot) / 2));
      const sharp = dot < 0.94;
      if (join === 'Round' && sharp) {
        const from = Math.atan2(a[1] - r.y, a[0] - r.x);
        let turn = Math.atan2(b[1] - r.y, b[0] - r.x) - from;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        parts.push(
          `M${n(r.x)} ${n(r.y)}${Array.from({ length: 13 }, (_, k) => `L${n(r.x + Math.cos(from + (turn * k) / 12) * w)} ${n(r.y + Math.sin(from + (turn * k) / 12) * w)}`).join('')}Z`,
        );
      } else if (half > 1e-3 && (1 / half <= limit || !sharp) && (join === 'Miter' || !sharp)) {
        const mx = (a[0] + b[0]) / 2 - r.x;
        const my = (a[1] + b[1]) / 2 - r.y;
        const l = Math.hypot(mx, my) || 1;
        const far = w / half;
        parts.push(
          `M${n(r.x)} ${n(r.y)}L${n(a[0])} ${n(a[1])}L${n(r.x + (mx / l) * far)} ${n(r.y + (my / l) * far)}L${n(b[0])} ${n(b[1])}Z`,
        );
      } else {
        parts.push(`M${n(r.x)} ${n(r.y)}L${n(a[0])} ${n(a[1])}L${n(b[0])} ${n(b[1])}Z`);
      }
    });
  }
  let rim = parts.shift()!;
  for (let i = 0; i < parts.length; i += 24) {
    rim = combinePaths([rim, ...parts.slice(i, i + 24)], 'Union');
  }
  return [...contoursOf(combinePaths([dataOf(shape), rim], amount > 0 ? 'Union' : 'Difference')), ...lines];
}
const KINDS = /^modifier\/(offset|round_corners|pucker_bloat|twist|zigzag)$/;
const known = new Map<string, string>();
/** The outline after all of a block's path modifiers, or null when there are none. */
export function mould(
  ev: Evaluator,
  modifiers: readonly DesignBlockId[],
  t: number,
  data: () => string,
  width: number,
  height: number,
  corner = 0,
): string | null {
  const l = modifiers.filter((m) => KINDS.test(ev.block(m)?.type ?? ''));
  const v = l.map((m) => {
    const type = ev.block(m).type;
    return [
      type,
      ...(type === 'modifier/offset'
        ? ['amount', 'miterLimit']
        : type === 'modifier/round_corners'
          ? ['radius']
          : type === 'modifier/pucker_bloat'
            ? ['amount']
            : type === 'modifier/twist'
              ? ['angle', 'centerX', 'centerY']
              : ['size', 'ridges']
      ).map((k) => ev.num(m, `${type}/${k}`, t)),
      type === 'modifier/offset'
        ? ev.raw<string>(m, 'modifier/offset/join')
        : type === 'modifier/zigzag'
          ? ev.raw<string>(m, 'modifier/zigzag/pointType')
          : '',
    ] as (string | number)[];
  });
  if (!corner && !v.some((x) => x[1])) {
    return null;
  }
  const d = data();
  const key = JSON.stringify([d, corner, v, width, height]);
  const had = known.get(key);
  if (had !== undefined) {
    return had;
  }
  let c = roundCorners(contoursOf(d), corner);
  for (const [type, a, b, z, w] of v) {
    if (type === 'modifier/offset') {
      c = offset(c, a as number, z as string, b as number);
    } else if (type === 'modifier/round_corners') {
      c = roundCorners(c, a as number);
    } else if (type === 'modifier/pucker_bloat') {
      c = puckerBloat(c, a as number);
    } else if (type === 'modifier/twist') {
      c = twist(
        c,
        a as number,
        width / 2 + (b as number),
        height / 2 + (z as number),
        Math.hypot(width, height) / 2,
      );
    } else {
      c = zigzag(c, a as number, b as number, z === 'Smooth');
    }
    void w;
  }
  const out = dataOf(c);
  if (known.size > 400) {
    known.clear();
  }
  known.set(key, out);
  return out;
}
