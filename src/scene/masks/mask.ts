/** Masks as data: closed curves in the clip's own box, from 0 to 1, with handles relative to their point. */
import type { Evaluator, Matrix } from '../document/evaluator';
import type { DesignBlockId, Point } from '../document/types';

const K = 0.5522847498;
export const rectangle = (x = 0.25, y = 0.25, w = 0.5, h = 0.5): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
export const ellipse = (cx = 0.5, cy = 0.5, rx = 0.25, ry = 0.25): Point[] => [
  { x: cx, y: cy - ry, ix: -rx * K, iy: 0, ox: rx * K, oy: 0 },
  { x: cx + rx, y: cy, ix: 0, iy: -ry * K, ox: 0, oy: ry * K },
  { x: cx, y: cy + ry, ix: rx * K, iy: 0, ox: -rx * K, oy: 0 },
  { x: cx - rx, y: cy, ix: 0, iy: ry * K, ox: 0, oy: -ry * K },
];
/** The middle a mask turns and grows around. */
export function center(points: readonly Point[]): { x: number; y: number } {
  if (!points.length) {
    return { x: 0.5, y: 0.5 };
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
export const masksOf = (ev: Evaluator, id: DesignBlockId): DesignBlockId[] =>
  (ev.block(id)?.modifiers ?? []).filter((m) => ev.block(m)?.type === 'modifier/mask');
export const pointsOf = (ev: Evaluator, mask: DesignBlockId, t: number): Point[] => {
  const drawn = (ev.at(mask, 'modifier/mask/path', t) as unknown as Point[]) ?? [];
  const { shape } = ev.block(mask);
  return drawn.length || shape === null ? drawn : pointsOfShape(ev, shape, t);
};
/** Whether a mask still has the shape it was given, rather than a path of its own. */
export const shapeOf = (ev: Evaluator, mask: DesignBlockId, t: number): DesignBlockId | null => {
  const drawn = ev.at(mask, 'modifier/mask/path', t) as unknown as Point[] | undefined;
  return drawn?.length ? null : ev.block(mask).shape;
};
function pointsOfShape(ev: Evaluator, shape: DesignBlockId, t: number): Point[] {
  const { type } = ev.block(shape);
  const star = type === 'shape/star';
  const n =
    type === 'shape/polygon'
      ? ev.num(shape, 'shape/polygon/sides', t)
      : star
        ? ev.num(shape, 'shape/star/points', t) * 2
        : 0;
  if (type === 'shape/line') {
    return [];
  }
  if (type === 'shape/ellipse') {
    return ellipse(0.5, 0.5, 0.5, 0.5);
  }
  if (!n) {
    return rectangle(0, 0, 1, 1);
  }
  const inner = star ? ev.num(shape, 'shape/star/innerDiameter', t) : 1;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 && star ? inner / 2 : 0.5;
    return { x: 0.5 + Math.cos(a) * r, y: 0.5 + Math.sin(a) * r };
  });
}
/** From the path's own pixels to the clip's pixels: the mask's move, turn and size around its middle. */
export function maskMatrix(
  ev: Evaluator,
  mask: DesignBlockId,
  t: number,
  width: number,
  height: number,
  points = pointsOf(ev, mask, t),
): Matrix {
  const n = (k: string): number => ev.num(mask, `modifier/mask/${k}`, t);
  const c = center(points);
  const cx = c.x * width;
  const cy = c.y * height;
  const a = n('rotation');
  const sx = n('scaleX');
  const sy = n('scaleY');
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const m: Matrix = [cos * sx, sin * sx, -sin * sy, cos * sy, 0, 0];
  return [
    m[0],
    m[1],
    m[2],
    m[3],
    cx + n('x') * width - (m[0] * cx + m[2] * cy),
    cy + n('y') * height - (m[1] * cx + m[3] * cy),
  ];
}
/** SVG path data in pixels. */
export function pathData(points: readonly Point[], width: number, height: number, open = false): string {
  if (!points.length) {
    return '';
  }
  const f = (v: number): string => String(Math.round(v * 100) / 100);
  const at = (p: Point, dx = 0, dy = 0): string => `${f((p.x + dx) * width)} ${f((p.y + dy) * height)}`;
  let d = `M${at(points[0]!)}`;
  for (let i = 1; i < points.length + (open ? 0 : 1); i++) {
    const a = points[i - 1]!;
    const b = points[i % points.length]!;
    d += a.ox || a.oy || b.ix || b.iy ? `C${at(a, a.ox, a.oy)} ${at(b, b.ix, b.iy)} ${at(b)}` : `L${at(b)}`;
  }
  return open ? d : `${d}Z`;
}
/** How a picture sits in its clip: scale, corner and turn, the way it is drawn. */
export function fitOf(
  ev: Evaluator,
  id: DesignBlockId,
  t: number,
  width: number,
  height: number,
  sw: number,
  sh: number,
): { x: number; y: number; w: number; h: number; rotation: number } {
  const n = (k: string): number => ev.num(id, `crop/${k}`, t);
  const mode = ev.raw<string>(id, 'contentFill/mode');
  const crop = mode === 'Crop';
  const fit =
    (mode === 'Contain' ? Math.min : Math.max)(width / sw, height / sh) * (crop ? n('scaleRatio') : 1);
  const w = sw * fit * (crop ? n('scaleX') : 1);
  const h = sh * fit * (crop ? n('scaleY') : 1);
  const side = (k: string): number =>
    crop
      ? 0.5
      : (({ Left: 0, Top: 0, Right: 1, Bottom: 1 } as Record<string, number>)[
          ev.raw<string>(id, `contentFill/${k}Alignment`)
        ] ?? 0.5);
  return {
    w,
    h,
    x: (width - w) * side('horizontal') + (crop ? n('translationX') * width : 0),
    y: (height - h) * side('vertical') + (crop ? n('translationY') * height : 0),
    rotation: crop ? n('rotation') : 0,
  };
}
