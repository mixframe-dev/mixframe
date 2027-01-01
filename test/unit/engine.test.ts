import { beforeEach, describe, expect, it } from 'vitest';
import { CreativeEngine, NotSupportedError } from '../../src/engine.entry';
import { compile } from '../../src/render/compile';
import { transitionAt } from '../../src/render/motion';
import { outlineOf, strokePieces } from '../../src/render/shapes';
import { Edits } from '../../src/scene/edits';

let engine: CreativeEngine;
let page: number;
const key = (time: number, value: number, easing: object = { type: 'Preset', preset: 'Linear' }) => ({
  time,
  value: { type: 'Float' as const, value },
  easing: easing as never,
});
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
});
const ev = () => engine.runtime.evaluator;
function track(auto = true) {
  const t = engine.block.create('track', true);
  engine.block.setBool(t, 'track/automaticallyManageBlockOffsets', auto);
  engine.block.appendChild(page, t);
  return t;
}
function clip(parent: number, duration = 4, start = 0) {
  const B = engine.block;
  const id = B.create('graphic', true);
  B.setShape(id, B.createShape('rect', true));
  B.setFill(id, B.createFill('color', true));
  B.setSize(id, 200, 100);
  B.setDuration(id, duration);
  B.setTimeOffset(id, start);
  B.appendChild(parent, id);
  return id;
}
/** A clip whose footage we describe instead of loading. */
function footage(
  parent: number,
  o: { total?: number; trim?: number; duration?: number; start?: number } = {},
) {
  const B = engine.block;
  const id = clip(parent, o.duration ?? 4, o.start ?? 0);
  const f = B.createFill('video', true);
  B.setString(f, 'fill/video/fileURI', 'a.mp4');
  B.setDouble(f, 'fill/video/totalDuration', o.total ?? 10);
  B.setTrimOffset(f, o.trim ?? 0);
  B.setTrimLength(f, o.duration ?? 4);
  B.setFill(id, f);
  B.setDuration(id, o.duration ?? 4);
  return id;
}

