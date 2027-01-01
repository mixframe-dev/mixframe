import { beforeEach, describe, expect, it } from 'vitest';
import { duckCurve, duckingOf, presenceOf, RATE, roleOf } from '../../src/scene/sound/ducking';
import { LoudnessMeter } from '../../src/media/audio/loudness';
import { CreativeEngine } from '../../src/engine.entry';
import { Edits } from '../../src/scene/edits';
import { compile } from '../../src/render/compile';

const S = { attack: 0.12, hold: 0.15, release: 0.4, lookahead: 0.12 };
/** Peaks of a sound with [from, to, level in dB] stretches. */
const talk = (length: number, ...spans: [number, number, number?][]) =>
  Float32Array.from({ length: length * RATE }, (_, i) => {
    const s = spans.find(([a, b]) => i / RATE >= a && i / RATE < b);
    return s ? 10 ** ((s[2] ?? -10) / 20) : 0;
  });
const db = (v: number) => 20 * Math.log10(v);
describe('ducking', () => {
  const under = (key: Float32Array, amount = 12) =>
    duckCurve(
      presenceOf(key).presence.map((v) => v * amount),
      S,
    );
  it('is down in time for a word, up again in every gap, and never jumps', () => {
    const c = under(talk(10, [2, 3], [3.8, 4.5]));
    expect(c.at(1.7)).toBe(1);
    expect(db(c.at(2.02))).toBeCloseTo(-12, 0);
    expect(db(c.at(2.6))).toBeCloseTo(-12, 1);
    expect(db(c.at(3.6))).toBeGreaterThan(-1);
    expect(db(c.at(4.2))).toBeCloseTo(-12, 1);
    expect(c.at(5.3)).toBe(1);
    for (let i = 1; i < c.values.length; i++) {
      expect(Math.abs(db(c.values[i]!) - db(c.values[i - 1]!))).toBeLessThan(2.5);
    }
  });
  it('stays down between syllables', () => {
    expect(db(under(talk(4, [1, 1.3], [1.4, 1.8])).at(1.35))).toBeCloseTo(-12, 1);
  });
  it('goes down as far as the sound is loud: quiet words dip less than loud ones', () => {
    const c = under(talk(8, [1, 3, -10], [4, 5, -20], [6, 7, -26]));
    const [loud, soft, softer] = [2, 4.5, 6.5].map((t) => -db(c.at(t))) as [number, number, number];
    expect(loud).toBeCloseTo(12, 1);
    expect(soft).toBeGreaterThan(6);
    expect(soft).toBeLessThan(10);
    expect(softer).toBeGreaterThan(1);
    expect(softer).toBeLessThan(soft - 2);
  });
  it('does not care how loud the file is, only how the words stand out in it', () => {
    const a = under(talk(4, [1, 2, -10]));
    const b = under(talk(4, [1, 2, -30]));
    expect(db(b.at(1.5))).toBeCloseTo(db(a.at(1.5)), 1);
  });
  it('ignores room tone', () => {
    const c = under(talk(6, [0, 2, -45], [2, 3, -10], [3, 6, -45]));
    expect(c.at(0.5)).toBe(1);
    expect(c.at(4.5)).toBe(1);
  });
  it('keeps the whole shape in a few points', () => {
    const c = under(
      talk(
        60,
        ...Array.from({ length: 25 }, (_, i): [number, number, number] => [
          i * 2,
          i * 2 + 0.9,
          -10 - (i % 4) * 4,
        ]),
      ),
    );
    expect(c.bends.length).toBeLessThan(c.values.length / 3);
    const line = (t: number) => {
      const i = Math.max(
        1,
        c.bends.findIndex((b) => b >= t),
      );
      const a = c.bends[i - 1]!;
      const b = c.bends[i]!;
      return c.at(a) + (c.at(b) - c.at(a)) * ((t - a) / (b - a));
    };
    for (let t = 0.01; t < 59; t += 0.13) {
      expect(Math.abs(db(line(t)) - db(c.at(t)))).toBeLessThan(0.5);
    }
  });
});
let engine: CreativeEngine;
let page: number;
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
});
function sound(name: string, start: number, duration: number) {
  const B = engine.block;
  const t = B.create('track', true);
  const a = B.create('audio', true);
  B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
  B.setName(t, name);
  B.appendChild(page, t);
  B.setString(a, 'audio/fileURI', `${name}.wav`);
  B.setDouble(a, 'audio/totalDuration', 60);
  B.setTrimLength(a, duration);
  B.setDuration(a, duration);
  B.setTimeOffset(a, start);
  B.appendChild(t, a);
  return [t, a] as const;
}
describe('ducking a mix', () => {
  const levels = (uri: string) =>
    uri === 'Voice.wav'
      ? talk(60, [1, 3])
      : uri === 'Hit.wav'
        ? talk(60, [0, 0.5, -6])
        : uri === 'Quiet.wav'
          ? talk(60, [0, 60, -30])
          : talk(60, [0, 60, -14]);
  const curve = (id: number) => duckingOf(engine.runtime.evaluator, page, levels).get(id);
  const at = (id: number, t: number) => db(curve(id)?.at(t) ?? 1);
  const edits = () => new Edits(engine);
  it('makes just enough room for dialogue, follows it when it moves, and writes no keyframes', () => {
    const B = engine.block;
    const ev = engine.runtime.evaluator;
    const [voice, line] = sound('Voice', 5, 4);
    const [music, song] = sound('Music', 0, 20);
    const [other, bed] = sound('Quiet', 0, 20);
    expect([roleOf(ev, voice), roleOf(ev, music), roleOf(ev, other)]).toEqual(['Dialogue', 'Music', null]);
    // Speech at -10 over music at -14: down 8, so the speech is 12 dB above it. A bed at -30 is out of the way already.
    expect(at(song, 7)).toBeCloseTo(-8, 1);
    expect(at(song, 2)).toBe(0);
    expect(at(song, 8.8)).toBeCloseTo(0, 1);
    expect(at(bed, 7)).toBeCloseTo(-3, 1);
    B.setTimeOffset(line, 10);
    expect(at(song, 7)).toBe(0);
    expect(at(song, 12)).toBeCloseTo(-8, 1);
    const clip = Object.values(compile(ev, page, undefined, duckingOf(ev, page, levels)).clips).find((c) =>
      c.id.startsWith(`b${song}.`),
    ) as any;
    const heard = (t: number) =>
      clip.animations.volume.reduce((a: any, k: any) =>
        Math.abs(k.timeUs - t * 1e6) < Math.abs(a.timeUs - t * 1e6) ? k : a,
      ).value;
    expect(db(heard(12))).toBeCloseTo(-8, 1);
    expect(heard(5)).toBe(1);
    expect(B.getAnimatedProperties(song)).toEqual([]);
    B.setFloat(line, 'sound/gain', 6);
    expect(at(song, 12), 'louder speech needs less').toBeCloseTo(-3, 1);
    B.setFloat(line, 'sound/gain', 0);
    B.setBool(other, 'duck/enabled', false);
    expect(curve(bed)).toBeUndefined();
    B.setFloat(music, 'duck/amount', 20);
    expect(at(song, 12)).toBeCloseTo(-20, 1);
    B.setMuted(voice, true);
    expect(curve(song)).toBeUndefined();
    B.setMuted(voice, false);
    B.setBool(page, 'duck/enabled', false);
    expect(curve(song)).toBeUndefined();
  });
  it('is set clip by clip: which duck, by how much, and which others duck under', () => {
    const B = engine.block;
    const E = edits();
    const [track, one] = sound('Music', 0, 10);
    const two = B.duplicate(one);
    const [, line] = sound('Voice', 0, 20);
    const [, hit] = sound('Hit', 14, 2);
    B.appendChild(track, two);
    B.setTimeOffset(two, 10);
    B.setTimeOffset(line, 1);
    expect(at(one, 3)).toBeCloseTo(-8, 1);
    E.duck([one], { mode: 'Off' });
    expect(curve(one)).toBeUndefined();
    expect(E.ducking(one)!.mode).toBe('Off');
    expect(E.ducking(two)!.mode).toBe('Duck');
    E.duck([one], { mode: 'Duck', amount: 5 });
    expect(at(one, 3)).toBeCloseTo(-5, 1);
    expect(B.getEnum(one, 'duck/mode'), 'back to what its track does').toBe('Auto');
    E.duck([one], { amount: 0 });
    expect(at(one, 3)).toBeCloseTo(-8, 1);
    // A sound effect can lead too.
    expect(curve(two)).toBeUndefined();
    E.duck([hit], { mode: 'Lead' });
    expect(at(two, 14.3)).toBeLessThan(-3);
    expect(at(two, 13)).toBe(0);
    expect(at(two, 15.5)).toBeCloseTo(0, 1);
    expect(curve(hit)).toBeUndefined();
    // Dialogue that shouldn't push anything down.
    E.duck([line], { mode: 'Off' });
    expect(curve(one)).toBeUndefined();
  });
  it('asks for every file it needs at once, so an export has them all', () => {
    sound('Voice', 1, 3);
    sound('Music', 0, 9);
    const asked = new Set<string>();
    duckingOf(engine.runtime.evaluator, page, (u) => {
      asked.add(u);
      return null;
    });
    expect([...asked].sort()).toEqual(['Music.wav', 'Voice.wav']);
  });
  it('reads the part of the file that plays, at the speed it plays', () => {
    const B = engine.block;
    const [, line] = sound('Voice', 0, 4);
    const [, song] = sound('Music', 0, 20);
    B.setTrimOffset(line, 1);
    expect(at(song, 1)).toBeCloseTo(-8, 1);
    expect(at(song, 2.8)).toBeCloseTo(0, 1);
    B.setTrimOffset(line, 0);
    B.setPlaybackSpeed(line, 2);
    expect(at(song, 0.8)).toBeCloseTo(-8, 1);
    expect(at(song, 2.3)).toBeCloseTo(0, 1);
  });
  it('plays only the solo tracks', () => {
    const [, a] = sound('One', 0, 5);
    const [two, b] = sound('Two', 0, 5);
    engine.block.setBool(two, 'playback/solo', true);
    const doc = compile(engine.runtime.evaluator, page);
    const v = (id: number) => (doc.clips[`b${id}.0`] as any).volume;
    expect([v(a), v(b)]).toEqual([0, 1]);
  });
});
describe('loudness', () => {
  const tone = (level: number, seconds: number, hz = 997, rate = 48000) =>
    Float32Array.from(
      { length: seconds * rate },
      (_, i) => 10 ** (level / 20) * Math.sin((2 * Math.PI * hz * i) / rate),
    );
  const measure = (...parts: Float32Array[]) => {
    const m = new LoudnessMeter(48000);
    for (const p of parts) {
      m.push([p, p]);
    }
    return m.result();
  };
  // The reference cases of EBU Tech 3341.
  it('reads a stereo tone at its level', () => {
    expect(measure(tone(-23, 20)).integrated).toBeCloseTo(-23, 1);
    expect(measure(tone(-33, 20)).integrated).toBeCloseTo(-33, 1);
  });
  it('gates quiet parts out', () => {
    expect(measure(tone(-36, 10), tone(-23, 60), tone(-36, 10)).integrated).toBeCloseTo(-23, 1);
    expect(
      measure(tone(-72, 10), tone(-36, 10), tone(-23, 60), tone(-36, 10), tone(-72, 10)).integrated,
    ).toBeCloseTo(-23, 1);
  });
  it('finds peaks between samples, and silence', () => {
    const quarter = Float32Array.from(
      { length: 48000 },
      (_, i) => 0.5 * Math.sin((Math.PI / 2) * i + Math.PI / 4),
    );
    expect(measure(quarter).peak).toBeGreaterThan(-7.6);
    expect(measure(new Float32Array(48000)).integrated).toBe(-Infinity);
  });
});
