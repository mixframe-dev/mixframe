/** Follows a patch of picture from frame to frame: corners found and matched by Lucas-Kanade, then one shared move, turn and size. */
export interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}
/** x' = a x - b y + tx, y' = b x + a y + ty */
export interface Similarity {
  a: number;
  b: number;
  tx: number;
  ty: number;
}
export const STILL: Similarity = { a: 1, b: 0, tx: 0, ty: 0 };
export const chain = (n: Similarity, m: Similarity): Similarity => ({
  a: n.a * m.a - n.b * m.b,
  b: n.b * m.a + n.a * m.b,
  tx: n.a * m.tx - n.b * m.ty + n.tx,
  ty: n.b * m.tx + n.a * m.ty + n.ty,
});
export const move = (s: Similarity, x: number, y: number): [number, number] => [
  s.a * x - s.b * y + s.tx,
  s.b * x + s.a * y + s.ty,
];

export function toGray(rgba: Uint8ClampedArray, width: number, height: number): Gray {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) {
    data[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  }
  return { width, height, data };
}
function half(g: Gray): Gray {
  const width = g.width >> 1;
  const height = g.height >> 1;
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * 2 * g.width + x * 2;
      data[y * width + x] =
        (g.data[i]! + g.data[i + 1]! + g.data[i + g.width]! + g.data[i + g.width + 1]!) / 4;
    }
  }
  return { width, height, data };
}
export function pyramid(g: Gray, levels = 4): Gray[] {
  const out = [g];
  while (out.length < levels && Math.min(out[out.length - 1]!.width, out[out.length - 1]!.height) > 40) {
    out.push(half(out[out.length - 1]!));
  }
  return out;
}
const at = (g: Gray, x: number, y: number): number => {
  x = Math.min(g.width - 1.001, Math.max(0, x));
  y = Math.min(g.height - 1.001, Math.max(0, y));
  const i = x | 0;
  const j = y | 0;
  const u = x - i;
  const v = y - j;
  const k = j * g.width + i;
  return (
    (g.data[k]! * (1 - u) + g.data[k + 1]! * u) * (1 - v) +
    (g.data[k + g.width]! * (1 - u) + g.data[k + g.width + 1]! * u) * v
  );
};
/** Points worth following inside a region: strong corners, spread out. */
export function corners(g: Gray, inside: (x: number, y: number) => boolean, limit = 80): [number, number][] {
  const { width: w, height: h, data: d } = g;
  const found: [number, number, number][] = [];
  const r = 3;
  for (let y = r + 2; y < h - r - 2; y += 2) {
    for (let x = r + 2; x < w - r - 2; x += 2) {
      if (!inside(x, y)) {
        continue;
      }
      let xx = 0;
      let yy = 0;
      let xy = 0;
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const k = (y + j) * w + x + i;
          const gx = d[k + 1]! - d[k - 1]!;
          const gy = d[k + w]! - d[k - w]!;
          xx += gx * gx;
          yy += gy * gy;
          xy += gx * gy;
        }
      }
      const score = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
      if (score > 400) {
        found.push([x, y, score]);
      }
    }
  }
  found.sort((p, q) => q[2] - p[2]);
  const out: [number, number][] = [];
  const gap = Math.max(5, Math.min(w, h) / 40);
  for (const [x, y] of found) {
    if (out.every((p) => Math.hypot(p[0] - x, p[1] - y) >= gap)) {
      out.push([x, y]);
    }
    if (out.length >= limit) {
      break;
    }
  }
  return out;
}
/** Where a point of `a` went in `b`, or null when it can't be said. */
export function follow(a: Gray[], b: Gray[], x: number, y: number, radius = 7): [number, number] | null {
  let dx = 0;
  let dy = 0;
  for (let level = Math.min(a.length, b.length) - 1; level >= 0; level--) {
    const A = a[level]!;
    const B = b[level]!;
    const k = 2 ** level;
    const px = x / k;
    const py = y / k;
    const n = 2 * radius + 1;
    const gx = new Float32Array(n * n);
    const gy = new Float32Array(n * n);
    const from = new Float32Array(n * n);
    let xx = 1e-3;
    let yy = 1e-3;
    let xy = 0;
    for (let j = 0, i = 0; j < n; j++) {
      for (let u = 0; u < n; u++, i++) {
        const X = px + u - radius;
        const Y = py + j - radius;
        from[i] = at(A, X, Y);
        const ix = (at(A, X + 1, Y) - at(A, X - 1, Y)) / 2;
        const iy = (at(A, X, Y + 1) - at(A, X, Y - 1)) / 2;
        gx[i] = ix;
        gy[i] = iy;
        xx += ix * ix;
        yy += iy * iy;
        xy += ix * iy;
      }
    }
    const det = xx * yy - xy * xy;
    if (det < 1e-2 * n * n) {
      if (level) {
        dx *= 2;
        dy *= 2;
        continue;
      }
      return null;
    }
    for (let pass = 0; pass < 12; pass++) {
      let ex = 0;
      let ey = 0;
      for (let j = 0, i = 0; j < n; j++) {
        for (let u = 0; u < n; u++, i++) {
          const e = from[i]! - at(B, px + u - radius + dx, py + j - radius + dy);
          ex += e * gx[i]!;
          ey += e * gy[i]!;
        }
      }
      const ux = (yy * ex - xy * ey) / det;
      const uy = (xx * ey - xy * ex) / det;
      dx += ux;
      dy += uy;
      if (Math.abs(ux) + Math.abs(uy) < 0.01) {
        break;
      }
    }
    if (level) {
      dx *= 2;
      dy *= 2;
    } else {
      let e = 0;
      for (let j = 0, i = 0; j < n; j++) {
        for (let u = 0; u < n; u++, i++) {
          e += Math.abs(from[i]! - at(B, px + u - radius + dx, py + j - radius + dy));
        }
      }
      if (e / (n * n) > 22) {
        return null;
      }
    }
  }
  const nx = x + dx;
  const ny = y + dy;
  return nx < 0 || ny < 0 || nx > a[0]!.width - 1 || ny > a[0]!.height - 1 ? null : [nx, ny];
}
type Pair = [number, number, number, number];
/** Least squares over pairs of points. */
function solve(p: readonly Pair[], shiftOnly: boolean): Similarity {
  const n = p.length;
  const m = [0, 0, 0, 0];
  for (const q of p) {
    for (let i = 0; i < 4; i++) {
      m[i]! += q[i]! / n;
    }
  }
  let s = 0;
  let a = 0;
  let b = 0;
  for (const [x, y, u, v] of p) {
    const X = x - m[0]!;
    const Y = y - m[1]!;
    const U = u - m[2]!;
    const V = v - m[3]!;
    s += X * X + Y * Y;
    a += X * U + Y * V;
    b += X * V - Y * U;
  }
  if (shiftOnly || s < 1e-6) {
    a = 1;
    b = 0;
  } else {
    a /= s;
    b /= s;
  }
  return { a, b, tx: m[2]! - a * m[0]! + b * m[1]!, ty: m[3]! - b * m[0]! - a * m[1]! };
}
/** The move most points agree on. Strays (a passer-by, a reflection) are left out. */
export function agree(pairs: readonly Pair[]): { move: Similarity; share: number } | null {
  if (pairs.length < 2) {
    return pairs.length ? { move: solve(pairs, true), share: 0.3 } : null;
  }
  const off = (s: Similarity, [x, y, u, v]: Pair): number => {
    const [X, Y] = move(s, x, y);
    return Math.hypot(X - u, Y - v);
  };
  let best: Pair[] = [];
  let seed = 7;
  const next = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed % pairs.length;
  };
  for (let i = 0; i < 120; i++) {
    const p = pairs[next()]!;
    const q = pairs[next()]!;
    if (p === q || Math.hypot(p[0] - q[0], p[1] - q[1]) < 4) {
      continue;
    }
    const s = solve([p, q], false);
    const k = Math.hypot(s.a, s.b);
    if (k < 0.7 || k > 1.4) {
      continue;
    }
    const keep = pairs.filter((r) => off(s, r) < 1.2);
    if (keep.length > best.length) {
      best = keep;
    }
  }
  if (best.length < 2) {
    return { move: solve(pairs, true), share: 0 };
  }
  let s = solve(best, best.length < 3);
  const near = pairs.filter((r) => off(s, r) < 1);
  if (near.length >= 3) {
    s = solve(near, false);
  }
  return { move: s, share: best.length / pairs.length };
}
/** Follow a region over frames. Yields the move since the first frame, with how sure it is. */
export class Tracker {
  private before: Gray[] | null = null;
  private total = STILL;
  private live: [number, number][] = [];
  private lost = 0;
  constructor(private readonly inside: (x: number, y: number) => boolean) {}
  push(g: Gray): { total: Similarity; sure: number } {
    const now = pyramid(g);
    const was = this.before;
    if (!was) {
      this.before = now;
      this.live = corners(g, this.inside);
      return { total: this.total, sure: this.live.length ? 1 : 0 };
    }
    const pairs = this.live.flatMap(([x, y]): Pair[] => {
      const p = follow(was, now, x, y);
      if (!p) {
        return [];
      }
      const back = follow(now, was, p[0], p[1]);
      return back && Math.hypot(back[0] - x, back[1] - y) < 0.7 ? [[x, y, p[0], p[1]]] : [];
    });
    const found = agree(pairs);
    if (!found || found.share < 0.25) {
      this.lost++;
      return { total: this.total, sure: 0 };
    }
    // A bad frame is skipped: the next one is compared with the last good one.
    this.lost = 0;
    this.before = now;
    this.total = chain(found.move, this.total);
    this.live = pairs
      .filter(([x, y, u, v]) => {
        const [X, Y] = move(found.move, x, y);
        return Math.hypot(X - u, Y - v) < 1.5;
      })
      .map(([, , u, v]) => [u, v]);
    if (this.live.length < 25) {
      this.refresh(g);
    }
    return { total: this.total, sure: found.share };
  }

  get isLost(): boolean {
    return this.lost > 5;
  }

  /** Look for fresh corners where the region is now. */
  private refresh(g: Gray): void {
    const s = this.total;
    const d = s.a * s.a + s.b * s.b;
    const more = corners(g, (x, y) => {
      const X = x - s.tx;
      const Y = y - s.ty;
      return this.inside((s.a * X + s.b * Y) / d, (-s.b * X + s.a * Y) / d);
    });
    for (const p of more) {
      if (this.live.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > 5)) {
        this.live.push(p);
      }
    }
  }
}
