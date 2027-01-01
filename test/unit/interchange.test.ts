import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import { Edits } from '../../src/scene/edits';
import { readEdl } from '../../src/scene/interchange/edl';
import { endOf, Notes } from '../../src/scene/interchange/model';
import { fromTimecode, rateOf, toTimecode } from '../../src/scene/interchange/time';
import { readTimecode } from '../../src/media/timecode-track';
import { readXmeml } from '../../src/scene/interchange/xmeml';
import { parseXml } from '../../src/core/files/xml';
import { unzip, zip } from '../../src/core/files/zip';

const OUT = process.env.INTERCHANGE_OUT ?? '/tmp/interchange';
let engine: CreativeEngine;
let page: number;
let E: Edits;
const fresh = async (): Promise<void> => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
  E = new Edits(engine);
  engine.block.setFloat(engine.scene.get()!, 'scene/frameRate', 25);
};
beforeEach(fresh);
const ev = () => engine.runtime.evaluator;
const X = () => E.interchange;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const FILES: Record<string, object> = {
  'https://cdn.test/a1': {
    name: 'A001_C001.mov',
    start: 3600,
    reel: 'A001',
    fps: 25,
    width: 3840,
    height: 2160,
    channels: 0,
  },
  'https://cdn.test/b1': {
    name: 'B & "Roll".mov',
    start: 7200,
    fps: 25,
    width: 1920,
    height: 1080,
    channels: 2,
  },
  'https://cdn.test/m1': { name: 'Müsic.wav', channels: 2 },
};
function clip(track: number, uri: string, start: number, duration: number, trim = 0, total = 60) {
  const B = engine.block;
  const audio = uri.endsWith('m1');
  const id = B.create(audio ? 'audio' : 'graphic', true);
  X().media.note(uri, { ...FILES[uri], duration: total, read: true } as never);
  let m = id;
  if (!audio) {
    m = B.createFill('video', true);
    B.setShape(id, B.createShape('rect', true));
    B.setSize(id, 1920, 1080);
    B.setDouble(m, 'fill/video/totalDuration', total);
    const f = FILES[uri] as { width: number; height: number };
    B.setInt(m, 'fill/video/width', f.width);
    B.setInt(m, 'fill/video/height', f.height);
    B.setFill(id, m);
  } else {
    B.setDouble(id, 'audio/totalDuration', total);
  }
  B.setString(m, audio ? 'audio/fileURI' : 'fill/video/fileURI', uri);
  B.setTrimOffset(m, trim);
  B.setTrimLength(m, duration);
  B.setDuration(id, duration);
  B.setName(id, (FILES[uri] as { name: string }).name.split('.')[0]!);
  B.appendChild(track, id);
  B.setTimeOffset(id, start);
  return id;
}
const key = (time: number, value: number) => ({
  time,
  value: { type: 'Float' as const, value },
  easing: { type: 'Preset', preset: 'Linear' } as never,
});
/** V1: two shots with a dissolve, a gap, a half-speed shot. V2: a smaller, moving shot. A1: music with a fade. */
function sample() {
  const B = engine.block;
  const v1 = E.newTrack();
  const v2 = E.newTrack();
  const a1 = E.newTrack();
  B.setName(engine.scene.get()!, 'My film');
  const a = clip(v1, 'https://cdn.test/a1', 0, 4, 10);
  const b = clip(v1, 'https://cdn.test/b1', 4, 4, 20);
  const c = clip(v1, 'https://cdn.test/a1', 10, 4, 30);
  E.transition(a, 'cross-fade');
  E.setTransitionDuration(a, 0.8);
  E.setSpeed(c, 0.5);
  const d = clip(v2, 'https://cdn.test/b1', 1, 3, 5);
  B.setFloat(d, 'transform/scale/x', 0.5);
  B.setFloat(d, 'transform/scale/y', 0.5);
  B.setFloat(d, 'rotation', Math.PI / 18);
  B.setTimedKeyframes(d, 'position/x', [key(0, 0), key(2, 480)]);
  B.setFloat(d, 'opacity', 0.8);
  const m = clip(a1, 'https://cdn.test/m1', 0, 12, 2);
  B.setDouble(m, 'playback/fadeOut/duration', 2);
  B.setFloat(m, 'sound/gain', 3);
  engine.scene.addMarker('Look here', 2.4);
  return { a, b, c, d, m };
}
/** What someone sees and hears on the timeline, whatever blocks it is made of. */
const seen = () =>
  E.cuts.tracks().map((t) =>
    E.cuts.clips(t).map((id) => {
      const m = E.mediaOf(id)!;
      const k = ev().remap(m);
      return [
        X().media.record(
          engine.block.getString(
            m,
            engine.block.getType(id).endsWith('/audio') ? 'audio/fileURI' : 'fill/video/fileURI',
          ),
        ).name,
        r3(ev().start(id)),
        r3(ev().duration(id)),
        r3(engine.block.getTrimOffset(m)),
        r3(k.constant ?? -1),
      ];
    }),
  );
