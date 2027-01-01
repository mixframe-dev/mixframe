/** Outlines: exact paths for fills, sampled polylines for trimmed and dashed strokes. */
import { GraphicsPath, Matrix } from 'pixi.js';
import type { Evaluator } from '../scene/document/evaluator';
import { mould } from '../scene/shapes/outline';
import { dataOfShape, evenOdd, walkOf } from '../scene/shapes/vector';
import type { DesignBlockId } from '../scene/document/types';

export interface Outline {
  type: string;
  key: string;
  width: number;
  height: number;
  radii: [number, number, number, number];
  count: number;
  inner: number;
  path: string;
  pathWidth: number;
  pathHeight: number;
  /** The result of other shapes or modifiers. */
  cast?: boolean;
}

export function outlineOf(
  ev: Evaluator,
  shape: DesignBlockId | null,
  local: number,
  width: number,
  height: number,
  modifiers: readonly DesignBlockId[] = [],
): Outline {
  const type = shape === null ? 'shape/rect' : ev.block(shape).type;
  const n = (k: string): number => (shape === null ? 0 : ev.num(shape, k, local));
  const limit = Math.min(width, height) / 2;
  const o: Outline = {
    type,
    key: '',
    width,
    height,
    radii:
      type === 'shape/rect'
        ? (['TL', 'TR', 'BR', 'BL'].map((c) =>
            Math.min(limit, n(`shape/rect/cornerRadius${c}`)),
          ) as Outline['radii'])
        : [0, 0, 0, 0],
    count:
      type === 'shape/polygon'
        ? n('shape/polygon/sides')
        : type === 'shape/star'
          ? n('shape/star/points')
          : 0,
    inner: type === 'shape/star' ? n('shape/star/innerDiameter') : 1,
    path: type === 'shape/vector_path' ? ev.raw<string>(shape!, 'shape/vector_path/path') : '',
    pathWidth: type === 'shape/vector_path' ? ev.raw<number>(shape!, 'shape/vector_path/width') : 1,
    pathHeight: type === 'shape/vector_path' ? ev.raw<number>(shape!, 'shape/vector_path/height') : 1,
  };
  if (shape !== null && ev.block(shape).modifiers.length) {
    modifiers = [...ev.block(shape).modifiers, ...modifiers];
  }
  // Corners, path modifiers and shapes made of others end up as one path in the block's own pixels.
  const corner =
    type === 'shape/polygon' || type === 'shape/star' || type === 'shape/vector_path'
      ? n(`${type}/cornerRadius`)
      : 0;
  const odd =
    type === 'shape/vector_path' &&
    ev.raw<string>(shape!, 'shape/vector_path/fillRule') === 'EvenOdd' &&
    (o.path.match(/M/gi)?.length ?? 0) > 1;
  const made =
    type === 'shape/compound'
      ? () => dataOfShape(ev, shape, local, width, height)
      : odd
        ? () => evenOdd(dataOfShape(ev, shape, local, width, height))
        : null;
  const cast =
    modifiers.length || corner
      ? mould(
          ev,
          modifiers,
          local,
          made ?? (() => dataOfShape(ev, shape, local, width, height)),
          width,
          height,
          corner,
        )
      : null;
  const d = cast ?? made?.();
  if (d !== undefined) {
    o.type = 'shape/vector_path';
    o.path = d;
    o.pathWidth = width || 1;
    o.pathHeight = height || 1;
    o.cast = true;
  }
  o.key = [o.type, width, height, o.radii, o.count, o.inner, o.path, o.pathWidth, o.pathHeight].join('|');
  return o;
}
export const isPlainRect = (o: Outline): boolean => o.type === 'shape/rect' && o.radii.every((r) => r === 0);
export const isOpen = (o: Outline): boolean => o.type === 'shape/line';

