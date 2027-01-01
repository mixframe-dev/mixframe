import { describe, expect, it } from 'vitest';
import { placeWatermark } from '../../src/render/watermark';
import { readWatermark } from '../../src/scene/watermark';

describe('Watermark', () => {
  it('tells words from pictures, and refuses nonsense', () => {
    expect(readWatermark('Made with Acme')).toEqual({ text: 'Made with Acme' });
    expect(readWatermark('https://x.test/logo.svg?v=2')).toEqual({ image: 'https://x.test/logo.svg?v=2' });
    expect(readWatermark('data:image/png;base64,AA')).toHaveProperty('image');
    expect(readWatermark('')).toBeNull();
    expect(readWatermark({ text: ' ' })).toBeNull();
    expect(() => readWatermark({ text: 'a', position: 'left' as never })).toThrow('left');
    expect(() => readWatermark({ text: 'a', opacity: 40 })).toThrow('0 to 1');
  });
  it('stays inside the picture at any shape, and covers it as a pattern', () => {
    for (const position of [
      'center',
      'top',
      'bottom',
      'top-left',
      'top-right',
      'bottom-left',
      'bottom-right',
    ] as const) {
      for (const [w, h] of [
        [1920, 1080],
        [1080, 1920],
        [100, 100],
      ] as const) {
        for (const ratio of [0.2, 1, 12]) {
          const [p] = placeWatermark({ text: 'a', position, size: 1 }, w, h, ratio);
          expect(p!.x).toBeGreaterThanOrEqual(0);
          expect(p!.y).toBeGreaterThanOrEqual(0);
          expect(p!.x + p!.width).toBeLessThanOrEqual(w + 1e-6);
          expect(p!.y + p!.height).toBeLessThanOrEqual(h + 1e-6);
          expect(p!.width / p!.height).toBeCloseTo(ratio);
        }
      }
    }
    expect(placeWatermark({ text: 'a', position: 'tile' }, 1920, 1080, 4).length).toBeGreaterThan(8);
  });
});
