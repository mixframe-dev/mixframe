import { describe, expect, it } from 'vitest';
import { row, shot, sound, track, world as plain } from './helpers/world';
const A = 'https://m.test/9.mp4';
describe('markers', () => {
  const world = plain;
  it('are changed, moved and removed, on the sequence and on a file', async () => {
    const {
      E: { markers: M },
      engine,
      C,
    } = await world();
    for (const uri of [undefined, A]) {
      expect(await C.run('marker.add', { name: 'b', time: 4, uri })).toBe(0);
      expect(await C.run('marker.add', { name: 'a', time: 2, color: 'red', note: ' Take 3 ', uri })).toBe(0);
      expect(M.list(uri)).toEqual([
        { name: 'a', time: 2, color: 'red', note: 'Take 3' },
        { name: 'b', time: 4 },
      ]);
      expect(M.update(0, { time: 5, duration: 1 }, uri)).toBe(1);
      expect(M.list(uri)[1]).toEqual({ name: 'a', time: 5, duration: 1, color: 'red', note: 'Take 3' });
      expect(M.update(1, { duration: 0, note: '', color: 'yellow' }, uri)).toBe(1);
      expect(M.list(uri)[1]).toEqual({ name: 'a', time: 5 });
      expect(M.near(4.2, 0.5, uri)).toBe(0);
      expect(M.near(3, 0.5, uri)).toBe(-1);
      M.remove(0, uri);
      expect(M.list(uri)).toHaveLength(1);
      expect(() => M.remove(4, uri)).toThrow(/no marker 4/);
    }
    M.set([{ name: 'z', time: 1 }], A);
    engine.editor.addUndoStep();
    engine.editor.undo();
    expect(M.list(A)[0]!.name).not.toBe('z');
  });
  it('on a file show on every clip that uses the moment, at its speed', async () => {
    const w = await world();
    const t = track(w);
    const a = shot(w, t, 0, 4, { trim: 2, total: 30 });
    const b = shot(w, t, 5, 4, { trim: 10, total: 30 });
    const uri = w.E.markers.uriOf(a)!;
    w.engine.asset.setAny(w.E.mediaOf(b)!, 'fill/video/fileURI', uri);
    w.E.markers.set(
      [
        { name: 'x', time: 3 },
        { name: 'y', time: 11, duration: 2 },
      ],
      uri,
    );
    expect(w.E.markers.onClip(a).map((m) => [m.index, m.at])).toEqual([[0, 1]]);
    expect(w.E.markers.onClip(b)).toMatchObject([{ index: 1, at: 1, length: 2 }]);
    w.E.setSpeed(b, 0.5);
    expect(w.E.markers.onClip(b)).toMatchObject([{ at: 2, length: 4 }]);
  });
  for (const format of ['otio', 'xml', 'edl'] as const) {
    it(`travel through ${format}`, async () => {
      const w = await world(25);
      const t = track(w);
      const a = shot(w, t, 0, 4, { trim: 2, total: 30 });
      const uri = w.E.markers.uriOf(a)!;
      w.E.markers.set([{ name: 'line', time: 1, color: 'red', note: 'Better take' }]);
      w.E.markers.set(
        [
          { name: 'on the shot', time: 3, duration: 1, note: 'Focus' },
          { name: 'unused', time: 20 },
        ],
        uri,
      );
      const { files } = await w.E.interchange.write({ format });
      w.E.markers.set([], uri);
      w.E.markers.set([]);
      await w.E.interchange.importTimeline({ name: 'x', text: files[0]!.text });
      expect(w.E.markers.list()).toEqual([
        {
          name: 'line',
          time: 1,
          ...(format === 'xml' ? {} : { color: 'red' }),
          ...(format === 'edl' ? {} : { note: 'Better take' }),
        },
      ]);
      if (format !== 'edl') {
        expect(
          w.E.markers
            .onClip(row(w, w.E.cuts.tracks()[0]!).length ? w.E.cuts.clips(w.E.cuts.tracks()[0]!)[0]! : 0)
            .map((m) => [m.marker, m.at]),
        ).toEqual([[{ name: 'on the shot', time: 3, duration: 1, note: 'Focus' }, 1]]);
      }
    });
  }
});
describe('putting part of a file where it was dropped', () => {
  const file = { uri: A, kind: 'video', length: 20, width: 1280, height: 720, sourceIn: 4, sourceOut: 7 };
  const world = async () => {
    const w = await plain();
    w.engine.runtime.probe = async () => ({ duration: 20, width: 1280, height: 720, hasAudio: true });
    return w;
  };
  it('replaces what is on the track it lands on, and nothing else', async () => {
    const w = await world();
    const t = track(w);
    const u = track(w);
    shot(w, t, 0, 10, { trim: 0, total: 30 });
    shot(w, u, 0, 10, { trim: 0, total: 30 });
    const was = row(w, u);
    const id = await w.C.run<number>('timeline.edit', { ...file, recordIn: 2, track: t });
    sound(w);
    expect(w.B.getParent(id)).toBe(t);
    expect(row(w, t)).toHaveLength(3);
    expect(row(w, u)).toEqual(was);
    expect([w.ev.start(id), w.ev.duration(id), w.B.getTrimOffset(w.E.mediaOf(id)!)]).toEqual([2, 3, 4]);
    const again = await w.C.run<number>('timeline.edit', { ...file, recordIn: 2, track: 0 });
    sound(w);
    expect([t, u]).not.toContain(w.B.getParent(again));
    expect(row(w, t)).toHaveLength(3);
  });
  it('makes room on insert', async () => {
    const w = await world();
    const t = track(w);
    shot(w, t, 0, 10, { trim: 0, total: 30 });
    await w.C.run('timeline.edit', { ...file, recordIn: 4, track: t, mode: 'insert' });
    sound(w);
    expect(w.E.cuts.clips(t).map((c) => [w.ev.start(c), w.ev.end(c)])).toEqual([
      [0, 4],
      [4, 7],
      [7, 13],
    ]);
  });
  it('takes only the picture or only the sound', async () => {
    const w = await world();
    const t = track(w);
    const p = await w.C.run<number>('timeline.edit', { ...file, recordIn: 0, take: 'picture', track: t });
    expect(w.B.isMuted(w.E.mediaOf(p)!)).toBe(true);
    expect(w.E.cuts.linked(p)).toEqual([p]);
    const s = await w.C.run<number>('timeline.edit', { ...file, recordIn: 1, take: 'sound' });
    sound(w);
    expect(w.B.getType(s)).toMatch(/audio$/);
    expect(w.B.trackKind(w.B.getParent(s)!)).toBe('audio');
    expect([w.ev.start(s), w.ev.duration(s), w.B.getTrimOffset(s)]).toEqual([1, 3, 4]);
    const lane = w.B.getParent(s)!;
    const both = await w.C.run<number>('timeline.edit', {
      ...file,
      recordIn: 1,
      take: 'both',
      track: t,
      soundTrack: lane,
    });
    sound(w);
    const [, a] = w.E.cuts.linked(both).sort((x) => (x === both ? -1 : 1));
    expect(w.B.getParent(a!)).toBe(lane);
    expect(w.ev.start(a!)).toBe(1);
  });
});
