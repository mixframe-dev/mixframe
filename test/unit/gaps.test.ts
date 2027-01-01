import { beforeEach, describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import { soundOf, splitTrack, trackSrc } from '../../src/scene/sound/soundtracks';
import { pickSource } from '../../src/scene/document/source-sets';
import { compile } from '../../src/render/compile';
import { pointsOf } from '../../src/scene/masks/mask';

let engine: CreativeEngine;
let page: number;
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
});
function clip(kind: 'image' | 'video', uri: string, start = 0, duration = 4) {
  const B = engine.block;
  const t = B.create('track', true);
  const id = B.create('graphic', true);
  const f = B.createFill(kind, true);
  B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
  B.appendChild(page, t);
  B.setShape(id, B.createShape('rect', true));
  B.setFill(id, f);
  B.setSize(id, 1920, 1080);
  if (kind === 'video') {
    B.setString(f, 'fill/video/fileURI', uri);
    B.setDouble(f, 'fill/video/totalDuration', 10);
    B.setTrimLength(f, duration);
  } else {
    B.setString(f, 'fill/image/imageFileURI', uri);
  }
  B.setDuration(id, duration);
  B.appendChild(t, id);
  B.setTimeOffset(id, start);
  return [id, f, t] as const;
}
describe('page length from one block', () => {
  it('ends the page where the block ends, follows it, and lets go', async () => {
    const B = engine.block;
    const [a] = clip('video', 'a.mp4', 0, 4);
    const [b] = clip('video', 'b.mp4', 2, 8);
    expect(B.getDuration(page)).toBe(10);
    expect(B.supportsPageDurationSource(page, a)).toBe(true);
    expect(B.supportsPageDurationSource(page, page)).toBe(false);
    expect(() => B.setPageDurationSource(page, B.create('text', true))).toThrow();
    B.setPageDurationSource(page, a);
    expect(B.getDuration(page)).toBe(4);
    expect([B.isPageDurationSource(a), B.isPageDurationSource(b)]).toEqual([true, false]);
    B.setTimeOffset(a, 1);
    expect(B.getDuration(page)).toBe(5);
    expect(
      Math.max(
        ...Object.values(compile(engine.runtime.evaluator, page).clips).map((c) => c.startUs + c.durationUs),
      ),
    ).toBe(5e6);
    const saved = await engine.scene.saveToString();
    B.setPageDurationSource(page, b);
    expect([B.getDuration(page), B.isPageDurationSource(a)]).toEqual([10, false]);
    B.destroy(b);
    expect(B.getDuration(page)).toBe(5);
    await engine.scene.loadFromString(saved);
    expect(B.getDuration(engine.scene.getCurrentPage()!)).toBe(5);
    B.removePageDurationSource(engine.scene.getCurrentPage()!);
    expect(B.getDuration(engine.scene.getCurrentPage()!)).toBe(10);
  });
});
describe('one file in several sizes', () => {
  const S = [
    { uri: 's.jpg', width: 480, height: 270 },
    { uri: 'l.jpg', width: 3840, height: 2160 },
    { uri: 'm.jpg', width: 1920, height: 1080 },
  ];
  const K = 'fill/image/sourceSet';
  it('picks the smallest that is sharp, and the largest is the block’s file', () => {
    const B = engine.block;
    const ev = engine.runtime.evaluator;
    const [id, f] = clip('image', 'x.jpg');
    B.setSourceSet(id, K, S);
    expect(B.getSourceSet(f, K)).toEqual(S);
    expect(B.getString(f, 'fill/image/imageFileURI')).toBe('l.jpg');
    expect([0.2, 1, 1.5, Infinity].map((k) => pickSource(ev, id, f, k))).toEqual([
      's.jpg',
      'm.jpg',
      'l.jpg',
      'l.jpg',
    ]);
    B.setSize(id, 480, 270);
    expect(pickSource(ev, id, f, 1)).toBe('s.jpg');
    B.setTimedKeyframes(id, 'width', [
      { time: 0, value: { type: 'Float', value: 480 } },
      { time: 4, value: { type: 'Float', value: 1900 } },
    ]);
    expect(pickSource(ev, id, f, 1), 'it grows').toBe('m.jpg');
  });
  it('travels with copies and moved files, and a new file ends it', () => {
    const B = engine.block;
    const [id, f] = clip('image', 'x.jpg');
    B.setSourceSet(f, K, S);
    engine.editor.relocateResource('s.jpg', 't.jpg');
    expect(B.getSourceSet(f, K)[0]!.uri).toBe('t.jpg');
    expect(engine.editor.findAllMediaURIs()).toEqual(expect.arrayContaining(['t.jpg', 'm.jpg', 'l.jpg']));
    expect(B.getSourceSet(B.duplicate(id), K)).toHaveLength(3);
    B.setString(f, 'fill/image/imageFileURI', 'new.jpg');
    expect(B.getSourceSet(f, K)).toEqual([]);
    expect(() => B.setSourceSet(f, K, [{ uri: '', width: 1, height: 1 }])).toThrow();
    expect(() => B.getSourceSet(f, 'fill/video/sourceSet')).toThrow();
  });
  it('plays small video and exports large', () => {
    const B = engine.block;
    const [, f] = clip('video', 'x.mp4');
    B.setSourceSet(
      f,
      'fill/video/sourceSet',
      S.map((s) => ({ ...s, uri: s.uri.replace('jpg', 'mp4') })),
    );
    expect(B.getVideoWidth(f)).toBe(3840);
    const src = (scale?: number) =>
      Object.values(
        compile(engine.runtime.evaluator, page, undefined, undefined, scale ? { scale } : {}).assets,
      ).map((a) => a.src);
    expect(src(0.2)).toEqual(['s.mp4']);
    expect(src()).toEqual(['l.mp4']);
  });
});
describe('several soundtracks', () => {
  const info = (n: number) =>
    Array.from({ length: n }, (_, trackIndex) => ({
      trackIndex,
      audioCodec: 'mp4a.40.2',
      channels: 2,
      sampleRate: 48000,
      audioDuration: 10,
      numAudioPackets: 469,
      numAudioFrames: 480000,
      trackName: '',
      language: 'und',
    }));
  const read = (uri: string, n: number) =>
    (engine.runtime as unknown as { heard: Map<string, unknown> }).heard.set(uri, info(n));
  it('writes the choice into the address and reads it back', () => {
    expect(splitTrack(trackSrc('blob:x:1', 2))).toEqual({ uri: 'blob:x:1', index: 2 });
    expect(splitTrack('blob:x')).toEqual({ uri: 'blob:x', index: -1 });
    expect(trackSrc('a', -1)).toBe('a');
  });
  it('makes a clip for any or all of them', () => {
    const B = engine.block;
    const [, f] = clip('video', 'a.mp4');
    expect(() => B.getAudioTrackCountFromVideo(f)).toThrow(/forceLoadAVResource/);
    read('a.mp4', 3);
    expect(B.getAudioTrackCountFromVideo(f)).toBe(3);
    expect(B.getAudioInfoFromVideo(f)[2]!.trackIndex).toBe(2);
    const two = B.createAudioFromVideo(f, 1);
    expect([B.getInt(two, 'audio/trackIndex'), B.getDuration(two), B.isMuted(f)]).toEqual([1, 4, true]);
    expect(soundOf(engine.runtime.evaluator, two)).toBe('track:1:a.mp4');
    expect(() => B.createAudioFromVideo(f, 3)).toThrow(/3 soundtracks/);
    B.setMuted(f, false);
    expect(
      B.createAudiosFromVideo(f, { muteOriginalVideo: false }).map((a) => B.getInt(a, 'audio/trackIndex')),
    ).toEqual([0, 1, 2]);
    expect(B.isMuted(f)).toBe(false);
  });
  it('detaches all of them, linked, on tracks of their own', () => {
    const B = engine.block;
    const [id] = clip('video', 'a.mp4', 1);
    read('a.mp4', 2);
    const a = engine.edits.cuts.detachAudio(id);
    const all = engine.edits.cuts.linked(id);
    expect(all).toHaveLength(3);
    expect(all).toContain(a);
    const sounds = all.filter((x) => x !== id);
    expect(sounds.map((x) => B.getInt(x, 'audio/trackIndex')).sort()).toEqual([0, 1]);
    expect(new Set(sounds.map((x) => B.getParent(x))).size).toBe(2);
    expect(sounds.map((x) => B.getTimeOffset(x))).toEqual([1, 1]);
    const assets = Object.values(compile(engine.runtime.evaluator, page).assets).map((x) => x.src);
    expect(assets).toEqual(expect.arrayContaining(['track:0:a.mp4', 'track:1:a.mp4']));
  });
});
describe('masks and text animators by their other names', () => {
  it('adds, orders and removes masks beside other modifiers', () => {
    const B = engine.block;
    const [id] = clip('video', 'a.mp4');
    B.appendModifier(id, B.createModifier('trim', true));
    const a = B.createMask();
    const b = B.createMask();
    B.setShape(a, B.createShape('ellipse', true));
    B.appendMask(id, a);
    B.insertMask(id, b, 0);
    expect(B.getMasks(id)).toEqual([b, a]);
    expect(B.getModifiers(id)).toHaveLength(3);
    B.setEnum(a, 'mask/mode', 'Subtract');
    B.setFloat(a, 'mask/feather', 30);
    B.setBool(a, 'mask/inverted', true);
    expect([
      B.getEnum(a, 'modifier/mask/mode'),
      B.getFloat(a, 'modifier/mask/feather'),
      B.getBool(a, 'mask/inverted'),
    ]).toEqual(['Subtract', 30, true]);
    expect(B.getPropertyType('mask/opacity')).toBe('Float');
    expect(B.getEnumValues('mask/mode')).toEqual([
      'Add',
      'Subtract',
      'Intersect',
      'Lighten',
      'Darken',
      'Difference',
    ]);
    B.setTimedKeyframes(a, 'mask/opacity', [{ time: 0, value: { type: 'Float', value: 0 } }]);
    expect(B.getTimedKeyframes(a, 'modifier/mask/opacity')).toHaveLength(1);
    const ev = engine.runtime.evaluator;
    expect(pointsOf(ev, a, 0)).toHaveLength(4);
    expect(pointsOf(ev, b, 0)).toEqual([]);
    B.setShape(a, B.createShape('star', true));
    expect(pointsOf(ev, a, 0).length).toBe(2 * B.getInt(B.getShape(a)!, 'shape/star/points'));
    B.removeMask(id, 0);
    expect(B.getMasks(id)).toEqual([a]);
    expect(B.isValid(b)).toBe(true);
    expect(() => B.removeMask(id, 5)).toThrow();
    expect(() => B.appendMask(id, B.createShape('rect', true))).toThrow();
    B.setFloat(a, 'mask/expansion', 3);
    expect(B.getFloat(a, 'modifier/mask/expansion')).toBe(3);
    const copy = B.duplicate(id);
    expect(B.getType(B.getShape(B.getMasks(copy)[0]!)!)).toMatch(/star$/);
  });
  it('animates a range of letters', () => {
    const B = engine.block;
    const t = B.create('text', true);
    B.replaceText(t, 'Hello you');
    B.appendChild(page, t);
    const a = B.createTextAnimator();
    expect(B.supportsTextAnimators(t)).toBe(true);
    expect(() => B.getTextAnimators(clip('image', 'x')[0])).toThrow();
    B.setFloat(a, 'text_animator/positionY', -20);
    B.setFloat(a, 'text_animator/selectorEnd', 0.5);
    B.setEnum(a, 'text_animator/selectorBasedOn', 'Words');
    B.setBool(a, 'text_animator/selectorRandomize', true);
    B.appendTextAnimator(t, a);
    expect([
      B.getFloat(a, 'modifier/text/y'),
      B.getEnum(a, 'modifier/text/unit'),
      B.getEnum(a, 'text_animator/selectorBasedOn'),
      B.getEnum(a, 'modifier/text/order'),
      B.getBool(a, 'text_animator/selectorRandomize'),
    ]).toEqual([-20, 'Word', 'Words', 'Random', true]);
    expect(B.getPropertyType('text_animator/selectorRandomize')).toBe('Bool');
    expect(() => B.setEnum(a, 'text_animator/selectorBasedOn', 'Verses')).toThrow(/Characters, Words, Lines/);
    expect(() => B.appendTextAnimator(t, a)).toThrow(/already/);
    const b = B.createTextAnimator();
    B.insertTextAnimator(t, b, 0);
    expect(B.getTextAnimators(t)).toEqual([b, a]);
    B.removeTextAnimator(t, 0);
    expect([B.getTextAnimators(t), B.isValid(b)]).toEqual([[a], true]);
  });
});
describe('one block on its own', () => {
  it('stands the others still, silences them, and leaves the playhead', () => {
    const [a, f] = clip('video', 'a.mp4', 0, 4);
    const [b] = clip('video', 'b.mp4', 1, 4);
    const ev = engine.runtime.evaluator;
    const solo = new Set([a]);
    const doc = compile(ev, page, undefined, undefined, { solo: { has: (id) => solo.has(id), at: 2 } });
    const of = (id: number) => Object.values(doc.clips).find((c) => c.id.startsWith(`b${id}.`)) as any;
    expect(of(b)).toMatchObject({ speed: 0, volume: 0, startUs: 0, trimStartUs: 1e6 });
    expect(of(a).volume).toBe(1);
    expect(of(a).speed).toBeUndefined();
    expect(() => engine.block.setSoloPlaybackEnabled(page, true)).toThrow();
    expect(engine.block.isSoloPlaybackEnabled(f)).toBe(false);
    expect(engine.block.isForceMuted(f)).toBe(false);
  });
});
