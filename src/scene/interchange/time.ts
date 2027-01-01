/** Frame rates and timecode. */
export interface Rate {
  /** Whole frames per second as written, such as 30 for 29.97. */
  base: number;
  ntsc: boolean;
  /** The exact rate. */
  fps: number;
}
export const rateOf = (fps: number): Rate => {
  const base = Math.max(1, Math.round(fps));
  const slow = (base * 1000) / 1001;
  const ntsc = Math.abs(fps - slow) < Math.abs(fps - base) && Math.abs(fps - slow) < 0.02;
  return ntsc
    ? { base, ntsc, fps: slow }
    : { base, ntsc: false, fps: Math.abs(fps - base) < 1e-6 ? base : fps };
};
/** Rates that number their timecode with skips, so it keeps up with the clock. */
export const canDrop = (r: Rate): boolean => r.ntsc && r.base % 30 === 0;
const two = (n: number): string => String(n).padStart(2, '0');
export function toTimecode(frames: number, r: Rate, drop = canDrop(r)): string {
  let f = Math.max(0, Math.round(frames));
  if (drop) {
    const skip = r.base / 15;
    const ten = r.base * 600 - skip * 9;
    const minute = r.base * 60 - skip;
    const tens = Math.floor(f / ten);
    const rest = f % ten;
    f += skip * 9 * tens + (rest > skip ? skip * Math.floor((rest - skip) / minute) : 0);
  }
  const s = Math.floor(f / r.base);
  return `${two(Math.floor(s / 3600) % 24)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${drop ? ';' : ':'}${two(f % r.base)}`;
}
export function fromTimecode(text: string, r: Rate, drop = /[;,.]\d+$/.test(text.trim())): number {
  const m = /^(\d{1,2})[:;.,](\d{1,2})[:;.,](\d{1,2})[:;.,](\d{1,3})$/.exec(text.trim());
  if (!m) {
    throw new Error(`"${text}" is not a timecode`);
  }
  const [h, min, s, f] = m.slice(1).map(Number) as [number, number, number, number];
  const minutes = h * 60 + min;
  return (
    (minutes * 60 + s) * r.base +
    f -
    (drop && canDrop(r) ? (r.base / 15) * (minutes - Math.floor(minutes / 10)) : 0)
  );
}
/** The digits of a timecode counted without skips, which is how some programs store a drop-frame start. */
export const literalFrames = (frames: number, r: Rate, drop: boolean): number =>
  drop ? fromTimecode(toTimecode(frames, r, true), r, false) : frames;
