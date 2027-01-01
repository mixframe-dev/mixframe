/** Lottie files: what is in them, without drawing them. */
export interface LottieInfo {
  width: number;
  height: number;
  duration: number;
  frameRate: number;
}
export interface LottieData {
  v?: string;
  w: number;
  h: number;
  fr: number;
  ip: number;
  op: number;
  layers: unknown[];
  assets?: { p?: string; u?: string; layers?: unknown }[];
}
export const isLottie = (d: unknown): d is LottieData => {
  const x = d as LottieData | null;
  return (
    !!x &&
    typeof x === 'object' &&
    Array.isArray(x.layers) &&
    [x.w, x.h, x.fr, x.op].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    x.fr > 0 &&
    x.op > (x.ip ?? 0)
  );
};
export const lottieInfo = (d: LottieData): LottieInfo => ({
  width: d.w,
  height: d.h,
  duration: (d.op - (d.ip ?? 0)) / d.fr,
  frameRate: d.fr,
});
const files = new Map<string, Promise<LottieData>>();
export function readLottie(uri: string): Promise<LottieData> {
  let f = files.get(uri);
  if (!f) {
    f = fetch(uri).then(async (r) => {
      if (!r.ok) {
        throw new Error(`The animation could not be loaded (${r.status})`);
      }
      const d: unknown = await r.json();
      if (!isLottie(d)) {
        throw new Error('This file is not a Lottie animation');
      }
      return d;
    });
    files.set(uri, f);
    f.catch(() => files.delete(uri));
  }
  return f;
}
