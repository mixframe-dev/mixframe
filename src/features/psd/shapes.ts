/** Shape and fill layers: a color or a gradient, cut out by a path. */
import type { BezierPath, Layer, VectorContent } from 'ag-psd';
import { pen, sheet } from '../painting/area';
import { colorOf } from './maps';

const point = (n: number): number => Math.round(n * 100) / 100;
export function pathOf({ knots, open }: BezierPath): string {
  if (!knots.length) {
    return '';
  }
  const at = (i: number): number[] => knots[i % knots.length]!.points.map(point);
  let d = `M${at(0)[2]} ${at(0)[3]}`;
  for (let i = 0; i < (open ? knots.length - 1 : knots.length); i++) {
    const [p, q] = [at(i), at(i + 1)];
    d += `C${p[4]} ${p[5]} ${q[0]} ${q[1]} ${q[2]} ${q[3]}`;
  }
  return open ? d : `${d}Z`;
}

/** What a vector mask shows, over the whole page. */
export function vectorArea(l: Layer, width: number, height: number): OffscreenCanvas | null {
  const m = l.vectorMask;
  if (!m || m.disable) {
    return null;
  }
  const out = sheet(width, height);
  const g = pen(out);
  const paths = m.paths.filter((p) => p.knots.length);
  if (!paths.length || ['subtract', 'intersect'].includes(paths[0]!.operation ?? '')) {
    g.fillRect(0, 0, width, height);
  }
  /** Paths without an operation of their own belong to the one before. */
  const sets: { how: string; d: string }[] = [];
  for (const p of paths) {
    const last = sets.at(-1);
    if (p.operation || !last) {
      sets.push({ how: p.operation ?? 'combine', d: pathOf(p) });
    } else {
      last.d += pathOf(p);
    }
  }
  const HOW: Record<string, GlobalCompositeOperation> = {
    combine: 'source-over',
    subtract: 'destination-out',
    intersect: 'destination-in',
    exclude: 'xor',
  };
  for (const { how, d } of sets) {
    g.globalCompositeOperation = HOW[how] ?? 'source-over';
    g.fill(new Path2D(d), 'evenodd');
  }
  if (m.invert) {
    g.globalCompositeOperation = 'xor';
    g.fillRect(0, 0, width, height);
  }
  const density = l.mask?.vectorMaskDensity ?? 1;
  if (density < 1) {
    g.globalCompositeOperation = 'destination-over';
    g.globalAlpha = 1 - density;
    g.fillRect(0, 0, width, height);
  }
  return out;
}

/** The one path of a simple shape with its box, when it can stay a shape. */
export function simple(l: Layer): { d: string; box: [number, number, number, number] } | null {
  const paths = l.vectorMask?.paths.filter((p) => p.knots.length) ?? [];
  const [p] = paths;
  if (paths.length !== 1 || !p || p.open || l.vectorMask!.invert || l.vectorMask!.disable) {
    return null;
  }
  if (p.operation === 'subtract') {
    return null;
  }
  const xs = p.knots.flatMap((k) => [k.points[0]!, k.points[2]!, k.points[4]!]);
  const ys = p.knots.flatMap((k) => [k.points[1]!, k.points[3]!, k.points[5]!]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
  if (!(w > 0 && h > 0)) {
    return null;
  }
  const moved: BezierPath = {
    ...p,
    knots: p.knots.map((k) => ({ ...k, points: k.points.map((v, i) => v - (i % 2 ? y : x)) })),
  };
  return { d: pathOf(moved), box: [x, y, w, h] };
}

/** Pours a fill over the page. False when it is of a kind that is not known here. */
export function pour(
  g: OffscreenCanvasRenderingContext2D,
  fill: VectorContent,
  box: [number, number, number, number],
): boolean {
  const { width, height } = g.canvas;
  if (fill.type === 'color') {
    const c = colorOf(fill.color);
    g.fillStyle = `rgb(${[c.r, c.g, c.b].map((v) => Math.round(v * 255)).join()})`;
    g.fillRect(0, 0, width, height);
    return true;
  }
  if (fill.type !== 'solid') {
    return false;
  }
  const [x, y, w, h] = fill.align === false ? [0, 0, width, height] : box;
  const share = (v: number | undefined): number => (v === undefined ? 1 : Math.abs(v) > 5 ? v / 100 : v);
  const angle = ((fill.angle ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), -Math.sin(angle)];
  const reach = ((Math.abs(w * cos) + Math.abs(h * sin)) * share(fill.scale)) / 2;
  const cx = x + w / 2 + ((fill.offset?.x ?? 0) / 100) * w;
  const cy = y + h / 2 + ((fill.offset?.y ?? 0) / 100) * h;
  const style = fill.style ?? 'linear';
  const made =
    style === 'linear' || style === 'reflected'
      ? g.createLinearGradient(cx - cos * reach, cy - sin * reach, cx + cos * reach, cy + sin * reach)
      : style === 'angle'
        ? g.createConicGradient(Math.atan2(sin, cos), cx, cy)
        : g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(0.01, reach));
  const unit = Math.max(1, ...fill.colorStops.map((s) => s.location)) > 1 ? 4096 : 1;
  const stops = fill.colorStops
    .map((s) => ({ at: s.location / unit, c: colorOf(s.color) }))
    .sort((p, q) => p.at - q.at);
  const seen = fill.opacityStops
    .map((s) => ({ at: s.location / unit, a: s.opacity }))
    .sort((p, q) => p.at - q.at);
  const mix = <T extends { at: number }>(list: T[], at: number, of: (s: T) => number[]): number[] => {
    const i = list.findIndex((s) => s.at >= at);
    if (i <= 0) {
      return of(i ? list.at(-1)! : list[0]!);
    }
    const [p, q] = [list[i - 1]!, list[i]!];
    const k = (at - p.at) / Math.max(1e-6, q.at - p.at);
    const [a, b] = [of(p), of(q)];
    return a.map((v, n) => v + (b[n]! - v) * k);
  };
  if (!stops.length) {
    return false;
  }
  const places = [...new Set([0, 1, ...stops.map((s) => s.at), ...seen.map((s) => s.at)])];
  for (const at of places) {
    const [r, gr, b] = mix(stops, at, ({ c }) => [c.r, c.g, c.b]);
    const [a] = seen.length ? mix(seen, at, (s) => [s.a]) : [1];
    const ink = `rgba(${[r, gr, b].map((v) => Math.round(v! * 255)).join()},${a})`;
    const to = fill.reverse ? 1 - at : at;
    if (style === 'reflected') {
      made.addColorStop(0.5 + to / 2, ink);
      made.addColorStop(0.5 - to / 2, ink);
    } else if (style === 'angle') {
      // Counterclockwise, unlike a canvas.
      made.addColorStop(1 - to, ink);
    } else {
      made.addColorStop(to, ink);
    }
  }
  g.fillStyle = made;
  g.fillRect(0, 0, width, height);
  return true;
}
