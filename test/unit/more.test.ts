import { beforeEach, describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';

let engine: CreativeEngine;
let page: number;
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
});
const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
function box(x: number, w = 100, color = RED, parent = page) {
  const B = engine.block;
  const id = B.create('graphic', true);
  const f = B.createFill('color', true);
  B.setShape(id, B.createShape('rect', true));
  B.setFill(id, f);
  B.setColor(f, 'fill/color/value', color);
  B.setSize(id, w, 100);
  B.setPosition(id, x, 50);
  B.appendChild(parent, id);
  B.setDuration(id, 5);
  return id;
}
function footage(start: number, duration = 4) {
  const B = engine.block;
  const t = B.create('track', true);
  B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
  B.appendChild(page, t);
  const id = box(0, 1920, RED, t);
  const f = B.createFill('video', true);
  B.setString(f, 'fill/video/fileURI', 'a.mp4');
  B.setDouble(f, 'fill/video/totalDuration', 60);
  B.setTrimOffset(f, 2);
  B.setTrimLength(f, duration);
  B.setFill(id, f);
  B.setTimeOffset(id, start);
  B.setDuration(id, duration);
  return id;
}
const round = (l: number[]) => l.map((v) => Math.round(v * 100) / 100 + 0);

describe('corner pins as eight numbers', () => {
  it('go in and out, on a clip that is moved and turned', () => {
    const B = engine.block;
    const id = box(100);
    B.setRotation(id, 0.4);
    expect(B.hasCornerPin(id)).toBe(false);
    const rest = B.getCornerPin(id);
    expect(rest).toHaveLength(8);
    const quad = [120, 60, 230, 90, 210, 190, 90, 150];
    B.setCornerPin(id, quad);
    expect(B.hasCornerPin(id)).toBe(true);
    expect(round(B.getCornerPin(id))).toEqual(quad);
    B.resetCornerPin(id);
    expect(B.hasCornerPin(id)).toBe(false);
    expect(round(B.getCornerPin(id))).toEqual(round(rest));
    expect(() => B.setCornerPin(id, [0, 0, 100, 0, 200, 0, 300, 0])).toThrow();
    expect(() => B.setCornerPin(id, [1, 2])).toThrow();
  });
});
describe('blocks on their own', () => {
  it('come back from text, here and in another scene, with effects, keyframes and children', async () => {
    const B = engine.block;
    const a = box(10);
    const b = box(300, 80, BLUE);
    const g = B.group([a, b]);
    const fx = B.createEffect('gaussian-blur', true);
    B.setFloat(fx, 'effect/gaussian-blur/blurriness', 12);
    B.appendEffect(b, fx);
    B.setTimedKeyframes(a, 'opacity', [
      { time: 0, value: { type: 'Float', value: 0 } },
      { time: 1, value: { type: 'Float', value: 1 } },
    ] as never);
    const saved = await B.saveToString([g]);
    const other = await CreativeEngine.init();
    other.scene.create('Free', { styled: true, page: { size: { width: 100, height: 100 } } });
    const O = other.block;
    const [id] = await O.loadFromString(saved);
    expect(O.getParent(id!)).toBe(null);
    O.appendChild(other.scene.getCurrentPage()!, id!);
    const [c, d] = O.getChildren(id!);
    expect(O.getTimedKeyframes(c!, 'opacity')).toHaveLength(2);
    expect(O.getFloat(O.getEffects(d!)[0]!, 'effect/gaussian-blur/blurriness')).toBe(12);
    // A mask or parent that was left behind must not turn into whatever has its number over there.
    B.setMatte(b, a);
    const [lone] = await O.loadFromString(await B.saveToString([b]));
    expect(other.store.get(lone!).matte).toBe(null);
    const [again] = await B.loadFromString(saved);
    expect(again).not.toBe(g);
    await expect(B.loadFromString('{}')).rejects.toThrow();
    await expect(B.loadFromString('nope')).rejects.toThrow();
  });
});
describe('spreading out', () => {
  it('leaves equal gaps and keeps the outer two', () => {
    const B = engine.block;
    const a = box(0, 100);
    const c = box(900, 100);
    const b = box(120, 200);
    expect(B.isDistributable([a, b])).toBe(false);
    expect(() => B.distributeHorizontally([a, b])).toThrow();
    B.distributeHorizontally([b, c, a]);
    expect([a, b, c].map((x) => B.getPositionX(x))).toEqual([0, 400, 900]);
  });
});
describe('colors', () => {
  it('are listed once, found and replaced in fills, strokes and gradients', () => {
    const B = engine.block;
    const a = box(0);
    const b = box(200, 100, BLUE);
    const g = box(400);
    const f = B.createFill('gradient/linear', true);
    B.setFill(g, f);
    B.setGradientColorStops(f, 'fill/gradient/colors', [
      { color: RED, stop: 0 },
      { color: BLUE, stop: 1 },
    ]);
    B.setStrokeEnabled(b, true);
    B.setStrokeColor(b, RED);
    const mine = B.getUsedColors(page);
    expect(mine.filter((c) => c.r === 1 && c.g === 0)).toHaveLength(1);
    expect(B.findBlocksByColor(page, RED).sort()).toEqual([a, b, g].sort());
    const GREEN = { r: 0, g: 1, b: 0, a: 1 };
    B.replaceColor(page, RED, GREEN);
    expect(B.findBlocksByColor(page, RED)).toEqual([]);
    expect(B.findBlocksByColor(page, GREEN).sort()).toEqual([a, b, g].sort());
    expect(B.getGradientColorStops(f, 'fill/gradient/colors')[1]!.color).toMatchObject(BLUE);
  });
});
describe('undo transactions', () => {
  it('join steps, nest, and refuse undo while open', () => {
    const B = engine.block;
    const D = engine.editor;
    const a = box(0);
    D.addUndoStep();
    const steps = engine.store.steps;
    D.beginUndoTransaction();
    B.setPositionX(a, 10);
    D.addUndoStep();
    D.beginUndoTransaction();
    B.setPositionX(a, 20);
    D.addUndoStep();
    D.endUndoTransaction();
    expect(D.canUndo()).toBe(false);
    expect(() => D.undo()).toThrow();
    B.setPositionX(a, 30);
    D.endUndoTransaction();
    expect(engine.store.steps).toBe(steps + 1);
    D.undo();
    expect(B.getPositionX(a)).toBe(0);
    D.redo();
    expect(B.getPositionX(a)).toBe(30);
    expect(() => D.endUndoTransaction()).toThrow();
  });
  it('drops the last step and keeps what it did', () => {
    const B = engine.block;
    const D = engine.editor;
    const a = box(0);
    D.addUndoStep();
    B.setPositionX(a, 5);
    D.addUndoStep();
    B.setPositionX(a, 9);
    D.addUndoStep();
    D.removeUndoStep();
    expect(B.getPositionX(a)).toBe(9);
    D.undo();
    expect(B.getPositionX(a)).toBe(0);
  });
});
describe('files', () => {
  it('move to another address in the scene and in its history', () => {
    const B = engine.block;
    const D = engine.editor;
    const id = footage(0);
    const f = B.getFill(id)!;
    D.addUndoStep();
    B.setOpacity(id, 0.5);
    D.addUndoStep();
    expect(D.findAllMediaURIs()).toEqual(['a.mp4']);
    D.relocateResource('a.mp4', 'https://cdn/a.mp4');
    expect(B.getString(f, 'fill/video/fileURI')).toBe('https://cdn/a.mp4');
    D.undo();
    expect(B.getOpacity(id)).toBe(1);
    expect(B.getString(f, 'fill/video/fileURI')).toBe('https://cdn/a.mp4');
  });
  it('can be bytes made in the page', async () => {
    const D = engine.editor;
    const u = D.createBuffer();
    D.setBufferData(u, 2, new Uint8Array([7, 8]));
    expect([...D.getBufferData(u, 0, 4)]).toEqual([0, 0, 7, 8]);
    D.setBufferLength(u, 3);
    expect(D.getBufferLength(u)).toBe(3);
    expect([...(await D.getResourceBytes(u))]).toEqual([0, 0, 7]);
    engine.block.setString(engine.block.getFill(footage(0))!, 'fill/video/fileURI', u);
    expect(D.findAllTransientResources()).toEqual([{ URL: u, size: 3 }]);
    D.destroyBuffer(u);
    expect(() => D.getBufferLength(u)).toThrow();
  });
});
describe('sound out of a video', () => {
  it('makes a clip with the same part of the file', () => {
    const B = engine.block;
    const id = footage(3);
    const a = B.createAudioFromVideo(B.getFill(id)!, 0, { muteOriginalVideo: true });
    expect([B.getTrimOffset(a), B.getTrimLength(a), B.getDuration(a), B.isMuted(B.getFill(id)!)]).toEqual([
      2,
      4,
      4,
      true,
    ]);
    expect(() => B.createAudioFromVideo(B.getFill(id)!, 1)).toThrow();
  });
});
describe('asset middlewares and shelves', () => {
  it('run newest first and can change or stop an asset', async () => {
    const A = engine.asset;
    const seen: string[] = [];
    await A.addLocalAssetSourceFromJSONString(
      JSON.stringify({
        id: 'my',
        assets: [{ id: 'one', label: { en: 'One' }, meta: { uri: '{{base_url}}/one.png' } }, { id: 'two' }],
      }),
      'https://cdn/x',
      { matcher: ['o*'] },
    );
    const { assets } = await A.findAssets('my', { page: 0, perPage: 10 });
    expect(assets.map((a) => [a.id, a.label, a.meta?.uri])).toEqual([
      ['one', 'One', 'https://cdn/x/one.png'],
    ]);
    const off = A.registerApplyMiddleware(async (s, a, next) => {
      seen.push('old');
      return next(s, a);
    });
    A.registerApplyMiddleware(async (s, a, next) => {
      seen.push('new');
      return a.id === 'stop' ? undefined : next(s, a);
    });
    expect(await A.apply('my', { id: 'stop' } as never)).toBe(undefined);
    expect(seen).toEqual(['new']);
    off();
  });
});
describe('paste attributes', () => {
  it('carries looks, keyframes and sound, and leaves footage and place alone', () => {
    const B = engine.block;
    const E = engine.edits;
    const a = footage(0);
    const b = footage(10, 6);
    const fx = B.createEffect('vignette', true);
    B.appendEffect(a, B.createEffect('gaussian-blur', true));
    B.appendEffect(b, fx);
    B.setRotation(a, 1);
    B.setOpacity(a, 0.4);
    B.setVolume(B.getFill(a)!, 0.2);
    B.setPlaybackSpeed(B.getFill(a)!, 2);
    B.setTimedKeyframes(a, 'position/x', [
      { time: 0, value: { type: 'Float', value: 0 } },
      { time: 2, value: { type: 'Float', value: 50 } },
    ] as never);
    B.setTrimOffset(B.getFill(b)!, 9);
    E.copy([a]);
    B.destroy(a);
    const count = engine.store.all().length;
    expect(E.attributesFor([b])).toEqual(['motion', 'opacity', 'crop', 'effects', 'style', 'sound', 'speed']);
    expect(E.pasteAttributes([b])).toEqual(['motion', 'opacity', 'crop', 'effects', 'style', 'sound']);
    expect([
      B.getRotation(b),
      B.getOpacity(b),
      B.getVolume(B.getFill(b)!),
      B.getTimedKeyframes(b, 'position/x').length,
    ]).toEqual([1, 0.4, 0.2, 2]);
    expect(B.getEffects(b).map((e) => B.getType(e).split('/').pop())).toEqual(['gaussian-blur']);
    expect(B.isValid(fx)).toBe(false);
    expect([
      B.getTimeOffset(b),
      B.getDuration(b),
      B.getTrimOffset(B.getFill(b)!),
      B.getPlaybackSpeed(B.getFill(b)!),
    ]).toEqual([10, 6, 9, 1]);
    expect(engine.store.all().length).toBe(count); // Nothing is left lying about.
    E.pasteAttributes([b], ['speed']);
    expect([B.getPlaybackSpeed(B.getFill(b)!), B.getDuration(b)]).toEqual([2, 3]);
  });
  it('says so when nothing was copied', () => {
    const b = footage(0);
    expect(engine.edits.attributesFor([b])).toEqual([]);
    expect(() => engine.edits.pasteAttributes([b])).toThrow('Copy a clip first');
  });
});
