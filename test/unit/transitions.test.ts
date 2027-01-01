import { describe, expect, it } from 'vitest';
import { shot, sound, track, world } from './helpers/world';

describe('cuts and transitions', () => {
  it('ends a transition that is cut through, and leaves the others', async () => {
    const w = await world();
    const t = track(w);
    const a = shot(w, t, 0, 4, { trim: 2, total: 30 });
    const b = shot(w, t, 4, 4, { trim: 2, total: 30 });
    const c = shot(w, t, 8, 4, { trim: 2, total: 30 });
    w.E.transition(a, 'cross-fade');
    w.E.transition(b, 'cross-fade');
    w.engine.editor.addUndoStep();
    sound(w);
    w.E.cuts.cutAt((w.ev.start(b) + w.ev.end(a)) / 2, [t]);
    w.engine.editor.addUndoStep();
    sound(w);
    expect(w.B.getTransition(a)).toBeNull();
    expect(w.E.cuts.clips(t).filter((x) => w.B.getTransition(x) !== null)).toHaveLength(1);
    expect(w.B.isValid(c)).toBe(true);
  });
  it('never lets transitions fill a whole clip', async () => {
    const w = await world();
    const t = track(w);
    const a = shot(w, t, 0, 4, { trim: 2, total: 30 });
    const b = shot(w, t, 4, 1, { trim: 2, total: 30 });
    shot(w, t, 5, 4, { trim: 2, total: 30 });
    for (const x of [a, b]) {
      w.E.transition(x, 'cross-fade');
      w.E.setTransitionDuration(x, 3);
    }
    w.engine.editor.addUndoStep();
    sound(w);
    expect(w.B.getDuration(w.B.getTransition(a)!) + w.B.getDuration(w.B.getTransition(b)!)).toBeLessThan(
      w.ev.duration(b),
    );
  });
});

describe('transitions on one clip', () => {
  const one = async () => {
    const w = await world();
    const t = track(w);
    const a = shot(w, t, 2, 4, { trim: 2, total: 30 });
    w.engine.editor.addUndoStep();
    return { w, t, a };
  };
  it('go on either end, with a length that fits', async () => {
    const { w, a } = await one();
    await w.C.run('clip.transition', { clip: a, transition: 'cross-fade', at: 'start', duration: 1 });
    await w.C.run('clip.transition', { clip: a, transition: 'wipe', at: 'end', duration: 9 });
    sound(w);
    expect(w.E.edges(a)).toEqual({ head: 1, tail: 3 });
    expect([w.ev.start(a), w.ev.duration(a)]).toEqual([2, 4]);
    await w.C.run('clip.transition', { clip: a, at: 'start' });
    expect(w.E.edges(a)).toEqual({ head: 0, tail: 3 });
    w.engine.editor.undo();
    expect(w.E.edges(a).head).toBe(1);
  });
  it('shrink with the clip, and stay with their own half when it is split', async () => {
    const { w, a } = await one();
    w.E.edge(a, 'head', 'cross-fade', 1);
    w.E.edge(a, 'tail', 'cross-fade', 1);
    const b = w.B.split(a, 2);
    sound(w);
    expect([w.E.edges(a), w.E.edges(b)]).toEqual([
      { head: 1, tail: 0 },
      { head: 0, tail: 1 },
    ]);
    w.B.setDuration(a, 0.5);
    expect(w.E.edges(a).head).toBe(0.5);
  });
  it('become one shared transition where clips touch', async () => {
    const { w, t, a } = await one();
    const b = shot(w, t, 6, 4, { trim: 2, total: 30 });
    w.E.edge(b, 'head', 'cross-fade', 1);
    w.E.place(b, 'head', 'wipe');
    sound(w);
    expect(w.B.getTransition(a)).not.toBeNull();
    expect(w.E.edges(b).head).toBe(0);
    expect(w.E.previous(b)).toBe(a);
  });
  it('are fades on sound', async () => {
    const w = await world();
    const t = track(w);
    const a = shot(w, t, 0, 4, { trim: 0, total: 30, audio: true });
    w.E.place(a, 'tail', 'cross-fade');
    expect(w.E.edges(a)).toEqual({ head: 0, tail: 1 });
  });
  it('survive saving, and the trip through other editors', async () => {
    const { w, a } = await one();
    w.E.edge(a, 'head', 'fade-to-black', 1);
    w.E.edge(a, 'tail', 'cross-fade', 0.5);
    for (const format of ['otio', 'xml'] as const) {
      const { files } = await w.E.interchange.write({ format });
      const o = await world(30);
      await o.E.interchange.importTimeline({ name: 'x', text: files[0]!.text });
      const c = o.E.cuts.clips(o.E.cuts.tracks()[0]!)[0]!;
      const e = o.E.edges(c);
      expect(e.head, format).toBeCloseTo(1, 1);
      expect(e.tail, format).toBeCloseTo(0.5, 1);
      expect(o.B.getType(o.B.getEdgeTransition(c, 'head')!)).toContain('fade-to-black');
    }
  });
});
