/** Thousands of random edits. After every one the timeline must still make sense, and undo must lead back to the start exactly. */
import { describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import { diff, applyPatch } from '../../src/scene/document/patch';
import { dice, plain, row, shot, sound, track, type World, world } from './helpers/world';

const RUNS = Number(process.env.FUZZ ?? 60);
const STEPS = 40;
type Dice = ReturnType<typeof dice>;
const TRANSITIONS = ['cross-fade', 'fade-to-black', 'fade-to-white', 'push', 'slide', 'wipe', 'cross-zoom'];
async function filled(d: Dice): Promise<World> {
  const w = await world(d.pick([24, 25, 29.97, 30, 60]));
  w.engine.runtime.probe = async () => ({ duration: 20, width: 1280, height: 720, hasAudio: true });
  for (let t = d.int(1, 3); t--;) {
    const on = track(w, d.n() < 0.3);
    let at = 0;
    for (let i = d.int(1, 5); i--;) {
      at += d.n() < 0.4 ? d.int(1, 3) * 0.5 : 0;
      const len = d.int(2, 12) * 0.5;
      shot(w, on, at, len, { trim: d.int(0, 10) * 0.5, total: 30, uri: `https://m.test/${d.int(1, 3)}.mp4` });
      at += len;
    }
  }
  for (let t = d.int(0, 2); t--;) {
    const on = track(w);
    let at = d.int(0, 4) * 0.5;
    for (let i = d.int(1, 3); i--;) {
      const len = d.int(4, 16) * 0.5;
      shot(w, on, at, len, { trim: 1, total: 30, audio: true });
      at += len + d.int(0, 2);
    }
  }
  w.engine.editor.addUndoStep();
  w.engine.store.clearHistory();
  return w;
}
/** One random edit, the way a person or an agent makes them: some are impossible, and must say so instead of doing harm. */
async function step(w: World, d: Dice): Promise<string> {
  const { E, B, ev } = w;
  const tracks = E.cuts.tracks();
  const clips = tracks.flatMap((t) => E.cuts.clips(t));
  if (!clips.length) {
    await w.C.run('clip.text', { text: 'x', start: 0, duration: 2 });
    return 'clip.text';
  }
  const c = d.pick(clips);
  const few = [...new Set([c, ...Array.from({ length: d.int(0, 2) }, () => d.pick(clips))])];
  const q = (a: number, b: number): number => d.int(a * 4, b * 4) / 4;
  const mid = ev.start(c) + ev.duration(c) * d.n();
  const end = B.getDuration(w.page);
  const [id, p] = d.pick<() => [string, Record<string, unknown>]>([
    () => ['clip.move', { clip: c, start: q(0, 20), ...(d.n() < 0.5 ? { track: d.pick(tracks) } : {}) }],
    () => ['clip.trim', { clip: c, start: Math.max(0, ev.start(c) + q(-2, 2)) }],
    () => ['clip.trim', { clip: c, end: Math.max(0, ev.end(c) + q(-2, 2)) }],
    () => ['clip.split', { clip: c, at: mid }],
    () => ['clip.duplicate', { clips: few }],
    () => ['clip.delete', { clips: [c] }],
    () => ['clip.ripple-delete', { clips: few }],
    () => ['clip.ripple', { clip: c, edge: d.pick(['start', 'end']), by: q(-3, 3) }],
    () => ['clip.roll', { clip: c, by: q(-3, 3) }],
    () => ['clip.slip', { clip: c, by: q(-5, 5) }],
    () => ['clip.slide', { clip: c, by: q(-3, 3) }],
    () => ['clip.stretch', { clip: c, duration: q(1, 8) }],
    () => ['clip.speed', { clip: c, speed: d.pick([0.25, 0.5, 1, 1.5, 2, 4]) }],
    () => [
      'clip.speed-ramp',
      { clip: c, shape: d.pick(['slow-middle', 'fast-middle', 'ease-in', 'ease-out', 'pulse']) },
    ],
    () => ['clip.freeze', { clip: c, at: mid, duration: q(0.5, 3) }],
    () => ['timeline.cut-all', { at: q(0, 15) }],
    () => ['timeline.insert-gap', { at: q(0, 15), duration: q(0.5, 2) }],
    () => ['clip.transition', { clip: c, transition: d.pick(TRANSITIONS), duration: q(0.25, 1.5) }],
    () => ['clip.transition', { clip: c }],
    () => [
      'clip.transition',
      {
        clip: c,
        at: d.pick(['start', 'end']),
        ...(d.n() < 0.8 ? { transition: d.pick(TRANSITIONS), duration: q(0.25, 3) } : {}),
      },
    ],
    () => ['clip.link', { clips: few }],
    () => ['clip.unlink', { clips: [c] }],
    () => ['clip.detach-audio', { clips: [c] }],
    () => ['clip.nest', { clips: few }],
    () => ['clip.unnest', { clip: c }],
    () => ['clip.group', { clips: few }],
    () => ['clip.ungroup', { clip: c }],
    () => ['timeline.close-gap', { track: d.pick(tracks), at: q(0, 15) }],
    () => [
      'clip.keyframes',
      {
        clip: c,
        property: 'opacity',
        keyframes: [
          { time: 0, value: 0 },
          { time: q(0.25, 3), value: 1 },
        ],
      },
    ],
    () => ['clip.animate', { clip: c, slot: d.pick(['in', 'out']), animation: 'fade', duration: 0.5 }],
    () => [
      'timeline.edit',
      {
        uri: 'https://m.test/9.mp4',
        kind: 'video',
        sourceIn: q(0, 8),
        sourceOut: q(9, 12),
        recordIn: q(0, 15),
        length: 20,
        width: 1280,
        height: 720,
        mode: d.pick(['insert', 'overwrite']),
        take: d.pick(['both', 'picture', 'sound']),
        track: d.pick([0, ...tracks]),
        ...(d.n() < 0.5 ? { soundTrack: d.pick([0, ...tracks]) } : {}),
      },
    ],
    () => [
      'clip.media',
      {
        uri: 'https://m.test/9.mp4',
        kind: 'video',
        start: q(0, 15),
        duration: q(1, 4),
        length: 20,
        width: 1280,
        height: 720,
        mode: d.pick(['insert', 'overwrite']),
      },
    ],
    () => ['clip.adjustment', { start: q(0, 10) }],
    () => ['frame.resize', { width: d.pick([1080, 1920]), height: d.pick([1080, 1920]) }],
    () => ['timeline.ripple-all', { on: d.n() < 0.5 }],
    () => ['clip.text', { text: 'T', start: q(0, 10) }],
    () => ['marker.add', { name: 'm', time: q(0, 10) }],
    () => ['timeline.trim-head', {}],
    () => ['timeline.trim-tail', {}],
    () => {
      E.cuts.range = { start: q(0, Math.max(1, end / 2)), end: q(end / 2, Math.max(2, end)) };
      return [d.pick(['timeline.lift', 'timeline.extract']), {}];
    },
  ])();
  if (id.startsWith('timeline.trim')) {
    w.B.setPlaybackTime(w.page, mid);
  }
  const was = JSON.stringify(plain(w.engine.store.state));
  try {
    await w.C.run(id, p);
  } catch (e) {
    const why = (e as Error).message;
    expect(why, `${id} ${JSON.stringify(p)}`).not.toMatch(
      /undefined|Cannot read|is not a function|does not exist/,
    );
    expect(JSON.stringify(plain(w.engine.store.state)), `${id} failed (“${why}”) but changed something`).toBe(
      was,
    );
    return `${id} (no: ${why})`;
  }
  return `${id} ${JSON.stringify(p)}`;
}
describe('random editing', () => {
  it(`stays sound through ${RUNS} sessions of ${STEPS} edits, and undoes to the start`, async () => {
    const seeds = process.env.SEED
      ? [Number(process.env.SEED)]
      : Array.from({ length: RUNS }, (_, i) => i + 1);
    const wrong = new Map<string, string>();
    for (const seed of seeds) {
      const d = dice(seed);
      const w = await filled(d);
      const log: string[] = [];
      const states: string[] = [JSON.stringify(plain(w.engine.store.committed))];
      try {
        sound(w, 'at the start');
        for (let i = 0; i < STEPS; i++) {
          log.push(await step(w, d));
          sound(w);
          w.engine.editor.addUndoStep();
          const now = JSON.stringify(plain(w.engine.store.committed));
          if (now !== states[states.length - 1]) {
            states.push(now);
          }
        }
        for (let i = states.length - 1; i > 0; i--) {
          w.engine.editor.undo();
          if (JSON.stringify(plain(w.engine.store.committed)) !== states[i - 1]) {
            throw new Error(`undo ${states.length - i} did not go back`);
          }
        }
        for (let i = 1; i < states.length; i++) {
          w.engine.editor.redo();
          if (JSON.stringify(plain(w.engine.store.committed)) !== states[i]) {
            throw new Error(`redo ${i} did not come forward`);
          }
        }
        // What is saved is what was there, and it opens again as the same thing.
        const other = await CreativeEngine.init();
        await other.scene.loadFromString(await w.engine.scene.saveToString());
        expect(await other.scene.saveToString()).toBe(await w.engine.scene.saveToString());
      } catch (e) {
        const m = (e as Error).message.replace(/\u001b\[\d+m/g, '');
        const last = log[log.length - 1] ?? 'start';
        const key =
          last.split(' ')[0]! +
          (m.match(
            /(overlap|plays|lasts|starts at|mixes|points at|parent|bad clip|undo|redo|changed something|is NaN|is Infinity|order|two places|missing|not to match)/,
          )?.[0] ?? m.slice(0, 60));
        if (!wrong.has(key)) {
          wrong.set(
            key,
            `seed ${seed}, step ${log.length}: ${last}\n    ${((e as { actual?: unknown }).actual ? [m.split('\n')[0]!.slice(0, 160), JSON.stringify((e as { actual?: unknown }).actual).slice(0, 200)] : [m.slice(0, 160)]).slice(0, 5).join('\n    ')}\n    before: ${log.slice(-4, -1).join(' | ')}`,
          );
        }
      }
    }
    expect([...wrong.values()].join('\n'), `${wrong.size} kinds of trouble`).toBe('');
  }, 240000);
  it('describes any change as a patch that gives the same document', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const d = dice(seed + 500);
      const w = await filled(d);
      for (let i = 0; i < 12; i++) {
        const before = w.engine.store.committed;
        await step(w, d);
        w.engine.editor.addUndoStep();
        const after = w.engine.store.committed;
        const p = diff(before, after);
        expect(plain(p ? applyPatch(before, JSON.parse(JSON.stringify(p))) : before)).toEqual(plain(after));
      }
    }
  }, 120000);
});
describe('random timelines through other formats', () => {
  for (const format of ['otio', 'xml'] as const) {
    it(`come back from ${format} with every clip in place`, async () => {
      const wrong: string[] = [];
      for (let seed = 1; seed <= RUNS; seed++) {
        const d = dice(seed + 9000);
        const w = await filled(d);
        const { B, E } = w;
        for (const t of E.cuts.tracks()) {
          for (const c of E.cuts.clips(t)) {
            if (d.n() < 0.2) {
              E.setSpeed(c, d.pick([0.5, 2]));
            }
          }
        }
        for (const t of E.cuts.tracks()) {
          if (B.trackKind(t) === 'video') {
            for (const c of E.cuts.clips(t)) {
              if (d.n() < 0.3) {
                try {
                  await w.C.run('clip.transition', { clip: c, transition: 'cross-fade', duration: 0.5 });
                } catch {
                  /* Nothing follows it. */
                }
              }
            }
          }
        }
        const fps = B.getFloat(w.engine.scene.get()!, 'scene/frameRate');
        const was = E.cuts.tracks().map((t) => row(w, t));
        const { files } = await E.interchange.write({ format });
        const o = await world(fps);
        await o.E.interchange.importTimeline({ name: 'x', text: files[0]!.text });
        sound(o, `seed ${seed}`);
        const now = o.E.cuts.tracks().map((t) => row(o, t));
        const near =
          now.length === was.length &&
          was.every(
            (t, i) =>
              t.length === now[i]!.length &&
              t.every((c, j) => c.every((v, k) => Math.abs(v - now[i]![j]![k]!) < 2.1 / fps)),
          );
        if (!near) {
          wrong.push(`seed ${seed}\n  was ${JSON.stringify(was)}\n  now ${JSON.stringify(now)}`);
        }
      }
      expect(wrong.slice(0, 4).join('\n'), `${wrong.length} of ${RUNS}`).toBe('');
    }, 120000);
  }
});
