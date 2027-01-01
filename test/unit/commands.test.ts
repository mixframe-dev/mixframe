/** Every command: what it does, that it leaves a sound timeline, and that one undo takes it back exactly. */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LOOKS } from '../../src/scene/effects/color';
import { at, plain, r3, row, shot, sound, track, type World, world } from './helpers/world';

let w: World;
let v1: number;
let v2: number;
let a1: number;
let a: number;
let b: number;
let c: number;
let d: number;
let m: number;
const ran = new Set<string>();
/** V1: a b c back to back from 0, four seconds each. V2: d over 5 to 8. A1: music under everything. */
beforeEach(async () => {
  w = await world();
  v1 = track(w);
  v2 = track(w);
  a1 = track(w);
  a = shot(w, v1, 0, 4, { trim: 10, name: 'a' });
  b = shot(w, v1, 4, 4, { trim: 20, name: 'b' });
  c = shot(w, v1, 8, 4, { trim: 30, name: 'c' });
  d = shot(w, v2, 5, 3, { trim: 5, name: 'd' });
  m = shot(w, a1, 0, 12, { audio: true, name: 'm' });
  w.engine.editor.addUndoStep();
  w.engine.store.clearHistory();
});
async function run<T = any>(id: string, params: Record<string, unknown> = {}): Promise<T> {
  const { engine, C } = w;
  const before = plain(engine.store.state);
  const readOnly = C.get(id)!.readOnly;
  ran.add(id);
  const out = await C.run<T>(id, params);
  sound(w, `after ${id}`);
  const after = plain(engine.store.state);
  if (JSON.stringify(after) !== JSON.stringify(before) && !readOnly) {
    engine.editor.undo();
    expect(plain(engine.store.state), `${id} undone`).toEqual(before);
    sound(w, `after undoing ${id}`);
    engine.editor.redo();
    expect(plain(engine.store.state), `${id} redone`).toEqual(after);
  }
  return out;
}
const seek = (t: number): void => w.B.setPlaybackTime(w.page, t);
const nope = (id: string, p: Record<string, unknown> = {}): Promise<string> =>
  w.C.run(id, p).then(
    () => 'it worked',
    (e) => e.message,
  );
const V1 = (): number[][] => row(w, v1);
const prop = (id: number, k: string): unknown => w.engine.store.get(id).props[k];

