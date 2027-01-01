import { describe, expect, it } from 'vitest';
import { threePoint } from '../../src/scene/timeline/three-point';
import { oversOf, loudestSteps, STEP } from '../../src/render/audio/peaks';
import { dbAt, faderAt, split } from '../../src/media/audio/meter-scale';
import { row, shot, sound, track, world } from './helpers/world';
const L = 20;
const now = 7;
describe('three points', () => {
  it('uses the playhead when the timeline has no marks', () =>
    expect(threePoint({ sourceIn: 2, sourceOut: 5, sourceLength: L, now })).toEqual({
      from: 2,
      duration: 3,
      at: 7,
      short: 0,
    }));
  it('source in and out with timeline in', () =>
    expect(threePoint({ sourceIn: 2, sourceOut: 5, sourceLength: L, recordIn: 10, now })).toMatchObject({
      from: 2,
      duration: 3,
      at: 10,
    }));
  it('backtimes from a timeline out', () =>
    expect(threePoint({ sourceIn: 2, sourceOut: 5, sourceLength: L, recordOut: 10, now })).toMatchObject({
      from: 2,
      duration: 3,
      at: 7,
    }));
  it('fills a marked stretch from the source in', () =>
    expect(threePoint({ sourceIn: 2, sourceLength: L, recordIn: 10, recordOut: 14, now })).toMatchObject({
      from: 2,
      duration: 4,
      at: 10,
    }));
  it('fills a marked stretch backwards from the source out', () =>
    expect(threePoint({ sourceOut: 9, sourceLength: L, recordIn: 10, recordOut: 14, now })).toMatchObject({
      from: 5,
      duration: 4,
      at: 10,
    }));
  it('says how much is missing when the source is too short', () => {
    expect(threePoint({ sourceIn: 18, sourceLength: L, recordIn: 10, recordOut: 14, now })).toEqual({
      from: 18,
      duration: 2,
      at: 10,
      short: 2,
    });
    expect(threePoint({ sourceOut: 1, sourceLength: L, recordIn: 10, recordOut: 14, now })).toEqual({
      from: 0,
      duration: 1,
      at: 13,
      short: 3,
    });
  });
  it('does not start before zero', () =>
    expect(threePoint({ sourceIn: 2, sourceOut: 8, sourceLength: L, recordOut: 4, now })).toMatchObject({
      from: 4,
      duration: 4,
      at: 0,
    }));
  it('edits the timeline, as one step', async () => {
    const w = await world();
    const t = track(w);
    shot(w, t, 0, 10, { trim: 0, total: 30 });
    w.engine.editor.addUndoStep();
    w.engine.store.clearHistory();
    const was = row(w, t);
    w.engine.editor.setSetting('timeline/separateAudio', false);
    w.E.cuts.range = { start: 3, end: 5 };
    const id = await w.C.run<number>('timeline.edit', {
      uri: 'https://m.test/s.mp4',
      kind: 'video',
      name: 'New',
      sourceIn: 4,
      length: 20,
      width: 1280,
      height: 720,
      mode: 'overwrite',
    });
    sound(w);
    expect([w.ev.start(id), w.ev.duration(id), w.B.getTrimOffset(w.E.mediaOf(id)!)]).toEqual([3, 2, 4]);
    expect(w.B.getName(id)).toBe('New');
    expect(w.E.cuts.range).toBeNull();
    expect(row(w, t)).toHaveLength(3);
    w.engine.editor.undo();
    expect(row(w, t)).toEqual(was);
  });
  it('keeps a side open until it is marked', async () => {
    const w = await world();
    const t = track(w);
    shot(w, t, 0, 10, { trim: 0, total: 30 });
    const at = async (s: number, id: string) => {
      w.B.setPlaybackTime(w.page, s);
      await w.C.run(id);
      return w.E.cuts.range;
    };
    expect(await at(3, 'timeline.mark-in')).toEqual({ start: 3, end: 10, open: 'end' });
    expect(await at(6, 'timeline.mark-out')).toEqual({ start: 3, end: 6 });
    expect(await at(2, 'timeline.mark-out')).toEqual({ start: 0, end: 2, open: 'start' });
  });
});
describe('levels', () => {
  it('find what is over full scale and join what is close', () => {
    const s = new Float32Array(48000 * 4).fill(0.5);
    s[48000] = 1.4;
    s[48000 + 4800] = -1.2;
    s[48000 * 3] = 1;
    const over = oversOf(1, loudestSteps([s], 48000));
    expect(over).toHaveLength(2);
    expect(over[0]!.start).toBeCloseTo(1, 1);
    expect(over[0]!.over).toBeCloseTo(2.92, 1);
    expect(over[1]!.start).toBeCloseTo(3, 1);
    expect(1 / STEP).toBe(0.02);
  });
  it('fader positions go both ways', () => {
    for (const db of [-50, -20, -6, 0, 6, 12]) {
      expect(dbAt(faderAt(db))).toBeCloseTo(db, 5);
    }
    expect(faderAt(0)).toBeGreaterThan(0.7);
    expect(split(-Infinity)).toEqual({ volume: 0, gain: 0 });
    expect(split(6)).toEqual({ volume: 1, gain: 6 });
  });
});
