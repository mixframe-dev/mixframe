import { beforeEach, describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import { Edits } from '../../src/scene/edits';
import { remapOf } from '../../src/scene/document/evaluator';
import { compile } from '../../src/render/compile';

let engine: CreativeEngine;
let page: number;
let E: Edits;
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
  E = new Edits(engine);
});
const ev = () => engine.runtime.evaluator;
const key = (time: number, value: number, type = 'Linear') => ({
  time,
  value: { type: 'Float' as const, value },
  easing: (type === 'Hold' ? { type } : { type: 'Preset', preset: type }) as never,
});
function track(auto = false) {
  const t = engine.block.create('track', true);
  engine.block.setBool(t, 'track/automaticallyManageBlockOffsets', auto);
  engine.block.appendChild(page, t);
  return t;
}
function footage(parent: number, start: number, duration = 4, trim = 2, total = 10) {
  const B = engine.block;
  const id = B.create('graphic', true);
  const f = B.createFill('video', true);
  B.setShape(id, B.createShape('rect', true));
  B.setSize(id, 200, 100);
  B.setString(f, 'fill/video/fileURI', 'a.mp4');
  B.setDouble(f, 'fill/video/totalDuration', total);
  B.setTrimOffset(f, trim);
  B.setTrimLength(f, duration);
  B.setFill(id, f);
  B.setDuration(id, duration);
  B.setTimeOffset(id, start);
  B.appendChild(parent, id);
  return id;
}
/** [start, duration, trim] */
const at = (id: number) =>
  [ev().start(id), engine.block.getDuration(id), engine.block.getTrimOffset(engine.block.getFill(id)!)].map(
    (v) => Math.round(v * 1000) / 1000,
  );