describe('history', () => {
  it('undoes to the last step and redoes', () => {
    const B = engine.block;
    const id = clip(page);
    engine.editor.addUndoStep();
    B.setOpacity(id, 0.5);
    B.setRotation(id, 1);
    engine.editor.addUndoStep();
    engine.editor.undo();
    expect([B.getOpacity(id), B.getRotation(id)]).toEqual([1, 0]);
    engine.editor.redo();
    expect(B.getOpacity(id)).toBe(0.5);
    engine.editor.undo();
    engine.editor.undo();
    expect(B.isValid(id)).toBe(false);
  });
  it('destroys attachments with their block', () => {
    const B = engine.block;
    const id = clip(page);
    const fill = B.getFill(id)!;
    const shape = B.getShape(id)!;
    B.destroy(id);
    expect([B.isValid(fill), B.isValid(shape)]).toEqual([false, false]);
  });
});
describe('time', () => {
  it('plays a managed track back to back, minus transitions', () => {
    const B = engine.block;
    const t = track();
    const a = clip(t);
    const b = clip(t);
    expect(ev().start(b)).toBe(4);
    const x = B.createTransition('cross-fade', true);
    B.setDuration(x, 1);
    B.setTransition(a, x);
    expect([ev().start(b), B.getDuration(page)]).toEqual([3, 7]);
  });
  it('interpolates keyframes with their easing', () => {
    const B = engine.block;
    const id = clip(page);
    B.setTimedKeyframes(id, 'position/x', [key(0, 0), key(1, 100, { type: 'Hold' }), key(2, 300)]);
    const at = (t: number) => ev().num(id, 'position/x', t);
    expect([at(0.5), at(1.9), at(2), at(9)]).toEqual([50, 100, 300, 300]);
  });
  it('splits footage without a jump, keyframes included', () => {
    const B = engine.block;
    const a = footage(track(), { trim: 1 });
    B.setTimedKeyframes(a, 'opacity', [key(0, 0), key(4, 1)]);
    const b = B.split(a, 1.5);
    expect([B.getDuration(a), B.getDuration(b), B.getTrimOffset(B.getFill(b)!)]).toEqual([1.5, 2.5, 2.5]);
    expect(ev().num(a, 'opacity', 1.5)).toBeCloseTo(0.375);
    expect(ev().num(b, 'opacity', 0)).toBeCloseTo(0.375);
  });
});
describe('edits', () => {
  it('trims the head and leaves keyframes on the same pictures', () => {
    const B = engine.block;
    const E = new Edits(engine);
    const a = footage(track(false), { start: 2, trim: 1 });
    B.setTimedKeyframes(a, 'opacity', [key(1, 0), key(2, 1)]);
    E.trimStart(E.capture(a), 0.5);
    expect([
      B.getTimeOffset(a),
      B.getDuration(a),
      B.getTrimOffset(B.getFill(a)!),
      B.getTimedKeyframes(a, 'opacity')[0]!.time,
    ]).toEqual([2.5, 3.5, 1.5, 0.5]);
    E.trimStart(E.capture(a), -9);
    expect(B.getTrimOffset(B.getFill(a)!)).toBe(0);
  });
  it('makes room for a transition out of spare footage, then by closing up', () => {
    const B = engine.block;
    const E = new Edits(engine);
    const overlap = (a: number, b: number) => ev().end(a) - ev().start(b);
    const t = track(false);
    const a = footage(t);
    const b = footage(t, { start: 4, trim: 2 });
    E.transition(a, 'cross-fade');
    expect(overlap(a, b)).toBeCloseTo(0.5);
    expect(ev().end(b)).toBeCloseTo(8);
    const u = track(false);
    const c = footage(u, { total: 4 });
    const d = footage(u, { start: 4, total: 4 });
    E.transition(c, 'push');
    expect(overlap(c, d)).toBeCloseTo(0.6);
    expect(B.getDuration(d)).toBe(4);
  });
  it('writes a keyframe at the playhead once a property is animated', () => {
    const B = engine.block;
    const E = new Edits(engine);
    const id = clip(track());
    E.set(id, 'opacity', 0.2);
    expect(B.getTimedKeyframes(id, 'opacity')).toHaveLength(0);
    E.toggleKey(id, 'opacity');
    B.setPlaybackTime(page, 1);
    E.set(id, 'opacity', 0.8);
    expect(B.getTimedKeyframes(id, 'opacity').map((k) => k.time)).toEqual([0, 1]);
  });
});
describe('groups', () => {
  it('keeps children where they are when grouping and ungrouping', () => {
    const B = engine.block;
    const a = clip(page);
    const b = clip(page);
    B.setPosition(a, 100, 100);
    B.setPosition(b, 500, 300);
    B.setRotation(b, 0.4);
    const where = () => [a, b].flatMap((i) => ev().worldMatrix(i, 0)).map((v) => Math.round(v * 1000) / 1000);
    const before = where();
    const g = B.group([a, b]);
    expect(where()).toEqual(before);
    B.setRotation(g, 0.7);
    const turned = where();
    B.ungroup(g);
    expect(where()).toEqual(turned);
  });
});
describe('media timeline', () => {
  it('applies track mute, volume, speed and loops', () => {
    const B = engine.block;
    const t = track();
    const a = footage(t, { total: 2, duration: 2 });
    const f = B.getFill(a)!;
    B.setLooping(f, true);
    B.setVolume(f, 0.5);
    B.setPlaybackSpeed(f, 2);
    B.setDuration(a, 5);
    let clips = Object.values(compile(ev(), page).clips).filter((c) => c.kind === 'video') as {
      volume?: number;
      durationUs: number;
      speed?: number;
    }[];
    expect(clips.map((c) => c.durationUs)).toEqual([1e6, 1e6, 1e6, 1e6, 1e6]);
    expect(clips[0]).toMatchObject({ volume: 0.5, speed: 2 });
    B.setMuted(t, true);
    clips = Object.values(compile(ev(), page).clips).filter((c) => c.kind === 'video') as typeof clips;
    expect(clips[0]!.volume).toBe(0);
  });
});
describe('drawing', () => {
  it('trims and dashes strokes by length', () => {
    const B = engine.block;
    const o = outlineOf(ev(), B.createShape('line', true), 0, 100, 10);
    expect(strokePieces(o, { start: 0.25, end: 0.75, offset: 0 }, null)).toEqual([
      [
        [25, 5],
        [75, 5],
      ],
    ]);
    expect(strokePieces(o, null, [10, 10])).toHaveLength(5);
  });
  it('hides one side of a dip at the middle', () => {
    const t = engine.block.createTransition('fade-to-black', true);
    const f = { width: 10, height: 10 };
    expect([
      transitionAt(ev(), t, 'out', 0.6, f).hidden,
      transitionAt(ev(), t, 'in', 0.6, f).hidden,
      transitionAt(ev(), t, 'in', 0.5, f).cover!.alpha,
    ]).toEqual([true, false, 1]);
  });
});
describe('scene files', () => {
  it('round-trips and rejects anything else', async () => {
    const B = engine.block;
    const a = footage(track());
    const g = clip(page);
    B.setMatte(a, g, 'Luma');
    B.setTimedKeyframes(a, 'opacity', [key(0, 0)]);
    engine.variable.setString('who', 'Ada');
    const saved = await engine.scene.saveToString();
    const other = await CreativeEngine.init();
    await other.scene.loadFromString(saved);
    const id = other.block.findByType('graphic').find((i) => other.block.getMatte(i))!;
    expect(other.block.getMatte(id)!.mode).toBe('Luma');
    expect(other.block.getTimedKeyframes(id, 'opacity')).toHaveLength(1);
    expect(other.variable.getString('who')).toBe('Ada');
    await expect(other.scene.loadFromString('{"a":1}')).rejects.toThrow();
    expect(other.scene.getCurrentPage()).not.toBeNull();
  });
});
it('says so when something is not available', () => {
  expect(() =>
    (engine.block as unknown as { createCutoutFromBlocks(): void }).createCutoutFromBlocks(),
  ).toThrow(NotSupportedError);
  expect(() => engine.block.setOpacity(99999, 1)).toThrow();
});
