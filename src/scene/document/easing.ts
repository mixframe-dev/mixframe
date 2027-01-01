import type { AnimationEasing, KeyframeEasing } from './types';

/** y of a unit cubic Bézier at x, solved by Newton's method with a bisection fallback. */
export function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) {
    return 0;
  }
  if (x >= 1) {
    return 1;
  }
  const at = (a: number, b: number, t: number): number =>
    ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  const slope = (a: number, b: number, t: number): number =>
    3 * (1 - 3 * b + 3 * a) * t * t + 2 * (3 * b - 6 * a) * t + 3 * a;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const d = slope(x1, x2, t);
    if (Math.abs(d) < 1e-5) {
      break;
    }
    t -= (at(x1, x2, t) - x) / d;
  }
  if (!(t >= 0 && t <= 1) || Math.abs(at(x1, x2, t) - x) > 1e-4) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      t = (lo + hi) / 2;
      if (at(x1, x2, t) < x) {
        lo = t;
      } else {
        hi = t;
      }
    }
  }
  return at(y1, y2, t);
}

export const PRESET_CURVES: Record<string, readonly [number, number, number, number]> = {
  Linear: [0, 0, 1, 1],
  EaseIn: [0.42, 0, 1, 1],
  EaseOut: [0, 0, 0.58, 1],
  EaseInOut: [0.42, 0, 0.58, 1],
  EaseInQuart: [0.5, 0, 0.75, 0],
  EaseOutQuart: [0.25, 1, 0.5, 1],
  EaseInOutQuart: [0.76, 0, 0.24, 1],
  EaseInQuint: [0.64, 0, 0.78, 0],
  EaseOutQuint: [0.22, 1, 0.36, 1],
  EaseInOutQuint: [0.83, 0, 0.17, 1],
  EaseInBack: [0.36, 0, 0.66, -0.56],
  EaseOutBack: [0.34, 1.56, 0.64, 1],
  EaseInOutBack: [0.68, -0.6, 0.32, 1.6],
};
const spring = (x: number): number =>
  x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.exp(-6.9 * x) * Math.cos(4.5 * Math.PI * x);

/** The usual powers of x. Curves only come close to them. */
const POWER: Record<string, number> = { Quart: 4, Quint: 5 };
const elastic = (x: number): number =>
  x <= 0 ? 0 : x >= 1 ? 1 : 2 ** (-10 * x) * Math.sin(((x * 10 - 0.75) * 2 * Math.PI) / 3) + 1;
export { elastic };
export function ease(preset: AnimationEasing | string, x: number): number {
  const curve = PRESET_CURVES[preset];
  const power = /^Ease(InOut|In|Out)(Quart|Quint)$/.exec(preset);
  if (power) {
    const n = POWER[power[2]!]!;
    const t = Math.min(1, Math.max(0, x));
    return power[1] === 'In'
      ? t ** n
      : power[1] === 'Out'
        ? 1 - (1 - t) ** n
        : t < 0.5
          ? 2 ** (n - 1) * t ** n
          : 1 - (2 - 2 * t) ** n / 2;
  }
  if (curve) {
    return preset === 'Linear' ? Math.min(1, Math.max(0, x)) : bezier(...curve, x);
  }
  if (preset === 'EaseOutSpring') {
    return spring(x);
  }
  if (preset === 'EaseInSpring') {
    return 1 - spring(1 - x);
  }
  if (preset === 'EaseInOutSpring') {
    return x < 0.5 ? (1 - spring(1 - 2 * x)) / 2 : (1 + spring(2 * x - 1)) / 2;
  }
  return x;
}
export function applyEasing(easing: KeyframeEasing | undefined, x: number): number {
  if (!easing) {
    return ease('Linear', x);
  }
  if (easing.type === 'Hold') {
    return x >= 1 ? 1 : 0;
  }
  if (easing.type === 'Preset') {
    return ease(easing.preset, x);
  }
  return bezier(easing.out.x, easing.out.y, easing.in.x, easing.in.y, x);
}
