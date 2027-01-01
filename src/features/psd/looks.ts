/** Adjustments with no effect like them here, as a table of colors, which gives the same picture. */
import type { AdjustmentLayer, Color as PsdColor } from 'ag-psd';
import { colorOf } from './maps';

type Rgb = [number, number, number];
type Change = (r: number, g: number, b: number) => Rgb;
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const luma = ([r, g, b]: Rgb): number => 0.3 * r + 0.59 * g + 0.11 * b;
/** A color with the lightness of another. */
function lit(c: Rgb, l: number): Rgb {
  const d = l - luma(c);
  const out = c.map((v) => v + d) as Rgb;
  const [min, max] = [Math.min(...out), Math.max(...out)];
  return out.map((v) =>
    min < 0 ? l + ((v - l) * l) / (l - min) : max > 1 ? l + ((v - l) * (1 - l)) / (max - l) : v,
  ) as Rgb;
}
function toHsl(r: number, g: number, b: number): Rgb {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) {
    return [0, 0, l];
  }
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const at = (((h % 1) + 1) % 1) * 6;
  const x = c * (1 - Math.abs((at % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.min(5, Math.floor(at))] as Rgb;
  return [r + m, g + m, b + m];
}
const rgbOf = (c: PsdColor | undefined): Rgb => {
  const { r, g, b } = colorOf(c);
  return [r, g, b];
};
const lighter = (c: Rgb, by: number): Rgb => c.map((v) => (by > 0 ? v + (1 - v) * by : v * (1 + by))) as Rgb;

export function changeOf(a: AdjustmentLayer): Change | null {
  switch (a.type) {
    case 'channel mixer': {
      const out = (
        c: { red: number; green: number; blue: number; constant: number } | undefined,
        own: 0 | 1 | 2,
      ) =>
        c
          ? (r: number, g: number, b: number): number =>
              (r * c.red + g * c.green + b * c.blue + c.constant) / 100
          : (...rgb: Rgb): number => rgb[own];
      if (a.monochrome) {
        const gray = out(a.gray ?? a.red, 0);
        return (r, g, b) => [gray(r, g, b), gray(r, g, b), gray(r, g, b)];
      }
      const [x, y, z] = [out(a.red, 0), out(a.green, 1), out(a.blue, 2)];
      return (r, g, b) => [x(r, g, b), y(r, g, b), z(r, g, b)];
    }
    case 'black & white': {
      const w = [
        a.reds ?? 40,
        a.yellows ?? 60,
        a.greens ?? 40,
        a.cyans ?? 60,
        a.blues ?? 20,
        a.magentas ?? 80,
      ].map((v) => v / 100);
      const tint = a.useTint && a.tintColor ? rgbOf(a.tintColor) : null;
      return (r, g, b) => {
        const [low, mid, high] = [r, g, b].sort((p, q) => p - q) as Rgb;
        const first = high === r ? 0 : high === g ? 2 : 4;
        const second = low === b ? 1 : low === r ? 3 : 5;
        const gray = clamp(low + (mid - low) * w[second]! + (high - mid) * w[first]!);
        return tint ? lit(tint, gray) : [gray, gray, gray];
      };
    }
    case 'hue/saturation': {
      if (a.colorize && a.colorization) {
        const { hue, saturation, lightness } = a.colorization;
        return (r, g, b) =>
          lighter(
            fromHsl(hue / 360, saturation / 100, (Math.max(r, g, b) + Math.min(r, g, b)) / 2),
            lightness / 100,
          );
      }
      const m = a.master;
      if (!m) {
        return null;
      }
      const by = m.saturation / 100;
      return (r, g, b) => {
        const [h, s, l] = toHsl(r, g, b);
        const much = by > 0 ? s / Math.max(1e-3, 1 - by) : s * (1 + by);
        return lighter(fromHsl(h + m.hue / 360, Math.min(1, much), l), m.lightness / 100);
      };
    }
    case 'exposure': {
      const [up, plus, gamma] = [2 ** (a.exposure ?? 0), a.offset ?? 0, a.gamma ?? 1];
      const one = (v: number): number => Math.max(0, v ** 2.2 * up + plus) ** (1 / gamma / 2.2);
      return (r, g, b) => [one(r), one(g), one(b)];
    }
    case 'photo filter': {
      const c = rgbOf(a.color);
      const d = (a.density ?? 25) / ((a.density ?? 25) > 1 ? 100 : 1);
      return (r, g, b) => {
        const out: Rgb = [r * (1 - d + d * c[0]), g * (1 - d + d * c[1]), b * (1 - d + d * c[2])];
        return a.preserveLuminosity === false ? out : lit(out, luma([r, g, b]));
      };
    }
    case 'gradient map': {
      const stops = [...(a.colorStops ?? [])].sort((p, q) => p.location - q.location);
      if (a.gradientType === 'noise' || !stops.length) {
        return null;
      }
      const whole = stops.at(-1)!.location > 1 ? 4096 : 1;
      const list = stops.map((s) => ({ at: s.location / whole, c: rgbOf(s.color) }));
      return (r, g, b) => {
        const l = a.reverse ? 1 - luma([r, g, b]) : luma([r, g, b]);
        const i = list.findIndex((s) => s.at >= l);
        if (i <= 0) {
          return i ? list.at(-1)!.c : list[0]!.c;
        }
        const [p, q] = [list[i - 1]!, list[i]!];
        const k = (l - p.at) / Math.max(1e-6, q.at - p.at);
        return p.c.map((v, n) => v + (q.c[n]! - v) * k) as Rgb;
      };
    }
    case 'color balance': {
      const by = (v: { cyanRed: number; magentaGreen: number; yellowBlue: number } | undefined): Rgb => [
        (v?.cyanRed ?? 0) / 100,
        (v?.magentaGreen ?? 0) / 100,
        (v?.yellowBlue ?? 0) / 100,
      ];
      const [dark, mid, light] = [by(a.shadows), by(a.midtones), by(a.highlights)];
      return (r, g, b) => {
        const l = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
        const low = clamp((l - 0.333) / -0.25 + 0.5) * 0.7;
        const high = clamp((l - 0.667) / 0.25 + 0.5) * 0.7;
        const middle = clamp((l - 0.333) / 0.25 + 0.5) * clamp((l - 0.667) / -0.25 + 0.5) * 0.7;
        const out = [r, g, b].map((v, i) =>
          clamp(v + dark[i]! * low + mid[i]! * middle + light[i]! * high),
        ) as Rgb;
        return a.preserveLuminosity === false ? out : lit(out, luma([r, g, b]));
      };
    }
    default:
      return null;
  }
}

/** The change as a .cube file. */
export function cube(change: Change, size = 33): string {
  const lines = [`LUT_3D_SIZE ${size}`];
  const n = size - 1;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        lines.push(
          change(r / n, g / n, b / n)
            .map((v) => clamp(v).toFixed(5))
            .join(' '),
        );
      }
    }
  }
  return lines.join('\n');
}
