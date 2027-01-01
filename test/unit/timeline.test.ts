/** What keeps long timelines quick: positions worked out once, and only what is on screen drawn. */
import { describe, expect, it } from 'vitest';
import { loudestSteps } from '../../src/render/audio/peaks';
import { seen, under } from '../../src/features/timeline/visible-clips';
import { shot, track, world } from './helpers/world';

describe('positions', () => {
  it('follow every edit, undo and redo', async () => {
    const w = await world();
    const v = track(w);
    const ids = [0, 1, 2].map((i) => shot(w, v, i * 4, 4, { name: `s${i}` }));
    const { engine } = w;
    const ev = engine.runtime.evaluator;
    const B = engine.block;
    engine.editor.addUndoStep();
    expect(ev.layout(v).order).toEqual(ids);
    expect(ev.layout(v).next.get(ids[0]!)).toBe(ids[1]);
    expect(ev.layout(v).previous.get(ids[2]!)).toBe(ids[1]);
    expect(ev.duration(v)).toBe(12);
    B.setTimeOffset(ids[0]!, 20);
    expect(ev.start(ids[0]!)).toBe(20);
    expect(ev.layout(v).order).toEqual([ids[1], ids[2], ids[0]]);
    expect(ev.duration(v)).toBe(24);
    engine.editor.addUndoStep();
    engine.editor.undo();
    expect(ev.layout(v).order).toEqual(ids);
    expect(ev.duration(v)).toBe(12);
    engine.editor.redo();
    expect(ev.start(ids[0]!)).toBe(20);
  });
  it('on a magnetic track move everything after a change', async () => {
    const w = await world();
    const v = track(w);
    const ids = [0, 1, 2].map(() => shot(w, v, 0, 3));
    const { engine } = w;
    const ev = engine.runtime.evaluator;
    engine.block.setBool(v, 'track/automaticallyManageBlockOffsets', true);
    expect(ids.map((i) => ev.start(i))).toEqual([0, 3, 6]);
    engine.block.setDuration(ids[0]!, 5);
    expect(ids.map((i) => ev.start(i))).toEqual([0, 5, 8]);
  });
  it('clips that start together are followed by the first later one', async () => {
    const w = await world();
    const v = track(w);
    const a = shot(w, v, 0, 2);
    const b = shot(w, v, 0, 2);
    const c = shot(w, v, 2, 2);
    const { next } = w.engine.runtime.evaluator.layout(v);
    expect([next.get(a), next.get(b), next.get(c)]).toEqual([c, c, undefined]);
  });
  it('take one pass for a long track', async () => {
    const w = await world();
    const v = track(w);
    const { engine } = w;
    const ev = engine.runtime.evaluator;
    const ids = Array.from({ length: 3000 }, (_, i) => shot(w, v, i, 1));
    engine.block.setBool(v, 'track/automaticallyManageBlockOffsets', true);
    const from = performance.now();
    for (const id of ids) {
      ev.start(id);
      w.E.next(id);
    }
    expect(performance.now() - from).toBeLessThan(500);
  }, 60000);
});
describe('what is worked out from the document', () => {
  it('is kept until the document changes', async () => {
    const w = await world();
    const { store } = w.engine;
    let n = 0;
    const make = (): number => ++n;
    expect([store.derived('x', make), store.derived('x', make)]).toEqual([1, 1]);
    track(w);
    expect(store.derived('x', make)).toBe(2);
    const v = track(w);
    const a = shot(w, v, 0, 1);
    const fill = w.engine.block.getFill(a)!;
    expect(store.ownerOf(fill)).toBe(a);
    w.engine.block.destroy(a);
    expect(store.ownerOf(fill)).toBeUndefined();
  });
});
describe('what is drawn', () => {
  const all = [
    { id: 1, start: 0, duration: 100 },
    { id: 2, start: 10, duration: 1 },
    { id: 3, start: 50, duration: 10 },
    { id: 4, start: 200, duration: 10 },
  ];
  it('is what is on screen, a long clip from far away included', () => {
    expect(seen(all, 40, 80, 10, new Set())).toEqual({ clips: [all[0], all[2]], narrow: [] });
  });
  it('keeps what is being moved, wherever it is', () => {
    expect(seen(all, 40, 80, 10, new Set([4])).clips.map((c) => c.id)).toEqual([1, 3, 4]);
  });
  it('sets slivers apart, and finds the one under a time', () => {
    const r = seen(all, 0, 80, 1, new Set());
    expect(r.narrow).toEqual([all[1]]);
    expect(under(r.narrow, 10.5)?.id).toBe(2);
    expect(under(r.narrow, 12)).toBeUndefined();
  });
});
it('finds the loudest sample of every step', () => {
  const s = new Float32Array(48000);
  s[0] = 0.5;
  s[959] = -0.9;
  s[960] = 0.2;
  s[47999] = -1;
  const r = loudestSteps([s], 48000);
  expect(r.length).toBe(50);
  expect([r[0], r[1], r[2], r[49]].map((v) => Math.round(v! * 10) / 10)).toEqual([0.9, 0.2, 0, 1]);
});
