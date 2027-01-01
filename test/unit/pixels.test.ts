import { describe, expect, it } from 'vitest';
import { heal } from '../../src/core/pixels/heal';
import { alike, outline } from '../../src/core/pixels/regions';

const picture = (w: number, h: number, at: (x: number, y: number) => [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      data.set([...at(x, y), 255], (y * w + x) * 4);
    }
  }
  return { data, width: w, height: h };
};
describe('pixels', () => {
  it('finds what is alike, joined or anywhere', () => {
    const { data } = picture(9, 5, (x) => (x === 4 ? [0, 0, 0] : [200, 0, 0]));
    const count = (a: Uint8Array) => a.filter(Boolean).length;
    expect(count(alike(data, 9, 5, 0, 0, 10))).toBe(20);
    expect(count(alike(data, 9, 5, 0, 0, 10, false))).toBe(40);
    expect(count(alike(data, 9, 5, 0, 0, 255))).toBe(45);
  });
  it('draws around an area, and around its hole', () => {
    const a = new Uint8Array(25).fill(255);
    expect(outline(a, 5, 5)).toBe('M0 0L5 0L5 5L0 5Z');
    a[12] = 0;
    expect(outline(a, 5, 5).match(/Z/g)).toHaveLength(2);
    expect(outline(new Uint8Array(25), 5, 5)).toBe('');
  });
  it('makes a spot go away on a gradient', () => {
    const clean = picture(120, 90, (x, y) => [60 + x, 80 + y, 120]);
    const p = { ...clean, data: clean.data.slice() };
    const spot = new Uint8Array(120 * 90);
    for (let y = 35; y < 55; y++) {
      for (let x = 50; x < 72; x++) {
        spot[y * 120 + x] = 255;
        p.data.set([255, 0, 0], (y * 120 + x) * 4);
      }
    }
    heal(p, spot);
    const off = Math.max(...p.data.map((v, i) => Math.abs(v - clean.data[i]!)));
    expect(off).toBeLessThan(8);
  });
});
