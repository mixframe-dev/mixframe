import { describe, expect, it } from 'vitest';
import { type VoiceSpec, voiceSrc, withVoices } from '../../src/render/audio/voice';
import { at, r3, shot, sound, track, world } from './helpers/world';

const RATE = 48000;
/** A file whose samples come from a formula, read in uneven chunks like a decoder's. */
const file = (seconds: number, f: (t: number) => number) => async () => ({
  async *chunksFrom(us: number) {
    const size = 1024;
    for (let i = Math.floor(((us / 1e6) * RATE) / size); i * size < seconds * RATE; i++) {
      const n = Math.min(size, Math.round(seconds * RATE) - i * size);
      const d = Float32Array.from({ length: n }, (_, k) => f((i * size + k) / RATE));
      yield {
        timestampUs: Math.round((i * size * 1e6) / RATE),
        durationUs: (n * 1e6) / RATE,
        native: {
          sampleRate: RATE,
          numberOfChannels: 1,
          length: n,
          duration: n / RATE,
          getChannelData: () => d,
        } as never,
      };
    }
  },
  dispose() {},
});
const spec = (o: Partial<VoiceSpec>): VoiceSpec => ({
  uri: 'x',
  total: 10,
  trim: 0,
  span: null,
  reversed: false,
  pitch: false,
  speed: 1,
  keys: null,
  length: 3,
  ...o,
});
async function play(
  o: Partial<VoiceSpec>,
  f: (t: number) => number,
  from = 0,
): Promise<{ at: number; d: Float32Array }> {
  const s = spec(o);
  const src = (await withVoices(file(s.total, f) as never, (c) => ({ d: c[0]! }))('v', voiceSrc(s)))!;
  const parts: Float32Array[] = [];
  let first = -1;
  for await (const c of src.chunksFrom(from * 1e6)) {
    if (first < 0) {
      first = c.timestampUs / 1e6;
    }
    parts.push((c.native as unknown as { d: Float32Array }).d);
  }
  const d = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let k = 0;
  for (const p of parts) {
    d.set(p, k);
    k += p.length;
  }
  return { at: first, d };
}
/** Crossings a second, halved: the pitch of a plain tone. */
const pitch = (d: Float32Array): number => {
  let n = 0;
  for (let i = 1; i < d.length; i++) {
    if (d[i - 1]! < 0 && d[i]! >= 0) {
      n++;
    }
  }
  return (n * RATE) / d.length;
};
const power = (d: Float32Array): number => Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length);
const tone = (hz: number) => (t: number) => Math.sin(Math.PI * 2 * hz * t) * 0.5;

describe('sound worked out while playing', () => {
  it('keeps pitch at any speed, and loudness', async () => {
    for (const speed of [0.5, 0.8, 1.5, 2, 3]) {
      const { d } = await play({ pitch: true, speed }, tone(220));
      const mid = d.subarray(RATE / 2, RATE * 2.5);
      expect(Math.abs(pitch(mid) - 220), String(speed)).toBeLessThan(3);
      expect(power(mid)).toBeCloseTo(0.5 / Math.SQRT2, 1);
    }
  });
  it('goes through the file at the right speed', async () => {
    const { d } = await play({ pitch: true, speed: 2, length: 4 }, (t) => (t % 1 < 0.1 ? tone(400)(t) : 0));
    for (const s of [0, 1, 2, 3, 4, 5, 6]) {
      const c = (s + 0.05) / 2;
      const near = d.subarray(Math.max(0, Math.round((c - 0.02) * RATE)), Math.round((c + 0.02) * RATE));
      const far = d.subarray(Math.round((c + 0.2) * RATE), Math.round((c + 0.24) * RATE));
      expect(power(near), `at ${s}`).toBeGreaterThan(0.15);
      expect(power(far)).toBeLessThan(0.02);
    }
  });
  it('has no clicks where pieces meet', async () => {
    const { d } = await play({ pitch: true, speed: 1.37 }, tone(110));
    let most = 0;
    for (let i = RATE / 4; i < d.length - RATE / 4; i++) {
      most = Math.max(most, Math.abs(d[i]! - d[i - 1]!));
    }
    expect(most).toBeLessThan(((0.5 * Math.PI * 2 * 110) / RATE) * 1.6);
  });
  it('plays backwards from the end, sample for sample', async () => {
    const f = (t: number): number => t / 10;
    const { d } = await play({ reversed: true, trim: 2, length: 3 }, f);
    for (const t of [0.1, 1, 2.5]) {
      expect(d[Math.round(t * RATE)]).toBeCloseTo((10 - 2 - t) / 10, 3);
    }
    const fast = (await play({ reversed: true, speed: 2, length: 3 }, f)).d;
    expect(fast[RATE]).toBeCloseTo(0.8, 3);
  });
  it('starts anywhere, and repeats', async () => {
    const { at: a, d } = await play({ reversed: true, length: 3 }, (t) => t / 10, 1.3);
    expect(a).toBeLessThanOrEqual(1.3);
    expect(d[0]).toBeCloseTo((10 - a) / 10, 3);
    const loop = (await play({ span: 1, length: 3, reversed: true }, (t) => t / 10)).d;
    expect(loop[Math.round(1.5 * RATE)]).toBeCloseTo(loop[Math.round(0.5 * RATE)]!, 3);
  });
});

describe('playing backwards', () => {
  it('keeps showing the same part, and every cut stays true', async () => {
    const w = await world();
    const { B, E, ev, engine } = w;
    const t = track(w);
    const c = shot(w, t, 0, 4, { trim: 10, total: 60 });
    const m = E.mediaOf(c)!;
    engine.editor.addUndoStep();
    E.reverse(c);
    engine.editor.addUndoStep();
    expect([ev.sourceAt(m, 0), ev.sourceAt(m, 4)].map(r3)).toEqual([14, 10]);
    expect(ev.sourceRange(m, 0, 4)).toEqual({ from: 10, to: 14 });
    const right = B.split(c, 1);
    expect(
      [ev.sourceAt(m, 1), ev.sourceAt(E.mediaOf(right)!, 0), ev.sourceAt(E.mediaOf(right)!, 3)].map(r3),
    ).toEqual([13, 13, 10]);
    E.reverse(right, false);
    expect(ev.sourceAt(E.mediaOf(right)!, 0)).toBeCloseTo(10);
    engine.editor.addUndoStep();
    sound(w);
    engine.editor.undo();
    engine.editor.undo();
    expect(at(w, c)).toEqual([0, 4, 10]);
    E.setSpeed(c, 2);
    expect(B.isKeepPitch(m)).toBe(true);
    E.reverse(c);
    expect(ev.sourceAt(m, 0)).toBeCloseTo(14);
    expect(ev.sourceAt(m, 1)).toBeCloseTo(12);
  });
  it('turns linked sound around too, and moves footage markers', async () => {
    const { B, E, ...w } = await world();
    const all = { B, E, ...w };
    const v = track(all);
    const a = track(all);
    const c = shot(all, v, 0, 4, { trim: 10 });
    const s = shot(all, a, 0, 4, { trim: 10, audio: true });
    E.cuts.link([c, s]);
    E.markers.add({ name: 'x', time: 11 }, E.markers.uriOf(c)!);
    expect(E.markers.onClip(c)[0]!.at).toBeCloseTo(1);
    E.reverse(c);
    expect(B.isReversed(s)).toBe(true);
    expect(E.markers.onClip(c)[0]!.at).toBeCloseTo(3);
  });
});
