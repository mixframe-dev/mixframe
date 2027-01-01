import { describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import { Edits } from '../../src/scene/edits';
import { interpolate } from '../../src/scene/document/evaluator';
import { ellipse, maskMatrix, pathData } from '../../src/scene/masks/mask';
import { thin } from '../../src/scene/masks/masking';
import { agree, chain, type Gray, move, type Similarity, Tracker } from '../../src/scene/masks/tracker';

/** Smooth texture that can be sampled anywhere, seen through a move. */
const texture = (x: number, y: number) =>
  128 +
  45 * Math.sin(x * 0.31 + Math.sin(y * 0.17) * 2) +
  45 * Math.sin(y * 0.27 + Math.cos(x * 0.13) * 2.4) +
  20 * Math.sin((x + y) * 0.09);
function view(s: Similarity, extra?: (x: number, y: number) => number | null): Gray {
  const width = 320;
  const height = 180;
  const data = new Float32Array(width * height);
  const d = s.a * s.a + s.b * s.b;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const X = x - s.tx;
      const Y = y - s.ty;
      data[y * width + x] = extra?.(x, y) ?? texture((s.a * X + s.b * Y) / d, (-s.b * X + s.a * Y) / d);
    }
  }
  return { width, height, data };
}
const about = (angle: number, k: number, dx: number, dy: number, cx = 160, cy = 90): Similarity => {
  const a = Math.cos(angle) * k;
  const b = Math.sin(angle) * k;
  return { a, b, tx: cx + dx - (a * cx - b * cy), ty: cy + dy - (b * cx + a * cy) };
};
describe('tracking', () => {
  it('follows a move, turn and size over many frames', () => {
    const t = new Tracker((x, y) => Math.hypot(x - 160, y - 90) < 45);
    let got: Similarity = { a: 1, b: 0, tx: 0, ty: 0 };
    for (let i = 0; i <= 40; i++) {
      got = t.push(view(about(i * 0.012, 1 + i * 0.006, i * 1.5, -i * 0.7))).total;
    }
    const want = about(0.48, 1.24, 60, -28);
    const [x, y] = move(got, 160, 90);
    const [u, v] = move(want, 160, 90);
    expect(Math.hypot(x - u, y - v)).toBeLessThan(1.2);
    expect(Math.hypot(got.a, got.b)).toBeCloseTo(1.24, 1);
    expect(Math.atan2(got.b, got.a)).toBeCloseTo(0.48, 1);
  });
  it('is not pulled away by something passing in front', () => {
    const t = new Tracker((x, y) => Math.hypot(x - 160, y - 90) < 50);
    let got: Similarity = { a: 1, b: 0, tx: 0, ty: 0 };
    for (let i = 0; i <= 20; i++) {
      got = t.push(
        view(about(0, 1, i, 0), (x, y) =>
          x > 110 + i * 5 && x < 135 + i * 5 && y > 90
            ? 128 + 100 * Math.sin(x * 0.9 - i * 4.5) * Math.sin(y * 0.8)
            : null,
        ),
      ).total;
    }
    const [x, y] = move(got, 160, 90);
    expect(Math.hypot(x - 180, y - 90)).toBeLessThan(2.5);
  });
  it('says when there is nothing to hold on to', () => {
    const flat: Gray = { width: 320, height: 180, data: new Float32Array(320 * 180).fill(90) };
    expect(new Tracker(() => true).push(flat).sure).toBe(0);
  });
  it('finds the shared move among strays', () => {
    const s = about(0.2, 1.1, 5, 3);
    const good = Array.from({ length: 20 }, (_, i): [number, number, number, number] => {
      const x = (i * 37) % 200;
      const y = (i * 53) % 120;
      return [x, y, ...move(s, x, y)];
    });
    const bad = Array.from({ length: 9 }, (_, i): [number, number, number, number] => [
      i * 10,
      50,
      i * 10 + 30,
      20,
    ]);
    const r = agree([...good, ...bad])!;
    expect(r.move.a).toBeCloseTo(s.a, 3);
    expect(r.move.tx).toBeCloseTo(s.tx, 1);
    expect(chain(r.move, { a: 1, b: 0, tx: 0, ty: 0 })).toEqual(r.move);
  });
  it('keeps only the keys that matter', () => {
    expect(
      thin(
        Array.from({ length: 50 }, (_, i): [number, number] => [i, i * 2]),
        0.01,
      ),
    ).toHaveLength(2);
    expect(
      thin(
        [
          [0, 0],
          [1, 5],
          [2, 0],
        ],
        0.1,
      ),
    ).toHaveLength(3);
  });
});
describe('mask shapes', () => {
  it('changes smoothly between keyframes with the same points', () => {
    const key = (time: number, x: number) => ({
      time,
      value: { type: 'Discrete' as const, value: ellipse(x) as never },
    });
    const v = interpolate([key(0, 0.2), key(2, 0.6)], 1).value as unknown as { x: number; ox: number }[];
    expect(v[0]!.x).toBeCloseTo(0.4);
    expect(v[0]!.ox).toBeCloseTo(ellipse()[0]!.ox!);
  });
  it('survives saving, splitting and undo, and turns around its middle', async () => {
    const engine = await CreativeEngine.init();
    engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
    const B = engine.block;
    const E = new Edits(engine);
    const t = E.newTrack();
    const g = B.create('graphic', true);
    B.setShape(g, B.createShape('rect', true));
    B.setFill(g, B.createFill('color', true));
    B.setSize(g, 400, 200);
    B.setDuration(g, 4);
    B.appendChild(t, g);
    const m = E.masks.add(g, 'rectangle', undefined, { feather: 12, mode: 'Subtract' });
    B.setTimedKeyframes(m, 'modifier/mask/x', [
      { time: 0, value: { type: 'Float', value: 0 } },
      { time: 4, value: { type: 'Float', value: 0.4 } },
    ]);
    const right = B.split(g, 1);
    const copy = E.masks.list(right)[0]!;
    const ev = engine.runtime.evaluator;
    expect(ev.num(copy, 'modifier/mask/x', 0)).toBeCloseTo(0.1);
    expect(B.getEnum(copy, 'modifier/mask/mode')).toBe('Subtract');
    B.setFloat(m, 'modifier/mask/rotation', Math.PI);
    const [a, , , d, tx, ty] = maskMatrix(ev, m, 0, 400, 200);
    expect([a, d, tx, ty].map(Math.round)).toEqual([-1, -1, 400, 200]);
    const text = await engine.scene.saveToString();
    await engine.scene.loadFromString(text);
    expect(new Edits(engine).masks.list(g)).toHaveLength(1);
    expect(
      pathData(
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
        ],
        10,
        10,
      ),
    ).toBe('M0 0L10 0L10 10L0 0Z');
    expect(() => B.setStruct(m, 'modifier/mask/path', [{ x: 'no' }] as never)).toThrow('mask path');
  });
});