function vertices(o: Outline): [number, number][] {
  const star = o.type === 'shape/star';
  const steps = star ? o.count * 2 : o.count;
  return Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
    const r = star && i % 2 ? o.inner : 1;
    return [o.width / 2 + (Math.cos(a) * r * o.width) / 2, o.height / 2 + (Math.sin(a) * r * o.height) / 2];
  });
}
export function buildPath(o: Outline): GraphicsPath {
  const p = new GraphicsPath();
  if (o.type === 'shape/vector_path' && !o.path) {
    return p;
  }
  const { width: w, height: h } = o;
  switch (o.type) {
    case 'shape/ellipse':
      return p.ellipse(w / 2, h / 2, w / 2, h / 2);
    case 'shape/line':
      return p.moveTo(0, h / 2).lineTo(w, h / 2);
    case 'shape/polygon':
    case 'shape/star':
      return p.poly(vertices(o).flat(), true);
    case 'shape/vector_path':
      return new GraphicsPath(o.path, true).transform(
        new Matrix(w / o.pathWidth, 0, 0, h / o.pathHeight, 0, 0),
      );
    default: {
      const [tl, tr, br, bl] = o.radii;
      if (isPlainRect(o)) {
        return p.rect(0, 0, w, h);
      }
      p.moveTo(tl, 0).lineTo(w - tr, 0);
      if (tr) {
        p.arc(w - tr, tr, tr, -Math.PI / 2, 0);
      }
      p.lineTo(w, h - br);
      if (br) {
        p.arc(w - br, h - br, br, 0, Math.PI / 2);
      }
      p.lineTo(bl, h);
      if (bl) {
        p.arc(bl, h - bl, bl, Math.PI / 2, Math.PI);
      }
      p.lineTo(0, tl);
      if (tl) {
        p.arc(tl, tl, tl, Math.PI, Math.PI * 1.5);
      }
      return p.closePath();
    }
  }
}
type Points = [number, number][];
function sample(o: Outline): Points[] {
  const { width: w, height: h } = o;
  const arc = (cx: number, cy: number, r: number, from: number): Points =>
    r
      ? Array.from({ length: 13 }, (_, i) => [
          cx + Math.cos(from + ((i / 12) * Math.PI) / 2) * r,
          cy + Math.sin(from + ((i / 12) * Math.PI) / 2) * r,
        ])
      : [[cx, cy]];
  switch (o.type) {
    case 'shape/line':
      return [
        [
          [0, h / 2],
          [w, h / 2],
        ],
      ];
    case 'shape/ellipse':
      return [
        Array.from({ length: 181 }, (_, i) => {
          const a = (i / 180) * Math.PI * 2 - Math.PI / 2;
          return [w / 2 + (Math.cos(a) * w) / 2, h / 2 + (Math.sin(a) * h) / 2];
        }),
      ];
    case 'shape/polygon':
    case 'shape/star': {
      const v = vertices(o);
      return [[...v, v[0]!]];
    }
    case 'shape/vector_path': {
      return o.path
        .split(/(?=[Mm])/)
        .filter((s) => s.trim())
        .map((d) => {
          const walk = walkOf(d);
          const length = walk?.length ?? 0;
          const steps = Math.max(2, Math.min(600, Math.ceil(length / 2)));
          return Array.from({ length: steps + 1 }, (_, i): [number, number] => {
            const q = walk?.at((i / steps) * length) ?? { x: 0, y: 0 };
            return [(q.x * w) / o.pathWidth, (q.y * h) / o.pathHeight];
          });
        });
    }
    default: {
      const [tl, tr, br, bl] = o.radii;
      const p = [
        ...arc(w - tr, tr, tr, -Math.PI / 2),
        ...arc(w - br, h - br, br, 0),
        ...arc(bl, h - bl, bl, Math.PI / 2),
        ...arc(tl, tl, tl, Math.PI),
      ];
      const start: [number, number] = [tl, 0];
      return [[start, ...p, start]];
    }
  }
}
/** The part of a polyline between two distances along it. */
function slice(points: Points, lengths: number[], from: number, to: number): Points {
  const at = (d: number): [number, number] => {
    let i = 1;
    while (i < lengths.length - 1 && lengths[i]! < d) {
      i++;
    }
    const a = lengths[i - 1]!;
    const span = lengths[i]! - a || 1;
    const t = Math.min(1, Math.max(0, (d - a) / span));
    return [
      points[i - 1]![0] + (points[i]![0] - points[i - 1]![0]) * t,
      points[i - 1]![1] + (points[i]![1] - points[i - 1]![1]) * t,
    ];
  };
  return [at(from), ...points.filter((_, i) => lengths[i]! > from + 1e-6 && lengths[i]! < to - 1e-6), at(to)];
}
/** Part of a circle's line as an exact filled band, or a slice when the line reaches the middle. Drawn as a wide line, its ends would lean and its sides overlap. Null for other shapes. */
export function band(o: Outline, piece: Points, width: number): Points | null {
  if (o.type !== 'shape/ellipse' || Math.abs(o.width - o.height) > 0.01 || piece.length < 2) {
    return null;
  }
  const r = o.width / 2;
  const out = r + width / 2;
  const into = r - width / 2;
  const angles = piece.map(([x, y]) => Math.atan2(y - r, x - r));
  const at = (a: number, d: number): [number, number] => [r + Math.cos(a) * d, r + Math.sin(a) * d];
  return [
    ...angles.map((a) => at(a, out)),
    ...(into > 0.01 ? angles.reverse().map((a) => at(a, into)) : [[r, r] as [number, number]]),
  ];
}
/** Stroke pieces after trimming and dashing, as open polylines. `dash` holds on/off lengths. */
export function strokePieces(
  o: Outline,
  trim: { start: number; end: number; offset: number } | null,
  dash: readonly number[] | null,
  shift = 0,
  one = false,
  /** Dashes a little longer or shorter, so the last one of a closed line meets the first. */ fit = false,
): Points[] {
  const out: Points[] = [];
  const lines = sample(o).filter((p) => p.length > 1);
  const long = (points: Points): number[] => {
    const l = [0];
    for (let i = 1; i < points.length; i++) {
      l.push(l[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
    }
    return l;
  };
  const sums = lines.map(long);
  const whole = sums.reduce((s, l) => s + l[l.length - 1]!, 0);
  let before = 0;
  for (const [k, points] of lines.entries()) {
    const lengths = sums[k]!;
    const total = lengths[lengths.length - 1]!;
    const first = before;
    before += total;
    let ranges: [number, number][] = [[0, total]];
    if (trim && one && lines.length > 1) {
      // One after another, as if they were a single line.
      const a = Math.min(trim.start, trim.end);
      const b = Math.max(trim.start, trim.end);
      if (b - a < 1e-5) {
        continue;
      }
      const s = ((((a + trim.offset) % 1) + 1) % 1) * whole;
      const e = s + Math.min(1, b - a) * whole;
      ranges = [
        [s, e],
        [s - whole, e - whole],
      ]
        .map(([x, y]) => [Math.max(0, x! - first), Math.min(total, y! - first)] as [number, number])
        .filter(([x, y]) => y > x + 1e-6);
    } else if (trim) {
      const a = Math.min(trim.start, trim.end);
      const b = Math.max(trim.start, trim.end);
      if (b - a < 1e-5) {
        continue;
      }
      if (b - a < 1 - 1e-6) {
        const s = (((a + trim.offset) % 1) + 1) % 1;
        const e = s + (b - a);
        ranges =
          e > 1
            ? [
                [s * total, total],
                [0, (e - 1) * total],
              ]
            : [[s * total, e * total]];
      }
    }
    for (const [from, to] of ranges) {
      if (!dash) {
        out.push(slice(points, lengths, from, to));
        continue;
      }
      const plain = dash.reduce((s, x) => s + x, 0);
      const closed =
        fit &&
        !trim &&
        Math.hypot(
          points[0]![0] - points[points.length - 1]![0],
          points[0]![1] - points[points.length - 1]![1],
        ) < 0.01;
      const much = closed && plain > 0 ? to / Math.max(1, Math.round(to / plain)) / plain : 1;
      const round = plain * much;
      if (!(round > 0)) {
        out.push(slice(points, lengths, from, to));
        continue;
      }
      let d = from - (((shift % round) + round) % round);
      let i = 0;
      while (d < to) {
        const size = dash[i % dash.length]! * much;
        if (i % 2 === 0) {
          const a = Math.max(from, d);
          const b = Math.min(to, d + Math.max(size, 0.01));
          if (b > a) {
            out.push(slice(points, lengths, a, b));
          }
        }
        d += size;
        i++;
        if (i > 20000) {
          break;
        }
      }
    }
  }
  return out;
}