const save = (name: string, text: string): void => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${name}`, text);
};

describe('timecode', () => {
  it('counts drop frames both ways', () => {
    const r = rateOf(29.97);
    const h = rateOf(59.94);
    for (const f of [0, 1799, 1800, 1801, 17981, 17982, 17983, 107892, 215784, 1234567]) {
      expect(fromTimecode(toTimecode(f, r), r)).toBe(f);
      expect(fromTimecode(toTimecode(f, h), h)).toBe(f);
    }
    expect(toTimecode(1800, r)).toBe('00:01:00;02');
    expect(toTimecode(17982, r)).toBe('00:10:00;00');
    expect(toTimecode(107892, r)).toBe('01:00:00;00');
    expect(toTimecode(3600, h)).toBe('00:01:00;04');
    expect(toTimecode(90000, rateOf(25))).toBe('01:00:00:00');
    expect(rateOf(23.976).ntsc).toBe(true);
    expect(toTimecode(86400, rateOf(23.976))).toBe('01:00:00:00');
  });
});
describe('timelines for other editors', () => {
  for (const format of ['otio', 'xml'] as const) {
    it(`takes a cut through ${format} and back`, async () => {
      sample();
      const before = seen();
      const { files, notes, media } = await X().write({ format, folder: '/Volumes/Raid/Film' });
      save(`sample.${format}`, files[0]!.text);
      expect(files[0]!.name).toBe(`My film.${format}`);
      expect(media.map((m) => m.name).sort()).toEqual(['A001_C001.mov', 'B & _Roll_.mov', 'Müsic.wav']);
      expect(notes.map((n) => n.what)).toEqual(
        format === 'otio'
          ? [expect.stringContaining('sound levels'), expect.stringContaining('opacity or movement')]
          : [],
      );
      const back = await X().importTimeline({ name: 'x', text: files[0]!.text });
      // B-roll's own sound comes back as clips of their own, linked to the picture.
      const after = seen();
      expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
      expect(after).toContainEqual(before[2]);
      expect(after.length).toBe(5);
      expect(back.offline).toEqual([]);
      const B = engine.block;
      const d = E.cuts.clips(E.cuts.tracks()[1]!)[0]!;
      expect(r3(ev().num(d, 'opacity', 0))).toBe(0.8);
      expect(r3(ev().num(d, 'rotation', 1))).toBeCloseTo(Math.PI / 18, 3);
      expect(r3(ev().bounds(d, 3).x - ev().bounds(d, 1).x)).toBeCloseTo(480, 0);
      expect(ev().num(d, 'transform/scale/x', 0)).toBeCloseTo(0.5, 3);
      const a = E.cuts.clips(E.cuts.tracks()[0]!)[0]!;
      expect(B.getType(B.getTransition(a)!)).toContain('cross-fade');
      expect(B.getDuration(B.getTransition(a)!)).toBeCloseTo(0.8, 3);
      const m = E.cuts
        .tracks()
        .flatMap((t) => E.cuts.clips(t))
        .find((x) => B.getName(x) === 'Müsic')!;
      expect(B.getFloat(m, 'sound/gain')).toBeCloseTo(3, 1);
      expect(ev().num(m, 'playback/volume', 11)).toBeCloseTo(0.5, 1);
      expect(engine.scene.getMarkers()).toEqual([{ name: 'Look here', time: 2.4 }]);
      engine.editor.addUndoStep();
      engine.editor.undo();
    });
  }
  it('writes one EDL for each video track, and reads one back', async () => {
    sample();
    const { files, notes } = await X().write({ format: 'edl' });
    files.forEach((f) => save(f.name, f.text));
    expect(files.map((f) => f.name)).toEqual(['My film_V1.edl', 'My film_V2.edl']);
    expect(notes.length).toBeGreaterThan(2);
    const e = files[0]!.text;
    expect(e).toContain('001  A001     V     C        01:00:10:00 01:00:14:00 01:00:00:00 01:00:04:00');
    expect(e).toMatch(/002 {2}BROLL {4}V {5}D {4}020 02:00:20:00 02:00:24:00 01:00:04:00 01:00:08:00/);
    expect(e).toMatch(/M2 {3}A001 +012\.5 +01:00:30:00/);
    const back = await X().importTimeline({ name: 'x', text: e }, { frameRate: 25 });
    expect(seen()[0]!.map((c) => c.slice(1))).toEqual([
      [0, 4.8, 10, 1],
      [4, 4, 20, 1],
      [10, 8, 30, 0.5],
    ]);
    expect(back.notes).toEqual([]);
  });
  it('keeps nested sequences, stills, titles, and tells what it left out', async () => {
    const B = engine.block;
    const t = E.newTrack();
    const a = clip(t, 'https://cdn.test/a1', 2, 4, 10);
    const up = E.newTrack();
    const x = B.create('text', true);
    B.replaceText(x, 'Hello <there>');
    B.setTextFontSize(x, 120);
    B.setDuration(x, 3);
    B.appendChild(up, x);
    B.setTimeOffset(x, 2);
    B.setPosition(x, 400, 300);
    E.color(a, { exposure: 1 });
    E.adjustment(0, 2);
    const n = E.cuts.nest([a, x], 'Scene one');
    const was = r3(ev().start(n));
    engine.editor.addUndoStep();
    for (const format of ['otio', 'xml'] as const) {
      const w = await X().write({ format });
      save(`nested.${format}`, w.files[0]!.text);
      expect(w.notes.map((q) => q.what)).toEqual(
        expect.arrayContaining([
          'Color correction is left out',
          'Adjustment layers are left out',
          expect.stringContaining('Titles become'),
        ]),
      );
      await X().importTimeline({ name: 'x', text: w.files[0]!.text });
      const g = B.findByType('group')[0]!;
      const words = B.findByType('text')[0]!;
      expect([r3(ev().start(g)), r3(ev().duration(g)), B.getName(g), E.isNest(g)]).toEqual([
        was,
        4,
        'Scene one',
        true,
      ]);
      expect([
        B.getString(words, 'text/text'),
        r3(ev().start(words)),
        B.getFloat(words, 'text/fontSize'),
      ]).toEqual(['Hello <there>', 2, 120]);
      expect(ev().bounds(words, 3).x).toBeCloseTo(400, 0);
      engine.editor.addUndoStep();
      engine.editor.undo();
    }
  });
  it('splits a speed ramp into clips that show the same footage', async () => {
    const t = E.newTrack();
    const a = clip(t, 'https://cdn.test/a1', 0, 6, 10);
    const m = E.mediaOf(a)!;
    engine.block.setTimedKeyframes(m, 'playback/speed', [key(0, 1), key(2, 1), key(4, 3)]);
    E.refit(a);
    const map = ev().remap(m);
    const length = engine.block.getDuration(a);
    const cut = readXmeml((await X().write({ format: 'xml' })).files[0]!.text, new Notes());
    const list = cut.tracks[0]!.clips;
    expect(list.length).toBeGreaterThan(5);
    expect(endOf(list[list.length - 1]!)).toBeCloseTo(length, 1);
    for (const c of list) {
      expect(Math.abs(c.in - (10 + map.at(c.start)))).toBeLessThan(0.13);
    }
  });
});
describe('timelines from other editors', () => {
  it('leaves clips offline and reconnects them at the right moment', async () => {
    const edl =
      'TITLE: Offline\r\nFCM: NON-DROP FRAME\r\n\r\n001  A001     AA/V  C        01:00:12:00 01:00:15:00 01:00:00:00 01:00:03:00\r\n* FROM CLIP NAME: A001_C001.MOV\r\n002  A001     V     C        01:00:10:00 01:00:14:00 01:00:03:00 01:00:07:00\r\n* FROM CLIP NAME: A001_C001.MOV\r\n';
    const r = await X().importTimeline({ name: 'o.edl', text: edl }, { frameRate: 25 });
    expect(r.offline.map((o) => [o.name, o.reel, o.clips.length])).toEqual([['A001_C001.MOV', 'A001', 4]]);
    expect(engine.runtime.mediaState(r.clips[0]!).type).toBe('Error');
    X().media.note('https://cdn.test/a1', {
      ...FILES['https://cdn.test/a1'],
      duration: 60,
      read: true,
    } as never);
    expect(await X().media.relink(r.offline[0]!.uri, 'https://cdn.test/a1')).toEqual([]);
    expect(seen()[0]).toEqual([
      ['A001_C001.mov', 0, 3, 12, 1],
      ['A001_C001.mov', 3, 4, 10, 1],
    ]);
    expect(X().media.list()[0]!.offline).toBe(false);
    expect(E.cuts.linked(E.cuts.clips(E.cuts.tracks()[0]!)[0]!).length).toBe(3);
  });
  it('matches media the project already has, and undoes in one step', async () => {
    clip(E.newTrack(), 'https://cdn.test/a1', 0, 4, 10);
    engine.editor.addUndoStep();
    const was = seen();
    const r = await X().importTimeline(
      {
        name: 'o.edl',
        text: 'TITLE: X\n001  A001     V     C        01:00:20:00 01:00:22:00 01:00:00:00 01:00:02:00\n* FROM CLIP NAME: a001_c001.mxf\n',
      },
      { frameRate: 25 },
    );
    expect(r.offline).toEqual([]);
    expect(seen()).toEqual([[['A001_C001.mov', 0, 2, 20, 1]]]);
    engine.editor.addUndoStep();
    engine.editor.undo();
    expect(seen()).toEqual(was);
  });
  it('adds a timeline as a nested clip', async () => {
    sample();
    const text = (await X().write({ format: 'otio' })).files[0]!.text;
    engine.block.setPlaybackTime(page, 5);
    const r = await X().importTimeline({ name: 'x', text }, { mode: 'add' });
    expect([E.isNest(r.clips[0]!), r3(ev().start(r.clips[0]!)), r3(ev().duration(r.clips[0]!))]).toEqual([
      true,
      5,
      18,
    ]);
  });
  it('reads EDLs as they come: fades, wipes, speeds, frame rates', () => {
    const n = new Notes();
    const c = readEdl(
      [
        'TITLE: MESSY',
        '000001  BL       V     C        00:00:00:00 00:00:00:00 10:00:00:00 10:00:00:00',
        '000001  TAPE1    V     D    024 10:00:00:00 10:00:04:00 10:00:00:00 10:00:04:00',
        '* TO CLIP NAME: OPEN',
        '000002  TAPE2    V     W001 012 11:00:00:00 11:00:02:00 10:00:04:00 10:00:06:00',
        '000003  TAPE3    V     C        12:00:00:00 12:00:02:00 10:00:06:00 10:00:10:00',
        'M2   TAPE3    012.0                12:00:00:00',
        '000004  TAPE3    A2    C        12:00:00:29 12:00:04:29 10:00:06:00 10:00:10:00',
      ].join('\n'),
      24,
      n,
    );
    expect(c.rate.base).toBe(30);
    expect(n.list.length).toBe(1);
    const [v, a] = c.tracks;
    expect(v!.clips.map((x) => [x.name, x.start, x.duration, r3(x.speed)])).toEqual([
      ['OPEN', 0, 4, 1],
      ['TAPE2', 4, 2, 1],
      ['TAPE3', 6, 4, 0.4],
    ]);
    expect(v!.clips[0]!.from?.after).toBeCloseTo(0.8);
    expect(v!.clips[0]!.out?.kind).toBe('wipe');
    expect([a!.kind, a!.clips.length]).toEqual(['audio', 1]);
  });
  it('says no to files it can’t use', async () => {
    const no = (text: string, name = 'x') => X().importTimeline({ name, text });
    await expect(no('<fcpxml version="1.10"/>')).rejects.toThrow('newer Final Cut');
    await expect(no('hello')).rejects.toThrow('not an OTIO');
    await expect(no('{"a":1}')).rejects.toThrow('no timeline');
    await expect(no('<xmeml><a></xmeml>')).rejects.toThrow('damaged');
    await expect(no('x', 'cut.aaf')).rejects.toThrow('AAF');
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;&#65;&amp;</x>')).not.toThrow();
    expect(parseXml('<x>&#65;&amp;<![CDATA[<b>]]></x>').text).toBe('A&<b>');
  });
});
describe('files', () => {
  it('zips and unzips', async () => {
    const z = await zip([
      { name: 'a.txt', data: 'hello' },
      { name: 'media/ü.bin', data: new Blob([new Uint8Array(100000).fill(7)]) },
    ]);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(`${OUT}/t.zip`, new Uint8Array(await z.arrayBuffer()));
    const l = await unzip(z);
    expect(l.map((e) => e.name)).toEqual(['a.txt', 'media/ü.bin']);
    expect(await (await l[0]!.blob()).text()).toBe('hello');
    expect((await l[1]!.blob()).size).toBe(100000);
  });
  it('reads the timecode and reel in a camera file', async () => {
    const b = readFileSync(new URL('../fixtures/timecode.mov', import.meta.url));
    const t = await readTimecode(async (a, z) => new Uint8Array(b.subarray(a, z)));
    expect(t!.reel).toBe('A001C002');
    expect(toTimecode(Math.round(t!.start * t!.fps), rateOf(t!.fps))).toBe('01:02:03:04');
    expect(await readTimecode(async () => new Uint8Array(16))).toBe(null);
  });
});
describe('frame rates of EDLs', () => {
  it('guesses from the timecodes', async () => {
    const { guessRate } = await import('../../src/scene/interchange/edl');
    const tc = (n: number, max: number) =>
      Array.from({ length: n }, (_, i) => `01:00:00:${String(i % max).padStart(2, '0')}`).join(' ');
    expect(guessRate(tc(200, 24), 30)).toEqual({ fps: 24, sure: true });
    expect(guessRate(tc(200, 25), 30).fps).toBe(25);
    expect(guessRate(tc(8, 8), 30)).toEqual({ fps: 30, sure: false });
    expect(guessRate(tc(200, 24), 23.976).fps).toBe(23.976);
    expect(guessRate(`FCM: DROP FRAME\n${tc(5, 5)}`, 25).fps).toBe(29.97);
  });
});
