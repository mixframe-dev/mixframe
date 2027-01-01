import { describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import { nextVersion } from '../../src/scene/timeline/sequences';
import { row, shot, sound, track, world } from './helpers/world';
const two = async () => {
  const w = await world();
  const t = track(w);
  const a = shot(w, t, 0, 4, { trim: 1, total: 30 });
  const b = shot(w, t, 4, 4, { trim: 1, total: 30 });
  w.engine.editor.addUndoStep();
  return { w, t, a, b, S: w.E.sequences };
};
describe('sequences', () => {
  it('names revisions the way people do', () => {
    expect(nextVersion('Cut', [])).toBe('Cut v2');
    expect(nextVersion('Cut v2', ['Cut', 'Cut v2', 'cut V3'])).toBe('Cut v4');
  });
  it('a copy can change without touching the original', async () => {
    const { w, t, S } = await two();
    const was = row(w, t);
    const main = S.ids()[0]!;
    await w.C.run('sequence.rename', { name: 'Trailer' });
    const copy = await w.C.run<number>('sequence.duplicate');
    expect(S.list().map((s) => [s.name, s.open, s.main, s.clips])).toEqual([
      ['Trailer', false, true, 2],
      ['Trailer v2', true, false, 2],
    ]);
    expect(w.E.page()).toBe(copy);
    const c = w.E.cuts.clips(w.E.cuts.tracks()[0]!)[0]!;
    await w.C.run('clip.ripple-delete', { clips: [c] });
    sound(w);
    expect(S.list().map((s) => s.clips)).toEqual([2, 1]);
    expect(row(w, t)).toEqual(was);
    S.open(main);
    expect(w.E.cuts.tracks()).toEqual([t]);
  });
  it('linked clips in a copy are linked to each other only', async () => {
    const { w, a, b, S } = await two();
    await w.C.run('clip.link', { clips: [a, b] });
    await w.C.run('sequence.duplicate');
    const [x, y] = w.E.cuts.clips(w.E.cuts.tracks()[0]!);
    expect(w.E.cuts.linked(x!).sort()).toEqual([x, y].sort());
    expect(w.E.cuts.linked(a).sort()).toEqual([a, b].sort());
  });
  it('markers, playhead and in and out belong to one', async () => {
    const { w, S } = await two();
    const main = S.ids()[0]!;
    await w.C.run('marker.add', { name: 'one', time: 1 });
    w.E.cuts.range = { start: 1, end: 2 };
    w.B.setPlaybackTime(main, 3);
    const next = await w.C.run<number>('sequence.create', { name: 'Empty' });
    expect(w.engine.scene.getMarkers()).toEqual([]);
    expect(w.E.cuts.range).toBeNull();
    expect(w.E.now()).toBe(0);
    await w.C.run('marker.add', { name: 'two', time: 5 });
    S.open(main);
    expect(w.engine.scene.getMarkers()).toEqual([{ name: 'one', time: 1 }]);
    expect(w.E.now()).toBe(3);
    S.open(next);
    expect(w.engine.scene.getMarkers()).toEqual([{ name: 'two', time: 5 }]);
  });
  it('are saved and opened again', async () => {
    const { w, S } = await two();
    await w.C.run('sequence.duplicate', { name: 'B' });
    await w.C.run('marker.add', { name: 'm', time: 2 });
    const text = await w.engine.scene.saveToString();
    const o = await CreativeEngine.init();
    await o.scene.loadFromString(text);
    expect(o.scene.getPages()).toHaveLength(2);
    expect(await o.scene.saveToString()).toBe(text);
    expect(o.scene.getMarkers()).toEqual([]);
    o.scene.setCurrentPages([o.scene.getPages()[1]!]);
    expect(o.scene.getMarkers()).toEqual([{ name: 'm', time: 2 }]);
    expect(S.ids()).toHaveLength(2);
  });
  it('markers of older projects stay with the main one', async () => {
    const { w } = await two();
    const d = JSON.parse(await w.engine.scene.saveToString());
    d.markers = [{ name: 'old', time: 1 }];
    const o = await CreativeEngine.init();
    await o.scene.loadFromString(JSON.stringify(d));
    expect(o.scene.getMarkers()).toEqual([{ name: 'old', time: 1 }]);
  });
  it('deleting one is undone whole, and the last one stays', async () => {
    const { w, S } = await two();
    const copy = await w.C.run<number>('sequence.duplicate');
    await w.C.run('marker.add', { time: 1 });
    const was = await w.engine.scene.saveToString();
    await w.C.run('sequence.delete');
    expect(S.ids()).toHaveLength(1);
    expect(w.engine.store.state.markers).toHaveLength(0);
    await expect(w.C.run('sequence.delete')).rejects.toThrow(/at least one/);
    w.engine.editor.undo();
    expect(await w.engine.scene.saveToString()).toBe(was);
    expect(S.ids()).toContain(copy);
  });
  it('go into each other as nested copies, without the original moving', async () => {
    const { w, t, S } = await two();
    const main = S.ids()[0]!;
    const was = row(w, t);
    await w.C.run('sequence.create', { name: 'Reel', width: 1080, height: 1920 });
    const g = await w.C.run<number>('sequence.insert', { sequence: main, start: 2 });
    w.engine.editor.addUndoStep();
    sound(w);
    expect(w.E.isNest(g)).toBe(true);
    expect([w.ev.start(g), w.ev.duration(g)]).toEqual([2, 8]);
    expect(w.B.getFloat(g, 'transform/scale/x')).toBeCloseTo(1080 / w.B.getWidth(main), 4);
    expect(row(w, t)).toEqual(was);
    await expect(w.C.run('sequence.insert', { sequence: S.ids()[1]! })).rejects.toThrow(/inside itself/);
  });
  it('reordering picks the main one and keeps the open one open', async () => {
    const { w, S } = await two();
    const copy = await w.C.run<number>('sequence.duplicate');
    const main = S.ids()[0]!;
    S.open(main);
    await w.C.run('sequence.move', { sequence: copy, index: 0 });
    expect(S.ids()).toEqual([copy, main]);
    expect(w.E.page()).toBe(main);
    expect(S.list()[1]!.name).toBe('Sequence 1');
  });
  it('a timeline from another editor can come in as a new one', async () => {
    const { w, t, S } = await two();
    const was = row(w, t);
    const { files } = await w.E.interchange.write({ format: 'otio' });
    await w.E.interchange.importTimeline({ name: 'x', text: files[0]!.text }, { mode: 'sequence' });
    sound(w);
    expect(S.list().map((s) => s.clips)).toEqual([2, 2]);
    expect(row(w, t)).toEqual(was);
    expect(S.list()[1]!.open).toBe(true);
  });
});
