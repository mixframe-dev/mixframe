import { describe, expect, it } from 'vitest';
import { clean, RATE, windows } from '../../src/ai/speech/whisper/windows';
/** Noise where someone speaks, near silence elsewhere. */
const sound = (seconds: number, speech: [number, number][]): Float32Array => {
  const x = new Float32Array(seconds * RATE);
  let s = 1;
  for (let i = 0; i < x.length; i++) {
    s = (s * 16807) % 2147483647;
    const t = i / RATE;
    x[i] = (s / 2147483647 - 0.5) * (speech.some(([a, b]) => t >= a && t < b) ? 0.3 : 0.0004);
  }
  return x;
};
const secs = (w: { from: number; to: number }[]): number[][] => w.map((v) => [v.from / RATE, v.to / RATE]);
const w = (text: string, start: number, end: number) => ({ text, start, end });
describe('listening in stretches', () => {
  it('leaves out silence and never cuts where someone speaks', () => {
    const speech: [number, number][] = [
      [2, 12],
      [20, 40],
      [40.4, 60],
    ];
    const { list } = windows(sound(90, speech));
    const l = secs(list);
    expect(l).toHaveLength(3);
    for (const [a, b] of l) {
      expect(b! - a!).toBeLessThanOrEqual(28.5);
    }
    expect(l[0]![0]).toBeCloseTo(1.6, 1);
    expect(l[0]![1]).toBeLessThan(13);
    for (const [a, b] of speech) {
      expect(l.some(([x, y]) => x! <= a + 0.01 && y! >= Math.min(b, a + 1))).toBe(true);
    }
    expect(l[1]![1]).toBeGreaterThan(39.9);
    expect(l[1]![1]).toBeLessThan(40.5);
    expect(windows(new Float32Array(RATE * 30)).list).toEqual([]);
    expect(windows(new Float32Array(0)).list).toEqual([]);
  });
  it('covers talk without a pause, and leaves the end open when there is more', () => {
    const x = sound(100, [[0, 100]]);
    const all = secs(windows(x).list);
    expect(all[0]![0]).toBe(0);
    expect(all.at(-1)![1]).toBe(100);
    for (let i = 1; i < all.length; i++) {
      expect(all[i]![0]).toBe(all[i - 1]![1]);
    }
    const some = windows(x, { more: true });
    expect(some.rest / RATE).toBeLessThan(100);
    expect(some.rest).toBe(some.list.at(-1)!.to);
  });
  it('tidies what comes back', () => {
    expect(
      clean(
        [
          w('on', 0, 0.2),
          w('-device', 0.2, 0.6),
          w('[Music]', 1, 2),
          w('(door', 2, 2.2),
          w('slams)', 2.2, 2.4),
          w('♪', 2.5, 3),
          w('hi', 3, 9),
          w('.', 3.1, 3.2),
        ],
        5,
      ).map((v) => v.text),
    ).toEqual(['on-device', 'hi.']);
    const loop = clean(
      Array.from({ length: 40 }, (_, i) => w(['thank', 'you.'][i % 2]!, i, i + 0.5)),
      60,
    );
    expect(loop.map((v) => v.text)).toEqual(['thank', 'you.']);
    expect(clean([w('no', 0, 0.2), w('no', 0.3, 0.5), w('no', 0.6, 0.8)], 2)).toHaveLength(3);
    for (const v of clean([w('a', 1, 1), w('b', 0.5, 3), w('c', 2.9, 30)], 6)) {
      expect(v.end).toBeGreaterThan(v.start);
      expect(v.end).toBeLessThanOrEqual(6);
    }
  });
});
