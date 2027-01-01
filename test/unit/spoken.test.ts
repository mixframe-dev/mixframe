import { describe, expect, it } from 'vitest';
import { dice, r3, shot, sound, track, world, type World } from './helpers/world';

const V = 'https://m.test/v.mp4';
const S = 'https://m.test/s.wav';
/** One word every half second: the times in the file say which word it is. */
const talk = (text: string, from = 0, each = 0.5) => ({
  language: 'en',
  words: text.split(' ').map((t, i) => ({ text: t, start: from + i * each, end: from + (i + 0.9) * each })),
});
const SAY = 'one two three four five six seven eight nine ten eleven twelve';
const lines = (w: World): [string, number, number][] => {
  const t = w.E.spoken.track();
  return t === null
    ? []
    : w.E.captions.list(t).map((c) => [w.B.getString(c, 'text/text'), r3(w.ev.start(c)), r3(w.ev.end(c))]);
};
const step = (w: World): void => {
  w.engine.editor.addUndoStep();
  sound(w);
};
const calm = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
async function scene() {
  const w = await world();
  const t = track(w);
  const clip = shot(w, t, 0, 6);
  step(w);
  w.E.spoken.put(V, talk(SAY));
  w.E.spoken.show(true, { rules: { words: 3 } });
  step(w);
  return { ...w, w, t, clip };
}

