import { describe, expect, it } from 'vitest';
import {
  addPoint,
  boundsOf,
  combinePaths,
  contoursOf,
  CURVES,
  curveFor,
  dataOf,
  moveContours,
  reversePath,
  walkOf,
} from '../../src/scene/shapes/vector';
import { transformOf } from '../../src/scene/shapes/svg';
import { warped, WARPS } from '../../src/render/bend';
import { r3, sound, track, world } from './helpers/world';
const box = (x: number, y: number, w: number, h: number): string =>
  `M${x} ${y}L${x + w} ${y}L${x + w} ${y + h}L${x} ${y + h}Z`;
const b = (d: string): number[] => {
  const v = boundsOf(contoursOf(d));
  return [v.x, v.y, v.width, v.height].map((n) => Math.round(n * 10) / 10 + 0);
};
/** Area by the shoelace rule over a fine outline. */
const area = (d: string): number =>
  Math.abs(
    contoursOf(d).reduce((s, c) => {
      const w = walkOf(dataOf([c]))!;
      const n = 400;
      let a = 0;
      for (let i = 0; i < n; i++) {
        const p = w.at((i / n) * w.length);
        const q = w.at(((i + 1) / n) * w.length);
        a += p.x * q.y - q.x * p.y;
      }
      return s + a / 2;
    }, 0),
  );