describe('variables and templates', () => {
  it('variable.set, list, link, rename, remove', async () => {
    await run('variable.set', { name: 'brand', value: '#ff0000', type: 'Color' });
    const t = await run('clip.text', { text: 'Hi {{who}}' });
    await run('variable.set', { name: 'who', value: 'Ada' });
    await run('variable.link', { clip: t, property: 'fill/color/value', name: 'brand' });
    await run('variable.set', { name: 'brand', value: '#0000ff' });
    expect(w.B.getTextColors(t)).toEqual([{ r: 0, g: 0, b: 1, a: 1 }]);
    expect((await run('variable.list')).map((v: any) => [v.name, v.type, v.uses.length])).toEqual([
      ['brand', 'Color', 1],
      ['who', 'String', 1],
    ]);
    await run('variable.rename', { name: 'who', to: 'name' });
    expect(w.B.getString(t, 'text/text')).toBe('Hi {{name}}');
    await run('variable.link', { clip: t, property: 'fill/color/value' });
    await run('variable.remove', { name: 'name' });
    expect(w.B.getString(t, 'text/text')).toBe('Hi Ada');
    expect(await nope('variable.remove', { name: 'x' })).toMatch(/no variable/);
  });
  it('template.open, fields, fill, close, insert, apply', async () => {
    const t = await run('clip.text', { text: 'Hello' });
    await run('template.open', { clip: t, name: 'Greeting', parts: ['words', 'place'] });
    expect((await run('template.fields')).map((f: any) => f.name)).toEqual(['Greeting']);
    await run('template.fill', { values: { Greeting: 'Bye' } });
    expect(w.B.getString(t, 'text/text')).toBe('Bye');
    expect(await nope('template.open', { clip: t, parts: ['crop'] })).toMatch(/no "crop"/);
    const saved = await w.engine.scene.saveToString();
    await run('template.close', { clip: t });
    expect(await run('template.fields')).toEqual([]);
    await run('template.insert', { scene: saved, start: 30 });
    await run('template.apply', { scene: saved });
  });
});
describe('captions and text', () => {
  it('caption.add, set, split, merge, regroup, match, place, list, export', async () => {
    const words = 'we cut this film at night'
      .split(' ')
      .map((text, i) => ({ text, start: 1 + i * 0.5, end: 1.4 + i * 0.5 }));
    const { track: t, clips } = await run('caption.add', {
      cues: [{ start: 1, end: 3.9, text: 'we cut this film at night', words }],
      style: 'box',
    });
    await run('caption.set', { caption: clips[0], text: 'We cut this film at night', start: 0.5 });
    expect((await run('caption.list', { words: true }))[0].captions[0]).toMatchObject({
      start: 0.5,
      text: 'We cut this film at night',
    });
    const second = await run('caption.split', { caption: clips[0], letter: 7 });
    expect(w.B.getString(second, 'text/text')).toBe('this film at night');
    await run('caption.merge', { caption: second });
    await run('caption.regroup', { words: 2 });
    expect((await run('caption.list'))[0].captions.map((x: any) => x.text)).toEqual([
      'We cut',
      'this film',
      'at night',
    ]);
    await run('caption.style', { style: 'neon' });
    expect(w.E.captions.styleOf(t)).toBe('neon');
    await run('caption.place', { at: 'top' });
    await run('caption.match', { caption: w.E.captions.list(t)[1] });
    expect(await run('caption.export', { format: 'vtt', words: true })).toMatch(
      /^WEBVTT\n\n00:00:00.500 --> /,
    );
    expect((await run('caption.styles')).length).toBeGreaterThan(8);
    const n = await run('caption.insert', { text: 'Extra', time: 10 });
    expect(w.ev.start(n)).toBe(10);
    expect(await nope('caption.style', { style: 'nope' })).toMatch(/no caption style/);
    expect(await nope('caption.set', { caption: a, text: 'x' })).toMatch(/not a caption/);
  });
  it('caption.show, animate, leave, transcripts, unlink', async () => {
    const uri = w.E.markers.uriOf(m)!;
    const S = w.E.spoken;
    S.put(uri, {
      language: 'en',
      words: 'one two three four five six'
        .split(' ')
        .map((text, i) => ({ text, start: i * 2, end: i * 2 + 1.5 })),
    });
    w.engine.editor.addUndoStep();
    w.engine.store.clearHistory();
    const t = await run('caption.show', { style: 'karaoke' });
    expect(S.track()).toBe(t);
    expect(S.shown()).toBe(true);
    expect(
      S.cues()
        .map((x) => x.text)
        .join(' '),
    ).toContain('one two');
    await run('caption.animate', { motion: 'words' });
    expect(w.E.captions.motionOf(t)).toBe('words');
    const [f] = await run('caption.transcripts', { words: true });
    expect(JSON.stringify(f)).toContain('six');
    await run('caption.leave', { clips: [m] });
    expect(S.leaves(m)).toBe(true);
    await run('caption.leave', { clips: [m], out: false });
    expect(S.leaves(m)).toBe(false);
    await run('caption.show', { on: false });
    expect(S.shown()).toBe(false);
    await run('caption.show');
    await run('caption.unlink');
    expect(S.track()).toBe(null);
    expect(w.B.getChildren(t).length).toBeGreaterThan(0);
    expect(await nope('caption.unlink')).toMatch(/no captions that follow/);
  });
  it('caption.import', async () => {
    const { clips } = await run('caption.import', { text: '1\n00:00:01,000 --> 00:00:02,000\nHi\n' });
    expect(at(w, clips[0])).toEqual([1, 1]);
    expect(await nope('caption.import', { text: 'hello' })).toMatch(/No captions/);
  });
  it('text.style', async () => {
    const t = await run('clip.text', { text: 'Big news today' });
    await run('text.style', {
      clip: t,
      match: 'news',
      color: { r: 1, g: 0, b: 0 },
      weight: 'heavy',
      italic: true,
      size: 200,
      underline: true,
      case: 'Uppercase',
    });
    expect(
      w.B.getTextRuns(t).map((r) => [r.text, r.fontWeight, r.fontSize, r.decoration.lines[0], r.textCase])[1],
    ).toEqual(['news', 'heavy', 200, 'Underline', 'Uppercase']);
    await run('text.style', { clip: t, list: 'Ordered' });
    expect(await nope('text.style', { clip: t, match: 'zebra' })).toMatch(/not in this text/);
  });
});
describe('adding', () => {
  it('track.solo', async () => {
    const B = w.B;
    const videos = w.E.cuts.tracks().filter((t) => B.trackKind(t) !== 'audio');
    const extra = await run('track.add', { name: 'Off' });
    const two = await run('track.add', { kind: 'audio' });
    const three = await run('track.add', { kind: 'audio' });
    const seen = () => [...videos, extra].map((t) => B.isVisible(t));
    const all = videos.map(() => true);
    B.setVisible(extra, false);
    w.engine.editor.addUndoStep();
    const first = videos[0]!;
    expect(await run('track.solo', { track: first })).toEqual({ alone: true });
    expect(seen()).toEqual([true, ...all.slice(1).map(() => false), false]);
    expect(await run('track.solo', { track: first })).toEqual({ alone: false });
    expect(seen(), 'what was hidden stays hidden').toEqual([...all, false]);
    await run('track.solo', { track: first });
    await run('track.solo', { track: extra });
    expect(seen(), 'moves to another').toEqual([...all.map(() => false), true]);
    await run('track.solo', { track: extra });
    expect(seen()).toEqual([...all, false]);
    B.setMuted(three, true);
    w.engine.editor.addUndoStep();
    await run('track.solo', { track: two });
    const heard = () => [two, three].map((t) => [B.getBool(t, 'playback/solo'), B.isMuted(t)]);
    expect(heard()).toEqual([
      [true, false],
      [false, true],
    ]);
    await run('track.solo', { track: three });
    expect(heard()).toEqual([
      [false, false],
      [true, false],
    ]);
    await run('track.solo', { track: three });
    expect(heard()).toEqual([
      [false, false],
      [false, true],
    ]);
    expect(seen(), 'sound leaves the picture alone').toEqual([...all, false]);
  });
  it('track.add', async () => {
    const t = await run('track.add', { name: 'Voice', kind: 'audio', magnetic: true });
    expect([w.B.getName(t), w.B.trackKind(t), w.ev.isAutoTrack(t)]).toEqual(['Voice', 'audio', true]);
  });
  it('clip.text', async () => {
    const t = await run('clip.text', { text: 'Hi', start: 2, duration: 3, size: 80, x: 10, y: 20 });
    expect(at(w, t)).toEqual([2, 3]);
    expect([
      w.B.getString(t, 'text/text'),
      w.B.getFloat(t, 'text/fontSize'),
      w.B.getPositionX(t),
      w.B.getPositionY(t),
    ]).toEqual(['Hi', 80, 10, 20]);
    const mid = await run('clip.text', { text: 'Middle' });
    const box = w.ev.bounds(mid, 1);
    expect(box.x + box.width / 2).toBeCloseTo(960, 0);
    expect(box.y + box.height / 2).toBeCloseTo(540, 0);
  });
  it('clip.shape', async () => {
    for (const shape of ['rect', 'ellipse', 'polygon', 'star', 'line']) {
      const s = await run('clip.shape', {
        shape,
        start: 1,
        duration: 2,
        x: 5,
        y: 6,
        width: 100,
        height: shape === 'line' ? 1 : 50,
        color: { r: 1, g: 0, b: 0, a: 1 },
      });
      expect(at(w, s)).toEqual([1, 2]);
      expect(w.B.getType(w.B.getShape(s)!)).toContain(`shape/${shape}`);
      expect(w.B.getPositionX(s)).toBe(5);
    }
  });
  it('clip.media, in a free spot, inserted and overwriting', async () => {
    const x = await run('clip.media', {
      uri: 'https://m.test/n.mp4',
      kind: 'video',
      start: 1,
      duration: 2,
      from: 3,
      length: 30,
      width: 1280,
      height: 720,
    });
    expect(at(w, x)).toEqual([1, 2, 3]);
    expect([v1, v2]).not.toContain(w.B.getParent(x));
    expect([w.B.getWidth(x), w.B.getHeight(x)].map(r3)).toEqual([1920, 1080]);
    w.engine.store.select([]);
    const y = await run('clip.media', {
      uri: 'https://m.test/n.mp4',
      kind: 'video',
      start: 4,
      duration: 1,
      length: 30,
      width: 1280,
      height: 720,
      mode: 'insert',
      track: v1,
    });
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 1, 0],
      [5, 4, 20],
      [9, 4, 30],
    ]);
    expect(w.B.getParent(y)).toBe(v1);
    await run('clip.media', {
      uri: 'https://m.test/n.mp4',
      kind: 'video',
      start: 0,
      duration: 2,
      length: 30,
      width: 1280,
      height: 720,
      mode: 'overwrite',
      track: v1,
    });
    expect(V1().slice(0, 2)).toEqual([
      [0, 2, 0],
      [2, 2, 12],
    ]);
    const s = await run('clip.media', {
      uri: 'https://m.test/n.wav',
      kind: 'audio',
      start: 20,
      duration: 5,
      length: 30,
    });
    expect(w.B.trackKind(w.B.getParent(s)!)).toBe('audio');
    expect(at(w, s)).toEqual([20, 5, 0]);
    const p = await run('clip.media', {
      uri: 'https://m.test/n.png',
      kind: 'image',
      start: 0,
      duration: 2,
      width: 500,
      height: 1000,
    });
    expect([w.B.getWidth(p), w.B.getHeight(p)]).toEqual([540, 1080]);
  });
  it('clip.adjustment', async () => {
    const x = await run('clip.adjustment', { start: 3, duration: 2 });
    expect(at(w, x)).toEqual([3, 2]);
    expect(w.B.getType(x)).toContain('adjustment');
  });
});
describe('moving and cutting', () => {
  it('clip.move', async () => {
    await run('clip.move', { clip: d, start: 1 });
    expect(at(w, d)).toEqual([1, 3, 5]);
    expect(w.B.getParent(d)).toBe(v2);
    await run('clip.move', { clip: d, start: 2, track: v1 });
    expect(at(w, d)[0]).toBe(2);
    expect(w.B.getParent(d), 'no room on V1').not.toBe(v1);
    await run('clip.move', { clip: d, start: 20, track: v1 });
    expect(w.B.getParent(d)).toBe(v1);
  });
  it('clip.trim', async () => {
    await run('clip.trim', { clip: a, start: 1, end: 3 });
    expect(at(w, a)).toEqual([1, 2, 11]);
    await run('clip.trim', { clip: c, end: 999 });
    expect(at(w, c)).toEqual([8, 30, 30]);
  });
  it('clip.split', async () => {
    const r = await run('clip.split', { clip: b, at: 5.5 });
    expect([at(w, b), at(w, r)]).toEqual([
      [4, 1.5, 20],
      [5.5, 2.5, 21.5],
    ]);
    expect(await nope('clip.split', { clip: b, at: 50 })).toMatch('not inside');
  });
  it('clip.duplicate', async () => {
    const [x] = await run('clip.duplicate', { clips: [d] });
    expect(at(w, x)).toEqual([8, 3, 5]);
    expect(w.B.getParent(x)).toBe(v2);
  });
  it('clip.delete', async () => {
    await run('clip.delete', { clips: [b, d] });
    expect(V1()).toEqual([
      [0, 4, 10],
      [8, 4, 30],
    ]);
    expect(w.B.isValid(v2), 'the empty track goes').toBe(false);
  });
  it('clip.ripple-delete', async () => {
    await run('clip.ripple-delete', { clips: [b] });
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 4, 30],
    ]);
  });
  it('clip.ripple', async () => {
    expect(await run('clip.ripple', { clip: a, edge: 'end', by: -1 })).toBe(-1);
    expect(V1()).toEqual([
      [0, 3, 10],
      [3, 4, 20],
      [7, 4, 30],
    ]);
    expect(at(w, d)[0]).toBe(4);
  });
  it('clip.roll', async () => {
    expect(await run('clip.roll', { clip: a, by: 1 })).toBe(1);
    expect(V1()).toEqual([
      [0, 5, 10],
      [5, 3, 21],
      [8, 4, 30],
    ]);
    expect(await nope('clip.roll', { clip: c, by: 1 })).toMatch('No clip follows');
  });
  it('clip.slip', async () => {
    expect(await run('clip.slip', { clip: b, by: -3 })).toBe(-3);
    expect(at(w, b)).toEqual([4, 4, 17]);
    expect(await run('clip.slip', { clip: b, by: 999 })).toBe(39);
  });
  it('clip.slide', async () => {
    await run('clip.slide', { clip: b, by: 1 });
    expect(V1()).toEqual([
      [0, 5, 10],
      [5, 4, 20],
      [9, 3, 31],
    ]);
  });
  it('clip.stretch', async () => {
    await run('clip.stretch', { clip: c, duration: 8 });
    expect(at(w, c)).toEqual([8, 8, 30]);
    expect(w.ev.remap(w.E.mediaOf(c)!).constant).toBeCloseTo(0.5);
  });
  it('clip.reverse and clip.keep-pitch', async () => {
    await run('clip.reverse', { clip: a });
    expect(w.ev.sourceAt(w.E.mediaOf(a)!, 0)).toBeCloseTo(14);
    await run('clip.reverse', { clip: a, on: false });
    expect(at(w, a)).toEqual([0, 4, 10]);
    await run('clip.keep-pitch', { clip: m });
    expect(w.B.isKeepPitch(m)).toBe(true);
    expect(await nope('clip.reverse', { clip: await w.C.run('clip.text', { text: 'x' }) })).toMatch(
      /backwards/,
    );
  });
  it('clip.speed', async () => {
    await run('clip.speed', { clip: c, speed: 2 });
    expect(at(w, c)).toEqual([8, 2, 30]);
    expect(w.ev.remap(w.E.mediaOf(c)!).at(2)).toBeCloseTo(4);
  });
  it('clip.speed-ramp', async () => {
    for (const shape of ['slow-middle', 'fast-middle', 'ease-in', 'ease-out', 'pulse']) {
      await run('clip.speed-ramp', { clip: c, shape });
    }
    await run('clip.speed-ramp', {
      clip: d,
      keyframes: [
        { time: 0, speed: 1 },
        { time: 2, speed: 3 },
      ],
    });
    const map = w.ev.remap(w.E.mediaOf(d)!);
    expect(map.speed(0)).toBeCloseTo(1);
    expect(map.speed(2)).toBeCloseTo(3);
  });
  it('clip.freeze', async () => {
    const h = await run('clip.freeze', { clip: b, at: 6, duration: 2 });
    const map = w.ev.remap(w.E.mediaOf(h)!);
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 2, 20],
      [6, 2, 22],
      [8, 2, 22],
      [10, 4, 30],
    ]);
    expect(map.at(2)).toBe(0);
  });
});
describe('the timeline', () => {
  it('cut-all, next-cut, previous-cut', async () => {
    await run('timeline.cut-all', { at: 6 });
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 2, 20],
      [6, 2, 22],
      [8, 4, 30],
    ]);
    expect(row(w, v2)).toEqual([
      [5, 1, 5],
      [6, 2, 6],
    ]);
    expect(row(w, a1).length).toBe(2);
    seek(4.5);
    await run('timeline.next-cut');
    expect(w.E.now()).toBe(5);
    await run('timeline.previous-cut');
    expect(w.E.now()).toBe(4);
  });
  it('marks, lifts and extracts a range', async () => {
    seek(5);
    await run('timeline.mark-in');
    seek(6);
    await run('timeline.mark-out');
    expect(w.E.cuts.range).toEqual({ start: 5, end: 6 });
    await run('timeline.clear-range');
    expect(w.E.cuts.range).toBe(null);
    expect(await nope('timeline.lift')).toMatch('Mark an in');
    await run('timeline.set-range', { start: 5, end: 6 });
    await run('timeline.lift');
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 1, 20],
      [6, 2, 22],
      [8, 4, 30],
    ]);
    await run('timeline.set-range', { start: 1, end: 3 });
    await run('timeline.extract');
    expect(V1()).toEqual([
      [0, 1, 10],
      [1, 1, 13],
      [2, 1, 20],
      [4, 2, 22],
      [6, 4, 30],
    ]);
  });
  it('insert-gap and close-gap', async () => {
    await run('timeline.insert-gap', { at: 4, duration: 2 });
    expect(V1()).toEqual([
      [0, 4, 10],
      [6, 4, 20],
      [10, 4, 30],
    ]);
    await run('timeline.close-gap', { track: v1, at: 5 });
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 4, 20],
      [8, 4, 30],
    ]);
  });
  it('trim-head and trim-tail', async () => {
    seek(5);
    w.engine.store.select([b]);
    await run('timeline.trim-head');
    expect(V1()).toEqual([
      [0, 4, 10],
      [4, 3, 21],
      [7, 4, 30],
    ]);
    seek(8);
    w.engine.store.select([c]);
    await run('timeline.trim-tail');
    expect(V1()[2]).toEqual([7, 1, 30]);
  });
  it('select-forward, clip.select and ripple-all', async () => {
    await run('timeline.select-forward', { at: 8 });
    expect(w.B.findAllSelected()).toEqual([c, m]);
    await run('clip.select', { clips: [a, d] });
    expect(w.B.findAllSelected()).toEqual([a, d]);
    await run('timeline.ripple-all', { on: false });
    expect(w.E.cuts.together).toBe(false);
    await run('clip.ripple', { clip: a, edge: 'end', by: -1 });
    expect(at(w, d)[0]).toBe(5);
  });
  it('markers and the playhead', async () => {
    seek(3);
    await run('marker.add', { name: 'x' });
    await run('marker.add', { name: 'y', time: 1, duration: 2 });
    expect(w.engine.scene.getMarkers()).toEqual([
      { name: 'y', time: 1, duration: 2 },
      { name: 'x', time: 3 },
    ]);
    await run('marker.clear');
    expect(w.engine.scene.getMarkers()).toEqual([]);
    await run('playback.seek', { time: 7 });
    expect(w.E.now()).toBe(7);
  });
  it('frame.resize', async () => {
    const t = await run('clip.text', { text: 'T', x: 1000, y: 500 });
    const was = w.ev.bounds(t, 1);
    await run('frame.resize', { width: 1080, height: 1920 });
    expect([w.B.getWidth(w.page), w.B.getHeight(w.page), w.B.getWidth(a), w.B.getHeight(a)]).toEqual([
      1080, 1920, 1080, 1920,
    ]);
    const now = w.ev.bounds(t, 1);
    expect((now.x + now.width / 2) / 1080).toBeCloseTo((was.x + was.width / 2) / 1920, 2);
  });
});
describe('putting clips together', () => {
  it('link and unlink', async () => {
    await run('clip.link', { clips: [a, m] });
    expect(w.E.cuts.linked(a).sort()).toEqual([a, m].sort());
    await run('clip.move', { clip: a, start: 20 });
    expect(at(w, m)[0]).toBe(20);
    await run('clip.unlink', { clips: [a] });
    expect(w.E.cuts.linked(m)).toEqual([m]);
  });
  it('detach-audio', async () => {
    const [s] = await run('clip.detach-audio', { clips: [b] });
    expect(at(w, s)).toEqual([4, 4, 20]);
    expect(w.B.isMuted(w.E.mediaOf(b)!)).toBe(true);
    expect(w.E.cuts.linked(b)).toContain(s);
  });
  it('group and ungroup', async () => {
    const g = await run('clip.group', { clips: [a, d] });
    expect(w.B.getChildren(g).sort()).toEqual([a, d].sort());
    const kids = await run('clip.ungroup', { clip: g });
    expect(kids.sort()).toEqual([a, d].sort());
    expect([at(w, a)[0], at(w, d)[0]]).toEqual([0, 5]);
  });
  it('nest, open and unnest', async () => {
    const g = await run('clip.nest', { clips: [b, d], name: 'N' });
    expect(at(w, g).slice(0, 2)).toEqual([4, 4]);
    await run('timeline.open', { clip: g });
    expect(w.E.root()).toBe(g);
    await run('timeline.open');
    expect(w.E.root()).toBe(w.page);
    const out = await run('clip.unnest', { clip: g });
    expect(out.sort()).toEqual([b, d].sort());
    expect([at(w, b), at(w, d)]).toEqual([
      [4, 4, 20],
      [5, 3, 5],
    ]);
  });
  it('clip.mask', async () => {
    await run('clip.mask', { clip: a, source: d, mode: 'Luma' });
    expect(w.engine.store.get(a).matte).not.toBe(null);
    await run('clip.mask', { clip: a });
    expect(w.engine.store.get(a).matte).toBe(null);
  });
  it('clip.transition', async () => {
    await run('clip.transition', { clip: a, transition: 'cross-fade', duration: 1 });
    expect(w.ev.end(a) - w.ev.start(b)).toBeCloseTo(1);
    await run('clip.transition', { clip: a });
    expect(w.B.getTransition(a)).toBe(null);
    expect(V1()[0]).toEqual([0, 4, 10]);
    expect(await nope('clip.transition', { clip: c, transition: 'wipe' })).toMatch(/follow/);
  });
});
describe('looks', () => {
  it('clip.set, clip.keyframes and clip.animate', async () => {
    await run('clip.set', { clip: a, property: 'opacity', value: 0.5 });
    expect(prop(a, 'opacity')).toBe(0.5);
    await run('clip.keyframes', {
      clip: a,
      property: 'position/x',
      keyframes: [
        { time: 0, value: 0 },
        { time: 2, value: 100, easing: 'Linear' },
      ],
    });
    seek(1);
    await run('clip.set', { clip: a, property: 'position/x', value: 7 });
    expect(w.B.getTimedKeyframes(a, 'position/x').map((k) => k.value.value)).toEqual([0, 7, 100]);
    await run('clip.animate', { clip: a, slot: 'in', animation: 'fade', duration: 1 });
    expect(w.B.getDuration(w.engine.store.get(a).inAnimation!)).toBe(1);
    await run('clip.animate', { clip: a, slot: 'loop', animation: 'spin_loop' });
    await run('clip.animate', { clip: a, slot: 'out', animation: 'zoom' });
    expect(await nope('clip.set', { clip: a, property: 'nonsense', value: 1 })).toMatch('no property');
  });
  it('clip.effect and clip.effects.clear', async () => {
    const e = await run('clip.effect', {
      clip: a,
      effect: 'pixelize',
      properties: { horizontalPixelSize: 30 },
    });
    expect(w.B.getInt(e, 'effect/pixelize/horizontalPixelSize')).toBe(30);
    const last = await run('clip.effect', { clip: a, effect: 'glow' });
    await run('clip.effect.move', { clip: a, effect: last, position: 0 });
    expect(w.B.getEffects(a)).toEqual([last, e]);
    await run('clip.effects.clear', { clips: [a] });
    expect(w.B.getEffects(a)).toEqual([]);
    expect(await nope('clip.effect', { clip: a, effect: 'zzz' })).toMatch('There is no effect');
  });
  it('color', async () => {
    await run('color.correct', { clips: [a], values: { exposure: 1, 'gain/x': 0.2 } });
    const e = w.B.getEffects(a)[0]!;
    expect([prop(e, 'effect/color/exposure'), prop(e, 'effect/color/gain/x')]).toEqual([1, 0.2]);
    await run('color.copy', { from: a, clips: [b] });
    expect(prop(w.B.getEffects(b)[0]!, 'effect/color/exposure')).toBe(1);
    for (const l of LOOKS) {
      await run('color.look', { clips: [c], look: l.id, amount: 0.7 });
    }
    expect(prop(w.B.getEffects(c)[0]!, 'effect/color/amount')).toBe(0.7);
    await run('color.lut', { clips: [a], uri: 'https://m.test/x.cube', intensity: 0.5, first: true });
    expect([
      prop(e, 'effect/color/lut/fileURI'),
      prop(e, 'effect/color/lut/intensity'),
      prop(e, 'effect/color/lut/when'),
    ]).toEqual(['https://m.test/x.cube', 0.5, 'First']);
    await run('color.lut', { clips: [a] });
    expect(prop(e, 'effect/color/lut/fileURI') || '').toBe('');
  });
  it('shapes and curved text', async () => {
    const mk = (x: number, kind = 'rect'): number => {
      const g = w.B.create('graphic', true);
      w.B.setShape(g, w.B.createShape(kind as 'rect', true));
      w.B.setFill(g, w.B.createFill('color', true));
      w.B.setSize(g, 200, 200);
      w.B.setPosition(g, x, 0);
      const t = track(w);
      w.B.setDuration(g, 5);
      w.B.appendChild(t, g);
      return g;
    };
    const one = mk(0);
    const two = mk(100);
    const t = w.B.create('text', true);
    const tt = track(w);
    w.B.setString(t, 'text/text', 'Round it goes');
    w.B.setDuration(t, 5);
    w.B.appendChild(tt, t);
    w.engine.editor.addUndoStep();
    w.engine.store.clearHistory();
    const both = await run('shape.combine', { clips: [one, two], how: 'Union' });
    expect(w.B.getWidth(both)).toBeCloseTo(300, 1);
    await run('shape.path', { clip: both, path: 'M 0 0 L 100 0 L 50 80 Z' });
    expect(w.E.figures.points(both)[0]!.points).toHaveLength(3);
    expect(await nope('shape.combine', { clips: [one, m], how: 'Union' })).not.toBe('it worked');
    await run('text.curve', { clip: t, curve: 'Circle', offset: 0.25, flipped: true });
    expect([w.B.getTextOnPath(t) !== null, w.B.getTextOnPathOffset(t), prop(t, 'text/pathFlipped')]).toEqual([
      true,
      0.25,
      true,
    ]);
    await run('text.curve', { clip: t, curve: 'straight' });
    expect(w.B.getTextOnPath(t)).toBeNull();
    await run('text.warp', { clip: t, style: 'Flag', bend: -0.5 });
    expect([prop(t, 'text/warpStyle'), prop(t, 'text/warpBend')]).toEqual(['Flag', -0.5]);
  });
  it('masks', async () => {
    const x = await run('mask.add', { clip: a, shape: 'ellipse' });
    expect(w.E.masks.list(a)).toEqual([x]);
    const y = await run('mask.add', {
      clip: a,
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ],
    });
    expect(w.E.masks.list(a)).toEqual([x, y]);
    await run('mask.remove', { clip: a, mask: x });
    expect(w.E.masks.list(a)).toEqual([y]);
    await run('mask.remove', { clip: a });
    expect(w.E.masks.list(a)).toEqual([]);
  });
});
describe('several clips at once', () => {
  it('clip.paste-attributes', async () => {
    w.B.setOpacity(a, 0.3);
    w.B.setRotation(a, 1);
    w.engine.editor.addUndoStep();
    expect(await run('clip.paste-attributes', { from: a, clips: [b], attributes: ['opacity'] })).toEqual([
      'opacity',
    ]);
    expect([w.B.getOpacity(b), w.B.getRotation(b)]).toEqual([0.3, 0]);
  });
  it('component.create, component.add, component.list and component.push', async () => {
    const t = await run('clip.text', { text: 'Name', start: 20, duration: 3 });
    const C = w.engine.components;
    await run('component.create', { clip: t, name: 'Lower third' });
    w.B.addComponentProperty(t, 'who', t, 'text/text');
    w.engine.editor.addUndoStep();
    const x = await run('component.add', { component: t, start: 30, text: ['Ada'] });
    const y = await run('component.add', { component: x, start: 40, values: { who: 'Bob' } });
    expect([x, y].map((i) => [w.B.getString(i, 'text/text'), at(w, i)[0]])).toEqual([
      ['Ada', 30],
      ['Bob', 40],
    ]);
    expect(await run('component.list')).toEqual([
      { id: t, name: 'Lower third', placed: true, copies: [x, y], values: ['who'] },
    ]);
    w.B.setRotation(x, 1);
    w.engine.editor.addUndoStep();
    await run('component.push', { clip: x });
    expect([t, y].map((i) => w.B.getRotation(i))).toEqual([1, 1]);
    expect(C.restyled(x)).toBe(false);
    await run('component.reset', { clip: x });
    expect(w.B.getString(x, 'text/text')).toBe('Name');
    await run('component.detach', { clip: x });
    expect(w.B.isInstance(x)).toBe(false);
    w.B.destroy(t);
    w.engine.editor.addUndoStep();
    expect(await run('component.original', { clip: y })).toBe(t);
    expect(w.B.getParent(t)).not.toBe(null);
    await run('component.release', { clip: t });
    expect([w.B.isComponent(t), w.B.isInstance(y)]).toEqual([false, false]);
  });
  it('clip.tie and clip.untie', async () => {
    await run('clip.tie', { clips: [a, d] });
    expect(w.E.cuts.family(d).sort()).toEqual([a, d].sort());
    expect([V1(), row(w, v2)].map((x) => x.length)).toEqual([3, 1]);
    await run('clip.untie', { clips: [d] });
    expect(w.E.cuts.family(a)).toEqual([a]);
    expect(await nope('clip.tie', { clips: [a] })).toMatch(/two or more/);
  });
  it('clip.shift moves the whole group, and stops at the start', async () => {
    await run('clip.tie', { clips: [c, d] });
    await run('clip.shift', { clips: [c], by: 10 });
    expect(at(w, c)[0]).toBe(18);
    expect(at(w, d)[0]).toBe(15);
    await run('clip.shift', { clips: [c], by: -100 });
    expect(at(w, d)[0]).toBe(0);
    expect(at(w, c)[0]).toBe(3);
  });
  it('clip.shift changes tracks', async () => {
    await run('clip.shift', { clips: [c], by: 20, tracks: 5 });
    expect(w.B.getParent(c)).toBe(v2);
    expect(at(w, c)[0]).toBe(28);
  });
  it('copies survive what happens to the originals', () => {
    const { E, B } = w;
    E.cuts.group([a, d]);
    E.copy([a, d]);
    B.destroy(a);
    B.destroy(d);
    const got = E.paste(30);
    expect(got.map((x) => [at(w, x)[0], B.getParent(x)])).toEqual([
      [30, v1],
      [35, v2],
    ]);
    expect(E.cuts.family(got[0]!).sort()).toEqual([...got].sort());
    const more = E.paste(60);
    expect(E.cuts.family(more[0]!)).not.toContain(got[0]);
    sound(w, 'after pasting');
  });
  it('duplicates keep their distances', () => {
    const { E } = w;
    const l = E.duplicate([c, d]);
    expect(at(w, l[0]!)[0]! - at(w, l[1]!)[0]!).toBeCloseTo(3);
    sound(w, 'after duplicating');
  });
});
describe('perspective', () => {
  it('clip.pin and clip.tilt', async () => {
    const q = [
      [10, 10],
      [500, 60],
      [480, 300],
      [40, 280],
    ];
    await run('clip.pin', { clip: a, corners: q });
    const { x, y, width, height } = w.engine.runtime.evaluator.bounds(a, 0);
    expect([x, y, x + width, y + height].map(Math.round)).toEqual([10, 10, 500, 300]);
    expect(
      await nope('clip.pin', {
        clip: a,
        corners: [
          [0, 0],
          [1, 1],
          [2, 2],
          [3, 3],
        ],
      }),
    ).toMatch(/surface/);
    await run('clip.pin', { clip: a });
    expect(prop(a, 'pin/enabled')).toBe(false);
    await run('clip.tilt', { clip: a, x: 10, y: 45, distance: 3 });
    expect(prop(a, 'tilt/y')).toBeCloseTo(Math.PI / 4);
  });
});
describe('sound', () => {
  it('audio.sound and audio.duck', async () => {
    await run('audio.sound', { target: m, values: { gain: -6, 'eq/low/gain': 3, pan: 0.5 } });
    expect([prop(m, 'sound/gain'), prop(m, 'sound/eq/low/gain'), prop(m, 'sound/pan')]).toEqual([-6, 3, 0.5]);
    await run('audio.sound', {
      target: a1,
      preset: (w.C.get('audio.sound')!.params!.preset as { enum: string[] }).enum[0],
    });
    const talk = await run('track.add', { kind: 'audio', name: 'Voice' });
    await run('audio.duck', { dialogue: [talk], amount: 9 });
    expect([prop(talk, 'track/role'), prop(a1, 'duck/amount')]).toEqual(['Dialogue', 9]);
    await run('audio.duck', { on: false });
    expect(prop(w.page, 'duck/enabled')).toBe(false);
    await run('audio.duck', { clips: [m], mode: 'lead', amount: 4 });
    expect([prop(m, 'duck/mode'), prop(m, 'duck/amount'), prop(w.page, 'duck/enabled')]).toEqual([
      'Lead',
      4,
      true,
    ]);
  });
});
describe('files and other editors', () => {
  it('timeline.export and timeline.import', async () => {
    const { files } = await run('timeline.export', { format: 'otio' });
    const was = [V1(), row(w, v2)];
    const r = await run('timeline.import', { text: files[0].text });
    expect(r.offline).toEqual([]);
    expect(
      w.E.cuts
        .tracks()
        .slice(0, 2)
        .map((t) => row(w, t)),
    ).toEqual(was);
  });
  it('media.list, media.relink and media.describe', async () => {
    await run('media.describe', { uri: 'https://m.test/v.mp4', reel: 'R1', start: 3600 });
    const l = await run('media.list');
    expect(l.map((x: any) => [x.name, x.reel ?? null, x.clips.length])).toEqual([
      ['v.mp4', 'R1', 4],
      ['s.wav', null, 1],
    ]);
    await run('media.relink', { from: 'https://m.test/v.mp4', to: 'https://m.test/w.mp4', name: 'W.mov' });
    expect((await run('media.list')).map((x: any) => x.name)).toEqual(['W.mov', 's.wav']);
  });
  it('variable.set, undo and redo', async () => {
    await run('variable.set', { name: 'who', value: 'Ana' });
    expect(w.engine.variable.getString('who')).toBe('Ana');
    await run('edit.undo');
    expect(w.engine.variable.findAll()).not.toContain('who');
    await run('edit.redo');
    expect(w.engine.variable.getString('who')).toBe('Ana');
  });
});
describe('shaders, and what came with the tools', () => {
  it('shader.write, use, list, remove', async () => {
    const code = 'void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }';
    const r = await run('shader.write', {
      code,
      settings: {
        type: 'object',
        properties: { k: { type: 'number', minimum: 0, maximum: 1, default: 0.5 } },
      },
      name: 'Soft',
      clips: [a],
    });
    expect(r.shader).toBe('soft');
    expect(w.B.getEffects(a)).toEqual(r.blocks);
    const [e] = await run('shader.use', { shader: 'soft', clips: [b] });
    expect(w.B.getEffects(b)).toEqual([e]);
    expect(
      (
        await run('shader.write', { shader: 'soft', code: code.replace('vec4(1.0)', 'vec4(k)') })
      ).blocks.sort(),
    ).toEqual([r.blocks[0], e].sort());
    const cut = await run('shader.write', {
      code: 'vec4 transition(vec2 uv) { return getToColor(uv); }',
      name: 'Cut',
      clips: [b],
    });
    expect(cut.blocks).toEqual([w.B.getTransition(b)]);
    expect((await run('shader.list'))[1].settings.properties.k).toEqual({
      type: 'number',
      minimum: 0,
      maximum: 1,
      default: 0.5,
    });
    expect((await run('shader.list')).map((s: any) => [s.name, s.kind, s.blocks.length])).toEqual([
      ['Cut', 'transition', 1],
      ['Soft', 'effect', 2],
    ]);
    expect(await nope('shader.remove', { shader: 'soft' })).toContain('still in use on 2 clips');
    await run('shader.write', { code, name: 'Spare', clips: [] });
    await run('shader.remove', { shader: 'spare' });
    expect(await nope('shader.write', { code: 'x' })).toContain('mainImage');
  });
  it('select-backward and trim-edit', async () => {
    await run('timeline.select-backward', { at: 8 });
    expect(w.B.findAllSelected().sort()).toEqual([a, b, d, m].sort());
    w.engine.store.select([]);
    seek(3.5);
    const went = await run('timeline.trim-edit', { clips: [a, b] });
    expect(r3(Math.abs(went as number))).toBe(0.5);
    expect(r3(at(w, a)[1]!)).toBe(3.5);
    expect(r3(at(w, b)[0]!)).toBe(3.5);
    expect(r3(at(w, c)[0]!)).toBe(8);
  });
  it('clip.enable and clip.retime', async () => {
    await run('clip.enable', { clips: [a, d], on: false });
    expect([a, b, d].map((x) => w.B.isVisible(x))).toEqual([false, true, false]);
    await run('clip.enable', { clips: [a], on: true });
    expect(w.B.isVisible(a)).toBe(true);
    await run('clip.retime', { clips: [a], speed: 2, ripple: true });
    expect(r3(w.B.getDuration(a))).toBe(2);
    expect(r3(at(w, b)[0]!)).toBe(2);
    expect(r3(at(w, c)[0]!)).toBe(6);
  });
  it('project.clip-colors', async () => {
    expect(await run('project.clip-colors', { video: '#8040ff', audio: 'green' })).toEqual({
      video: '#8040ff',
      audio: 'green',
    });
    expect(await run('project.clip-colors', { video: null })).toEqual({ audio: 'green' });
    expect(await nope('project.clip-colors', { text: 'url(x)' })).not.toBe('it worked');
  });
});
describe('guides', () => {
  it('guide.set, for each viewer and sequence', async () => {
    expect(await run('guide.set', { vertical: [0.5, 0.25, 0.5], horizontal: [0.1] })).toEqual({
      x: [0.5, 0.25],
      y: [0.1],
    });
    expect(await run('guide.set', { vertical: [] })).toEqual({ x: [], y: [0.1] });
    expect(await run('guide.set', { horizontal: [1], viewer: 'source' })).toEqual({ x: [], y: [1] });
    expect(w.E.guides.get()).toEqual({ x: [], y: [0.1] });
    expect(await nope('guide.set', { vertical: [2] })).toContain('0 to 1');
    const other = w.E.sequences.create('Two');
    w.E.sequences.open(other);
    expect(w.E.guides.get()).toEqual({ x: [], y: [] });
    expect(w.E.guides.get('source')).toEqual({ x: [], y: [1] });
  });
});
describe('bad input', () => {
  it('is refused with a reason, and changes nothing', async () => {
    const was = plain(w.engine.store.state);
    for (const info of w.C.list()) {
      for (const p of [{ clip: 999999 }, { clips: [999999] }, { clip: 'x' }, { nonsense: 1 }]) {
        const key = Object.keys(p)[0]!;
        if (key !== 'nonsense' && !info.params?.[key]) {
          continue;
        }
        const full = {
          ...Object.fromEntries(
            (info.required ?? []).map((k) => {
              const s = info.params![k]!;
              return [
                k,
                s.enum?.[0] ??
                  (s.type === 'string' ? 'x' : s.type === 'array' ? [] : s.type === 'object' ? {} : 1),
              ];
            }),
          ),
          ...p,
        };
        const why = await nope(info.id, full);
        expect(why, `${info.id} ${JSON.stringify(full)}`).not.toBe('it worked');
        expect(why.length).toBeGreaterThan(8);
        expect(why, info.id).not.toMatch(/undefined|Cannot read|is not a function|\[object/);
      }
    }
    expect(plain(w.engine.store.state)).toEqual(was);
  });
});
/** These need pictures or sound, so the Chrome suite runs them. */
/** These have a file of tests of their own. */
const ELSEWHERE = /^(sequence|marker|bin|image|layer)\.|^timeline\.edit$|^media\.(rename|annotate|notes)$/;
const IN_CHROME = ['audio.loudness', 'audio.normalize', 'mask.track'];
afterAll(() => {
  const left = w.C.list()
    .map((x) => x.id)
    .filter((x) => !ran.has(x) && !IN_CHROME.includes(x) && !ELSEWHERE.test(x));
  if (left.length) {
    throw new Error(`No test runs: ${left.join(', ')}`);
  }
});