describe('captions that follow the sound', () => {
  it('shows the words of what is on the timeline, at their time', async () => {
    const { w } = await scene();
    expect(lines(w).map((l) => l[0])).toEqual([
      'one two three',
      'four five six',
      'seven eight nine',
      'ten eleven twelve',
    ]);
    expect(lines(w)[1]).toEqual(['four five six', 1.5, 3]);
    const c = w.E.captions.list(w.E.spoken.track()!)[1]!;
    expect(w.B.getTextTimings(c).map((t) => r3(t.start))).toEqual([0, 0.5, 1]);
    expect(w.B.getDuration(w.page)).toBe(6);
  });
  it('moves, trims, cuts, speeds up and ripples along with it', async () => {
    const { w, clip, t } = await scene();
    w.E.startAt(clip, 10);
    step(w);
    expect(lines(w)[0]).toEqual(['one two three', 10, 11.5]);
    const m = w.E.mediaOf(clip)!;
    w.B.setTrimOffset(m, 2);
    w.B.setDuration(clip, 2);
    step(w);
    expect(lines(w)).toEqual([
      ['five six seven', 10, 11.5],
      ['eight', 11.5, 12],
    ]);
    w.B.setTrimOffset(m, 0);
    w.B.setDuration(clip, 6);
    w.E.startAt(clip, 0);
    step(w);
    w.E.setSpeed(clip, 2);
    step(w);
    expect(lines(w)[1]).toEqual(['four five six', 0.75, 1.5]);
    w.E.setSpeed(clip, 1);
    step(w);
    w.B.setDuration(clip, 6);
    step(w);
    const right = w.B.split(clip, 3);
    step(w);
    w.B.destroy(clip);
    w.E.startAt(right, 0);
    step(w);
    expect(lines(w)).toEqual([
      ['seven eight nine', 0, 1.5],
      ['ten eleven twelve', 1.5, 3],
    ]);
    w.B.destroy(right);
    step(w);
    expect(lines(w)).toEqual([]);
    void t;
  });
  it('is one step to undo, together with the cut', async () => {
    const { w, clip } = await scene();
    const before = lines(w);
    const n = w.engine.store.steps;
    w.E.startAt(clip, 4);
    step(w);
    expect(w.engine.store.steps).toBe(n + 1);
    w.engine.editor.undo();
    await calm();
    expect(lines(w)).toEqual(before);
    expect(w.engine.store.dirty).toBe(false);
    expect(w.engine.editor.canRedo()).toBe(true);
    w.engine.editor.redo();
    await calm();
    expect(lines(w)[0]![1]).toBe(4);
  });
  it('cuts a correction with more words than were heard where the cursor is', async () => {
    const { w } = await scene();
    const K = w.E.captions;
    const T = w.E.spoken.track()!;
    const c = (i: number): number => K.list(T)[i]!;
    w.B.replaceText(c(0), 'These here are all really mine');
    step(w);
    expect(lines(w)[0]).toEqual(['These here are all really mine', 0, 1.5]);
    K.split(c(0), { letter: 11 });
    step(w);
    expect(
      lines(w)
        .slice(0, 3)
        .map((l) => l[0]),
    ).toEqual(['These here', 'are all really mine', 'four five six']);
    expect(lines(w)[1]![1]).toBeGreaterThan(0.4);
    K.merge(c(1));
    step(w);
    expect(lines(w)[0]![0]).toBe('These here are all really mine');
    for (const letter of [6, 15, 19, 26]) {
      K.split(c(0), { letter });
      step(w);
      expect(
        lines(w)
          .slice(0, 2)
          .map((l) => l[0])
          .join('|'),
      ).toBe(
        `${'These here are all really mine'.slice(0, letter - 1)}|${'These here are all really mine'.slice(letter)}`,
      );
      K.merge(c(1));
      step(w);
    }
  });
  it('keeps words that arrive later out of the undo steps', async () => {
    const w = await world();
    const t = track(w);
    const a = shot(w, t, 0, 6);
    step(w);
    w.E.spoken.show(true, { rules: { words: 3 } });
    step(w);
    expect(lines(w)).toEqual([]);
    w.E.startAt(a, 1);
    step(w);
    const n = w.engine.store.steps;
    w.E.spoken.put(V, talk(SAY));
    expect(lines(w)).toHaveLength(4);
    expect(w.engine.store.steps).toBe(n);
    w.engine.editor.undo();
    await calm();
    expect(w.E.spoken.has(V)).toBe(true);
    expect(lines(w)[0]).toEqual(['one two three', 0, 1.5]);
    // In the middle of an edit they wait for it.
    w.E.startAt(a, 2);
    w.E.spoken.put(S, talk('hello'));
    expect(w.engine.store.dirty).toBe(true);
    expect(w.E.spoken.has(S)).toBe(true);
    step(w);
    await calm();
    expect(w.engine.store.committed.blocks[w.engine.scene.get()!]!.meta[`spoken:${S}`]).toContain('hello');
  });
  it('keeps corrections with the file, wherever it is used', async () => {
    const { w, t } = await scene();
    const T = w.E.spoken.track()!;
    const c = (): number => w.E.captions.list(T)[0]!;
    shot(w, t, 20, 3);
    step(w);
    expect(lines(w)[4]).toEqual(['one two three', 20, 21.5]);
    w.E.captions.text(c(), 'One too three');
    step(w);
    expect(lines(w)[4]![0]).toBe('One too three');
    expect(w.E.spoken.fixes(V)).toEqual({ 0: 'One', 1: 'too' });
    w.E.captions.text(c(), 'One too many three');
    step(w);
    expect(lines(w)[0]![0]).toBe('One too many three');
    expect(w.B.getTextTimings(c())).toHaveLength(4);
    w.E.captions.text(c(), 'One three');
    step(w);
    expect(lines(w)[0]![0].startsWith('One three')).toBe(true);
    expect(w.E.spoken.text(V)).toContain('One three four');
    w.engine.editor.undo();
    w.engine.editor.undo();
    w.engine.editor.undo();
    await calm();
    expect(w.E.spoken.fixes(V)).toEqual({});
    expect(lines(w)[0]![0]).toBe('one two three');
  });
  it('tells a deleted caption from one whose sound went away', async () => {
    const { w, clip } = await scene();
    const T = w.E.spoken.track()!;
    w.B.destroy(w.E.captions.list(T)[1]!);
    step(w);
    expect(lines(w).map((l) => l[0])).toEqual(['one two three', 'seven eight nine', 'ten eleven twelve']);
    w.engine.editor.undo();
    await calm();
    expect(lines(w)).toHaveLength(4);
    w.B.setDuration(clip, 1.5);
    step(w);
    expect(lines(w)).toHaveLength(1);
    w.B.setDuration(clip, 6);
    step(w);
    expect(lines(w)).toHaveLength(4);
    expect(w.E.spoken.fixes(V)).toEqual({});
  });
  it('is broken and joined by hand, and cannot be timed by hand', async () => {
    const { w } = await scene();
    const K = w.E.captions;
    const T = w.E.spoken.track()!;
    const c = (i: number): number => K.list(T)[i]!;
    K.split(c(0), { letter: 4 });
    step(w);
    expect(
      lines(w)
        .slice(0, 2)
        .map((l) => l[0]),
    ).toEqual(['one', 'two three']);
    K.merge(c(1));
    step(w);
    expect(lines(w)[0]![0]).toBe('one two three');
    expect(() => K.retime(c(0), 0, 1)).toThrow(/follow the sound/);
    expect(() => K.insert(8)).toThrow(/follow the sound/);
    K.regroup(T, { words: 1 });
    step(w);
    expect(lines(w)).toHaveLength(12);
    w.E.startAt(c(3), 5);
    step(w);
    expect(lines(w)[3]![1]).toBe(1.5);
    w.E.spoken.unlink(T);
    step(w);
    K.retime(c(0), 0.1, 0.3);
    step(w);
    expect(lines(w)).toEqual([]);
    expect(K.cues(T)[0]).toMatchObject({ start: 0.1, text: 'one' });
  });
  it('hears only what can be heard, and each word once', async () => {
    const { w, clip } = await scene();
    const a = track(w);
    const s = shot(w, a, 0, 6, { audio: true, uri: V });
    step(w);
    expect(lines(w)).toHaveLength(4);
    w.B.setMuted(w.E.mediaOf(clip)!, true);
    step(w);
    expect(lines(w)).toHaveLength(4);
    w.B.setMuted(a, true);
    step(w);
    expect(lines(w)).toHaveLength(0);
    w.B.setMuted(a, false);
    w.E.spoken.leave(s, true);
    step(w);
    expect(lines(w)).toHaveLength(0);
    w.E.spoken.leave(s, false);
    step(w);
    expect(lines(w)).toHaveLength(4);
    // A second microphone with nearly the same words.
    const b = track(w);
    shot(w, b, 0, 6, { audio: true, uri: S });
    w.E.spoken.put(S, talk(SAY, 0.05));
    step(w);
    expect(lines(w)).toHaveLength(4);
  });
  it('gives two people talking at once a line each', async () => {
    const { w } = await scene();
    const b = track(w);
    shot(w, b, 0, 6, { audio: true, uri: S });
    w.E.spoken.put(S, talk('No, wait!', 0.6));
    step(w);
    expect(lines(w)[0]![0]).toBe('– one two three\n– No, wait!');
    const c = w.E.captions.list(w.E.spoken.track()!)[0]!;
    w.E.captions.text(c, '– one two three\n– No, stop!');
    step(w);
    expect(w.E.spoken.fixes(S)).toEqual({ 1: 'stop!' });
    expect(lines(w)[0]![0]).toBe('– one two three\n– No, stop!');
  });
  it('is switched on and off, exported either way, and keeps a look through edits', async () => {
    const { w, clip } = await scene();
    const T = w.E.spoken.track()!;
    w.E.captions.style('punch', T);
    const c = w.E.captions.list(T)[0]!;
    w.B.setFloat(c, 'text/fontSize', 200);
    step(w);
    w.E.startAt(clip, 3);
    step(w);
    expect(w.B.getFloat(w.E.captions.list(T)[0]!, 'text/fontSize')).toBe(200);
    expect(w.E.captions.styleOf(T)).toBe('punch');
    w.E.spoken.show(false);
    step(w);
    expect(w.B.isVisible(T)).toBe(false);
    expect(w.E.spoken.shown()).toBe(false);
    expect(w.E.spoken.cues()).toHaveLength(4);
    w.E.spoken.show(true);
    step(w);
    expect(w.E.spoken.track()).toBe(T);
    expect(w.E.captions.write(T, 'srt')).toContain('one two three');
    const other = await world();
    await other.engine.scene.loadFromString(await w.engine.scene.saveToString());
    expect(lines(other)).toEqual(lines(w));
    other.engine.editor.addUndoStep();
    expect(lines(other)).toEqual(lines(w));
  });
  it('holds through a hundred random edits', async () => {
    const { w, t } = await scene();
    const d = dice(7);
    const a = track(w);
    shot(w, t, 10, 5, { trim: 1 });
    shot(w, a, 2, 4, { audio: true, uri: S });
    w.E.spoken.put(S, talk(SAY, 0.3));
    step(w);
    for (let i = 0; i < 100; i++) {
      const clips = [...w.E.cuts.clips(t), ...w.E.cuts.clips(a)];
      const c = d.pick(clips);
      const k = d.int(0, 6);
      try {
        if (k === 0) {
          w.E.startAt(c, 30 + i * 8);
        } else if (k === 1) {
          const s = w.B.split(c, w.ev.duration(c) / 2);
          w.E.startAt(s, 1000 + i * 8);
        } else if (k === 2 && clips.length > 3) {
          w.B.destroy(c);
        } else if (k === 3) {
          w.B.setMuted(w.E.mediaOf(c)!, d.n() > 0.5);
        } else if (k === 4) {
          const l = w.E.captions.list(w.E.spoken.track()!);
          if (l.length) {
            w.E.captions.text(d.pick(l), 'fixed words here');
          }
        } else if (k === 5) {
          w.engine.editor.undo();
        } else {
          w.engine.editor.redo();
        }
      } catch {
        /* No room for it. */
      }
      w.engine.editor.addUndoStep();
      await Promise.resolve();
      await Promise.resolve();
      sound(w, `step ${i}`);
      const T = w.E.spoken.track();
      if (T !== null) {
        expect(w.E.captions.cues(T).map((x) => [x.text, r3(x.start)])).toEqual(
          w.E.spoken.cues().map((x) => [x.text, r3(x.start)]),
        );
      }
    }
  });
});