describe('paths', () => {
  it('go to points and back', () => {
    const d = 'M10 10C20 0 30 0 40 10L40 40L10 40ZM60 60L80 80';
    const c = contoursOf(d);
    expect(c.map((x) => [x.points.length, x.closed])).toEqual([
      [4, true],
      [2, false],
    ]);
    expect(contoursOf(dataOf(c))).toEqual(c);
    expect(contoursOf('M0 0h10v10h-10z')[0]!.points).toHaveLength(4);
    expect(b('M50 0A50 50 0 1 1 49.99 0Z')).toEqual([0, 0, 100, 100]);
    expect(() => contoursOf('nonsense')).toThrow();
    const more = addPoint(c[0]!, 0, 0.5);
    expect(more.points).toHaveLength(5);
    expect(b(dataOf([more]))).toEqual(b(dataOf([c[0]!])));
    expect(b(dataOf(moveContours(contoursOf(box(0, 0, 10, 20)), [0, 1, -1, 0, 20, 0])))).toEqual([
      0, 0, 20, 10,
    ]);
  });
  it('are joined, cut and crossed', () => {
    const a = box(0, 0, 100, 100);
    const c = box(50, 50, 100, 100);
    expect(b(combinePaths([a, c], 'Union'))).toEqual([0, 0, 150, 150]);
    expect(area(combinePaths([a, c], 'Union'))).toBeCloseTo(17500, -2);
    expect(area(combinePaths([a, c], 'Difference'))).toBeCloseTo(7500, -2);
    expect(b(combinePaths([a, c], 'Intersection'))).toEqual([50, 50, 50, 50]);
    expect(contoursOf(combinePaths([a, box(25, 25, 50, 50)], 'Difference'))).toHaveLength(2);
    expect(combinePaths([a, box(200, 0, 10, 10)], 'Intersection')).toBe('');
    expect(contoursOf(combinePaths([a, c], 'Merge'))).toHaveLength(2);
    // Curves stay curves.
    const round = combinePaths(['M50 0A50 50 0 0 1 50 100A50 50 0 0 1 50 0Z', box(50, 0, 60, 100)], 'Union');
    expect(round).toContain('C');
    expect(b(round)).toEqual([0, 0, 110, 100]);
  });
  it('are walked at an even pace', () => {
    const w = walkOf('M0 0L100 0L100 100')!;
    expect(w.length).toBe(200);
    expect(w.at(50)).toMatchObject({ x: 50, y: 0, angle: 0 });
    expect(w.at(150)).toMatchObject({ x: 100, y: 50 });
    expect(w.at(-20).x).toBeCloseTo(-20);
    const c = walkOf('M50 0A50 50 0 0 1 50 100A50 50 0 0 1 50 0Z')!;
    expect(c.length).toBeCloseTo(314.1, 0);
    expect(c.at(c.length + 5).x).toBeCloseTo(c.at(5).x);
    const back = walkOf(reversePath('M0 0L100 0'))!;
    expect(back.at(10).x).toBe(90);
  });
  it('read the transforms of an SVG', () => {
    expect(transformOf('translate(10 20) scale(2)').map(r3)).toEqual([2, 0, 0, 2, 10, 20]);
    expect(transformOf('rotate(90, 10, 10)').map(r3)).toEqual([0, 1, -1, 0, 20, 0]);
    expect(transformOf('')).toEqual([1, 0, 0, 1, 0, 0]);
  });
  it('come ready-made for a text, long enough and inside their box', () => {
    for (const k of CURVES) {
      const c = curveFor(k, 600, 80);
      const w = walkOf(c.path)!;
      const v = boundsOf(contoursOf(c.path));
      expect(w.length, k).toBeGreaterThan(560);
      expect(v.x).toBeGreaterThanOrEqual(-0.1);
      expect(v.y).toBeGreaterThan(40);
      expect(v.x + v.width).toBeLessThanOrEqual(c.width + 0.1);
      expect(v.y + v.height, k).toBeLessThanOrEqual(c.height);
    }
  });
});
describe('warps', () => {
  it('leave straight text alone at zero, and stay finite and joined', () => {
    for (const style of WARPS) {
      for (const [u, v] of [
        [-1, -1],
        [0, 0],
        [0.5, -0.3],
        [1, 1],
      ] as const) {
        const [x, y] = warped({ style, bend: 0, across: 0, along: 0 }, u, v, 100, 20);
        expect(Math.hypot(x - u * 100, y - v * 20), style).toBeLessThan(0.01);
      }
      let last: [number, number] | null = null;
      for (let u = -1; u <= 1; u += 0.02) {
        const p = warped({ style, bend: 1, across: 0.2, along: -0.2 }, u, 0.4, 100, 20);
        expect(p.every(Number.isFinite)).toBe(true);
        if (last) {
          expect(Math.hypot(p[0] - last[0], p[1] - last[1]), style).toBeLessThan(12);
        }
        last = p;
      }
    }
  });
});
describe('shapes on the timeline', () => {
  const shape = (
    w: Awaited<ReturnType<typeof world>>,
    t: number,
    kind: string,
    x: number,
    y: number,
    s: number,
  ): number => {
    const g = w.B.create('graphic', true);
    w.B.setShape(g, w.B.createShape(kind as never, true));
    w.B.setFill(g, w.B.createFill('color', true));
    w.B.setSize(g, s, s);
    w.B.setPosition(g, x, y);
    w.B.setDuration(g, 4);
    w.B.appendChild(t, g);
    return g;
  };
  it('become one, in the place and look of the right one', async () => {
    const w = await world();
    const low = shape(w, track(w), 'rect', 100, 100, 200);
    const high = shape(w, track(w), 'ellipse', 200, 100, 200);
    w.B.setRotation(high, Math.PI / 2);
    w.engine.editor.addUndoStep();
    expect(w.B.isCombinable([low, high])).toBe(true);
    expect(w.B.isCombinable([low])).toBe(false);
    const id = w.B.combine([high, low], 'Difference');
    expect(id).toBe(low);
    expect(w.B.isValid(high)).toBe(false);
    expect(
      [w.B.getPositionX(low), w.B.getPositionY(low), w.B.getWidth(low), w.B.getHeight(low)].map(Math.round),
    ).toEqual([100, 100, 200, 200]);
    w.engine.editor.addUndoStep();
    sound(w);
    w.engine.editor.undo();
    expect(w.B.isValid(high)).toBe(true);
    const top = w.B.combine([low, high], 'Union');
    expect(top).toBe(high);
    expect(w.B.getRotation(high)).toBe(0);
    expect([w.B.getPositionX(high), w.B.getWidth(high)].map(Math.round)).toEqual([100, 300]);
    expect(() => w.B.combine([high], 'Union')).toThrow(/two or more/);
  });
  it('have points that can be moved without anything jumping', async () => {
    const w = await world();
    const g = shape(w, track(w), 'rect', 100, 100, 200);
    w.B.setRotation(g, 0.5);
    w.E.figures.toPath(g);
    const c = w.E.figures.points(g);
    expect(c[0]!.points).toHaveLength(4);
    const before = w.ev.worldMatrix(g, 0);
    const at = (m: readonly number[], x: number, y: number): number[] =>
      [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!].map((v) => Math.round(v * 10) / 10);
    const corner = at(before, 200, 200);
    w.E.figures.setPoints(g, [
      { ...c[0]!, points: c[0]!.points.map((p, i) => (i === 0 ? { x: -100, y: -50 } : p)) },
    ]);
    expect([w.B.getWidth(g), w.B.getHeight(g)]).toEqual([300, 250]);
    expect(at(w.ev.worldMatrix(g, 0), 300, 250)).toEqual(corner);
  });
  it('carry a text along a curve and back', async () => {
    const w = await world();
    const t = w.B.create('text', true);
    w.B.setFill(t, w.B.createFill('color', true));
    w.B.setString(t, 'text/text', 'All around the world');
    w.B.setDuration(t, 3);
    w.B.appendChild(track(w), t);
    w.B.setPosition(t, 500, 400);
    const mid = (): number => w.B.getPositionX(t) + w.B.getFrameWidth(t) / 2;
    const m = mid();
    w.E.figures.curve(t, 'Circle');
    expect(w.B.getTextOnPath(t)).toMatch(/^M/);
    expect(w.B.getFrameWidth(t)).toBeCloseTo(w.B.getFrameHeight(t), 0);
    expect(mid()).toBeCloseTo(m, 1);
    w.B.setTextOnPathOffset(t, 0.25);
    expect(w.B.getFloat(t, 'text/pathOffset')).toBe(0.25);
    w.E.figures.curve(t, null);
    expect(w.B.getTextOnPath(t)).toBeNull();
    expect(mid()).toBeCloseTo(m, 1);
    expect(() => w.B.setTextOnPath(t, 'M0 0L1 1M5 5L6 6')).toThrow(/one line/);
  });
  it('names the settings of letters and masks both ways', async () => {
    const w = await world();
    const a = w.B.createTextAnimator();
    w.B.setFloat(a, 'text_animator/tracking', 12);
    w.B.setEnum(a, 'text_animator/selectorShape', 'RampUp');
    w.B.setEnum(a, 'text_animator/selectorTiming', 'Current');
    expect([
      w.B.getFloat(a, 'modifier/text/tracking'),
      w.B.getEnum(a, 'modifier/text/shape'),
      w.B.getEnum(a, 'modifier/text/spoken'),
      w.B.getEnum(a, 'text_animator/selectorTiming'),
    ]).toEqual([12, 'RampUp', 'Now', 'Current']);
    const m = w.B.createMask();
    w.B.setFloat(m, 'mask/expansion', 14);
    w.B.setEnum(m, 'mask/mode', 'Difference');
    expect([w.B.getFloat(m, 'modifier/mask/expansion'), w.B.getEnum(m, 'modifier/mask/mode')]).toEqual([
      14,
      'Difference',
    ]);
  });
});