describe('cutting tools', () => {
  it('a group whose clips are on different timelines stays apart', () => {
    const a = footage(track(), 0);
    const b = footage(track(), 0);
    const c = footage(track(), 0);
    E.cuts.group([a, b, c]);
    expect(E.cuts.family(a).sort()).toEqual([a, b, c].sort());
    const nest = E.cuts.nest([a]);
    expect(E.cuts.families([b, c]).sort()).toEqual([b, c].sort());
    expect(E.cuts.family(a)).toEqual([a]);
    expect(E.cuts.grouped(a)).toBe(false);
    expect(E.cuts.families([nest])).toEqual([nest]);
  });
  it('ripples either edge and keeps other tracks in sync', () => {
    const t = track();
    const a = footage(t, 1);
    const b = footage(t, 5);
    const other = footage(track(), 6);
    expect(E.cuts.ripple(a, 'end').move(-1)).toBe(-1);
    expect([at(a), at(b), at(other)]).toEqual([
      [1, 3, 2],
      [4, 4, 2],
      [5, 4, 2],
    ]);
    E.cuts.ripple(a, 'start').move(1);
    expect([at(a), at(b), at(other)]).toEqual([
      [1, 2, 3],
      [3, 4, 2],
      [4, 4, 2],
    ]);
    engine.editor.setSetting('timeline/rippleAll', false);
    E.cuts.ripple(a, 'end').move(1);
    expect([at(b), at(other)]).toEqual([
      [4, 4, 2],
      [4, 4, 2],
    ]);
  });
  it('stops a ripple where footage ends, and at any point of a drag gives the same answer', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    const d = E.cuts.ripple(a, 'end');
    expect(d.move(99)).toBe(4);
    expect(at(b)[0]).toBe(8);
    d.move(-2);
    d.move(1);
    expect([at(a), at(b)]).toEqual([
      [0, 5, 2],
      [5, 4, 2],
    ]);
  });
  it('rolls, slips and slides within the footage', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    const c = footage(t, 8);
    expect(E.cuts.roll(a, b).move(1)).toBe(1);
    expect([at(a), at(b)]).toEqual([
      [0, 5, 2],
      [5, 3, 3],
    ]);
    expect(E.cuts.roll(a, b).move(-9)).toBe(-3);
    expect([at(a), at(b)]).toEqual([
      [0, 2, 2],
      [2, 6, 0],
    ]);
    const x = track();
    const p = footage(x, 0);
    const q = footage(x, 4);
    const r = footage(x, 8);
    expect(E.cuts.slip(q).move(9)).toBe(4);
    expect(at(q)).toEqual([4, 4, 6]);
    expect(E.cuts.slip(q).move(-9)).toBe(-6);
    E.cuts.slide(q).move(1);
    expect([at(p), at(q), at(r)]).toEqual([
      [0, 5, 2],
      [5, 4, 0],
      [9, 3, 3],
    ]);
    void c;
  });
  it('stretches speed to fit, and works on magnetic tracks', () => {
    const t = track(true);
    const a = footage(t, 0);
    const b = footage(t, 0);
    E.cuts.stretch(a, 'end').move(4);
    expect([at(a), engine.block.getPlaybackSpeed(engine.block.getFill(a)!), at(b)[0]]).toEqual([
      [0, 8, 2],
      0.5,
      8,
    ]);
    E.cuts.ripple(a, 'end').move(-6);
    expect(at(b)[0]).toBe(2);
    E.cuts.slide(b); // no neighbor after it: must not throw
  });
  it('lifts, extracts, deletes with ripple and closes gaps', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    const c = footage(t, 8);
    E.cuts.lift({ start: 3, end: 5 });
    expect(E.cuts.clips(t).map((x) => at(x))).toEqual([
      [0, 3, 2],
      [5, 3, 3],
      [8, 4, 2],
    ]);
    E.cuts.closeGap(t, 4);
    expect(at(c)[0]).toBe(6);
    E.cuts.extract({ start: 1, end: 7 });
    expect(E.cuts.clips(t).map((x) => at(x))).toEqual([
      [0, 1, 2],
      [1, 3, 3],
    ]);
    E.cuts.rippleDelete([a]);
    expect(E.cuts.clips(t).map((x) => at(x)[0])).toEqual([0]);
    void b;
  });
  it('inserts and overwrites', () => {
    const t = track();
    const a = footage(t, 0);
    const m = footage(track(), 1);
    const fresh = () => {
      const x = footage(page, 0, 2, 0);
      return x;
    };
    E.cuts.put(fresh(), 1, 'insert');
    expect(E.cuts.clips(t).map((x) => at(x))).toEqual([
      [0, 1, 2],
      [1, 2, 0],
      [3, 3, 3],
    ]);
    expect(at(m)[0]).toBe(3);
    E.cuts.put(fresh(), 2, 'overwrite');
    expect(E.cuts.clips(t).map((x) => at(x))).toEqual([
      [0, 1, 2],
      [1, 1, 0],
      [2, 2, 0],
      [4, 2, 4],
    ]);
    void a;
  });
  it('trims to the playhead, finds cuts and freezes', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    expect([E.cuts.nextEdit(0), E.cuts.nextEdit(4), E.cuts.previousEdit(8)]).toEqual([4, 8, 4]);
    E.cuts.trimTo(1, 'head', []);
    expect([at(a), at(b)]).toEqual([
      [0, 3, 3],
      [3, 4, 2],
    ]);
    const held = E.cuts.freeze(a, 1, 2);
    expect([at(a), at(held).slice(0, 2), at(b)[0]]).toEqual([[0, 1, 3], [1, 2], 5]);
    const doc = compile(ev(), page);
    const clip = Object.values(doc.clips).find((c) => c.id.startsWith(`b${held}.`))!;
    expect(clip).toMatchObject({ speed: 0, trimStartUs: 4e6 });
  });
  it('detaches sound that stays linked', () => {
    const a = footage(track(), 1);
    const s = E.cuts.detachAudio(a);
    const B = engine.block;
    expect([
      ev().start(s),
      B.getDuration(s),
      B.getTrimOffset(s),
      B.isMuted(B.getFill(a)!),
      E.cuts.linked(a).sort(),
    ]).toEqual([1, 4, 2, true, [a, s].sort()]);
    E.cuts.unlink([s]);
    expect(E.cuts.linked(a)).toEqual([a]);
  });
});
describe('picture and sound', () => {
  const sound = (parent: number) => {
    const a = engine.block.create('audio', true);
    engine.block.setDuration(a, 2);
    engine.block.appendChild(parent, a);
    return a;
  };
  it('keeps them on separate tracks', () => {
    const v = track();
    const a = track();
    footage(v, 0);
    const s = sound(a);
    expect(() => engine.block.appendChild(v, s)).toThrow('video track');
    expect(() => footage(a, 0)).toThrow('audio track');
    expect([engine.block.trackKind(v), engine.block.trackKind(a), engine.block.trackKind(track())]).toEqual([
      'video',
      'audio',
      null,
    ]);
  });
  it('sorts out older files that mixed them', async () => {
    const v = track();
    const a = footage(v, 0);
    void a;
    const s = engine.block.create('audio', true);
    engine.block.setDuration(s, 2);
    engine.block.setTimeOffset(s, 1);
    const file = JSON.parse(await engine.scene.saveToString()) as {
      blocks: { id: number; type: string; children: number[]; parent: number | null }[];
    };
    void s;
    const t = file.blocks.find((b) => b.type === 'track')!;
    file.blocks.push({ ...structuredClone(engine.store.get(s)), parent: t.id } as never);
    t.children.push(s);
    await engine.scene.loadFromString(JSON.stringify(file));
    const kinds = new Edits(engine).cuts.tracks().map((x) => engine.block.trackKind(x));
    expect(kinds).toEqual(['video', 'audio']);
  });
  it('cuts linked clips together, and one alone when asked', () => {
    const t = track();
    const a = footage(t, 0);
    const s = E.cuts.detachAudio(a);
    const next = footage(t, 4);
    const both = () => [
      [ev().start(a), ev().end(a)],
      [ev().start(s), ev().end(s)],
    ];
    E.cuts.ripple(a, 'end').move(-1);
    expect([both(), ev().start(next)]).toEqual([
      [
        [0, 3],
        [0, 3],
      ],
      3,
    ]);
    E.cuts.slip(a).move(1);
    expect(engine.block.getTrimOffset(s)).toBe(3);
    E.cuts.roll(a, next, true).move(1);
    expect(both()).toEqual([
      [0, 4],
      [0, 3],
    ]);
    const [r] = E.cuts.cutAt(1);
    const rs = E.cuts.clips(E.cuts.trackOf(s)!)[1]!;
    expect(E.cuts.linked(r!).sort()).toEqual([r, rs].sort());
    expect(E.cuts.linked(a).sort()).toEqual([a, s].sort());
  });
  it('carries sound along when a magnetic track moves its picture', () => {
    const t = track(true);
    const a = footage(t, 0);
    const b = footage(t, 0);
    const s = E.cuts.detachAudio(b);
    engine.editor.addUndoStep();
    expect(ev().start(s)).toBe(4);
    engine.block.insertChild(t, b, 0);
    engine.editor.addUndoStep();
    expect(ev().start(s)).toBe(0);
    engine.editor.undo();
    expect(ev().start(s)).toBe(4);
    engine.block.destroy(a);
    engine.editor.addUndoStep();
    expect(ev().start(s)).toBe(0);
  });
});
describe('what the keyboard does', () => {
  it('selects everything up to a time, or from it, on one track or all', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    const c = footage(t, 8);
    const o = footage(track(), 1);
    expect(E.cuts.until(8).sort()).toEqual([a, b, o].sort());
    expect(E.cuts.until(8, t).sort()).toEqual([a, b].sort());
    expect(E.cuts.from(4, t).sort()).toEqual([b, c].sort());
    expect(E.cuts.until(5, t).sort()).toEqual([a, b].sort());
    expect(E.cuts.until(0)).toEqual([]);
  });
  it('moves the nearest edit: both sides of a cut, or one edge alone', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    expect(E.cuts.trimBy([], 3.5, 0.5)).toBeCloseTo(0.5);
    expect([at(a), at(b)]).toEqual([
      [0, 4.5, 2],
      [4.5, 3.5, 2.5],
    ]);
    expect(E.cuts.trimBy([], 4, 'playhead')).toBeCloseTo(-0.5);
    expect([at(a), at(b)]).toEqual([
      [0, 4, 2],
      [4, 4, 2],
    ]);
    E.cuts.trimBy([b], 7.5, -1);
    expect(at(b)).toEqual([4, 3, 2]);
    E.cuts.trimBy([a, b], 4, 0.5);
    expect([at(a), at(b)]).toEqual([
      [0, 4.5, 2],
      [4.5, 2.5, 2.5],
    ]);
    // Free edges stop at the neighbor.
    const c = footage(t, 9);
    E.cuts.trimBy([c], 9, -5);
    expect(at(c)[0]).toBe(7);
    expect(() => E.cuts.trimBy([], 0, 'playhead')).not.toThrow();
  });
  it('shows another part of the footage, stopping at the neighbors', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 6);
    E.cuts.showPart(b, 3, null);
    expect(at(b)).toEqual([7, 3, 3]);
    E.cuts.showPart(b, null, 5);
    expect(at(b)).toEqual([7, 2, 3]);
    E.cuts.showPart(a, null, 10);
    expect(at(a)).toEqual([0, 7, 2]);
  });
  it('changes speed and closes up or makes room when asked to', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    const c = footage(t, 9);
    E.retime(a, { speed: 2, ripple: true });
    expect([at(a).slice(0, 2), at(b)[0], at(c)[0]]).toEqual([[0, 2], 2, 7]);
    E.retime(a, { speed: 1, ripple: true });
    expect([at(a).slice(0, 2), at(b)[0], at(c)[0]]).toEqual([[0, 4], 4, 9]);
    E.retime(a, { speed: 2 });
    expect([at(a).slice(0, 2), at(b)[0]]).toEqual([[0, 2], 4]);
    E.retime(a, { reverse: true });
    expect(engine.block.isReversed(engine.block.getFill(a)!)).toBe(true);
    expect(() => E.retime(a, { speed: 0 })).toThrow(/above zero/);
  });
  it('pastes with room made for it', () => {
    const t = track();
    const a = footage(t, 0);
    const b = footage(t, 4);
    E.copy([a]);
    const [n] = E.pasteInsert(4);
    expect([at(n!)[0], at(b)[0]]).toEqual([4, 8]);
  });
});
describe('speed ramps', () => {
  it('maps time both ways', () => {
    const m = remapOf([key(1, 1), key(3, 3)], 1);
    expect([m.at(1), m.at(3), m.at(4), m.at(-1)].map((v) => Math.round(v * 1000) / 1000)).toEqual([
      1, 5, 8, -1,
    ]);
    for (const t of [-1, 0, 0.5, 1.7, 2.9, 6]) {
      expect(m.inverse(m.at(t))).toBeCloseTo(t, 4);
    }
    expect(remapOf([key(0, 1), key(1, 0)], 1).inverse(9)).toBe(Infinity);
  });
  it('splits a ramp without a jump and compiles pieces that follow it', () => {
    const B = engine.block;
    const a = footage(track(), 0, 4, 1, 20);
    const f = B.getFill(a)!;
    B.setTimedKeyframes(f, 'playback/speed', [key(0, 0.5), key(4, 2)]);
    const whole = ev().remap(f);
    const doc = compile(ev(), page);
    const parts = Object.values(doc.clips)
      .filter((c) => c.kind === 'video' && c.id !== 'root')
      .sort((x, y) => x.startUs - y.startUs) as any[];
    expect(parts.length).toBeGreaterThan(20);
    for (const p of parts) {
      expect(p.trimStartUs / 1e6).toBeCloseTo(1 + whole.at(p.startUs / 1e6), 4);
    }
    for (let i = 1; i < parts.length; i++) {
      expect(parts[i].startUs).toBe(parts[i - 1].startUs + parts[i - 1].durationUs);
    }
    const b = B.split(a, 1.5);
    expect(B.getTrimOffset(B.getFill(b)!)).toBeCloseTo(1 + whole.at(1.5), 4);
    expect(ev().remap(B.getFill(b)!).at(1)).toBeCloseTo(whole.at(2.5) - whole.at(1.5), 3);
  });
  it('ends the clip where a faster ramp runs out of footage', () => {
    const a = footage(track(), 0, 4, 2, 6);
    E.cuts.ramp(a, 'fast-middle');
    const f = engine.block.getFill(a)!;
    const d = engine.block.getDuration(a);
    expect(d).toBeLessThan(4);
    expect(ev().remap(f).at(d)).toBeCloseTo(4, 3);
  });
});
