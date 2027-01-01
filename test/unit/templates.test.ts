import { describe, expect, it } from 'vitest';
import { parseTable } from '../../src/scene/templates/templates';
import { parseColor } from '../../src/scene/document/variables';
import { plain, shot, sound, track, type World, world } from './helpers/world';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
/** A title, a background shape and a video, on tracks of their own. */
async function film(): Promise<World & { title: number; box: number; video: number }> {
  const w = await world();
  const { B, E, engine } = w;
  const t1 = track(w);
  const t2 = track(w);
  const t3 = track(w);
  const video = shot(w, t1, 0, 6, { name: 'Footage' });
  const box = B.create('graphic', true);
  const title = B.create('text', true);
  B.setShape(box, B.createShape('rect', true));
  B.setFill(box, B.createFill('color', true));
  B.setSize(box, 400, 200);
  B.setDuration(box, 6);
  B.appendChild(t2, box);
  B.setFill(title, B.createFill('color', true));
  B.replaceText(title, 'Hello {{name}}');
  B.setDuration(title, 4);
  B.setName(title, 'Title');
  B.appendChild(t3, title);
  engine.runtime.probe = async (uri: string) => ({
    duration: uri.includes('short') ? 2 : 20,
    width: 1080,
    height: 1920,
    hasAudio: true,
  });
  engine.variable.setString('name', 'Ada');
  engine.editor.addUndoStep();
  engine.store.clearHistory();
  void E;
  return { ...w, title, box, video };
}

describe('variables', () => {
  it('drive the properties linked to them', async () => {
    const w = await film();
    const {
      engine: { variable: V, editor },
      B,
      title,
      box,
    } = w;
    V.setColor('brand', RED);
    B.setVariableBinding(box, 'fill/solid/color', 'brand');
    B.setVariableBinding(title, 'fill/color/value', 'brand');
    expect(B.getColor(box, 'fill/solid/color')).toEqual(RED);
    V.setColor('brand', BLUE);
    expect([B.getColor(box, 'fill/solid/color'), B.getTextColors(title)[0]]).toEqual([BLUE, BLUE]);
    expect(V.findAllUses({ key: 'brand' })).toHaveLength(2);
    expect(B.findAllReferencedVariables(title).sort()).toEqual(['brand', 'name']);
    V.setNumber('big', 200);
    B.setVariableBinding(title, 'text/fontSize', 'big');
    expect(B.getFloat(title, 'text/fontSize')).toBe(200);
    expect(() => B.setVariableBinding(title, 'text/fontSize', 'brand')).toThrow(/follows Number/);
    expect(() => B.setVariableBinding(title, 'text/text', 'name')).toThrow(/can't follow/);
    V.rename('brand', 'accent');
    expect(B.getVariableBinding(box, 'fill/solid/color')).toBe('accent');
    V.rename('name', 'who');
    expect(B.getString(title, 'text/text')).toBe('Hello {{who}}');
    expect(() => V.rename('who', 'accent')).toThrow(/already/);
    V.detachUses('who');
    expect(B.getString(title, 'text/text')).toBe('Hello Ada');
    V.remove('accent');
    expect(B.getVariableBinding(box, 'fill/solid/color')).toBeNull();
    expect(B.getColor(box, 'fill/solid/color')).toEqual(BLUE);
    expect(() => V.getColor('accent')).toThrow(/Unknown/);
    editor.addUndoStep();
    editor.undo();
    expect(V.findAllKeys()).toEqual(['name']);
    sound(w);
  });
  it('come in sets, and the scene’s own values stay', async () => {
    const {
      engine: { variable: V },
      B,
      box,
    } = await film();
    V.setColor('brand', RED);
    B.setVariableBinding(box, 'fill/solid/color', 'brand');
    const fr = V.createValueSet('Français');
    V.setString('name', 'Zoé', { set: fr });
    V.setColor('brand', BLUE, { set: fr });
    expect(V.getString('name')).toBe('Ada');
    V.setActiveValueSet(fr);
    expect([
      V.getString('name'),
      V.getString('name', { set: null }),
      B.getColor(box, 'fill/solid/color'),
    ]).toEqual(['Zoé', 'Ada', BLUE]);
    V.setString('name', 'Eve');
    expect(V.getString('name')).toBe('Zoé');
    V.setActiveValueSet(null);
    expect([V.getString('name'), B.getColor(box, 'fill/solid/color')]).toEqual(['Eve', RED]);
    expect(V.findValueSetByName('Français')).toBe(fr);
    V.destroyValueSet(fr);
    expect(V.findAllValueSets()).toEqual([]);
  });
  it('survive saving', async () => {
    const { engine, B, box } = await film();
    engine.variable.setColor('brand', RED);
    B.setVariableBinding(box, 'fill/solid/color', 'brand');
    await engine.scene.loadFromString(await engine.scene.saveToString());
    engine.variable.setColor('brand', BLUE);
    expect(B.getColor(box, 'fill/solid/color')).toEqual(BLUE);
  });
  it('read colors as people write them', () => {
    expect(parseColor('#f80')).toEqual({ r: 1, g: 136 / 255, b: 0, a: 1 });
    expect(parseColor('rgb(255, 0, 0)')).toEqual(RED);
    expect(() => parseColor('teal-ish')).toThrow(/not a color/);
  });
});

describe('a template', () => {
  it('lists what to fill in, and takes it', async () => {
    const w = await film();
    const { E, engine, B, video, title } = w;
    const T = E.templates;
    T.open(video);
    engine.variable.setColor('brand', RED);
    expect(T.fields().map((f) => [f.name, f.kind])).toEqual([
      ['name', 'text'],
      ['brand', 'color'],
      ['Footage', 'media'],
    ]);
    T.open(title);
    expect(T.fields().map((f) => f.name)).toContain('Title');
    await T.fill({ name: 'Grace', brand: '#0000ff', Footage: 'https://m.test/short.mp4' });
    const f = B.getFill(video)!;
    expect([
      engine.variable.getString('name'),
      engine.variable.getColor('brand'),
      B.getString(f, 'fill/video/fileURI'),
      B.getDuration(video),
      B.isLooping(f),
      B.getFrameWidth(video),
    ]).toEqual(['Grace', BLUE, 'https://m.test/short.mp4', 6, true, 1920]);
    await T.fill({ footage: 'https://m.test/p.png' });
    expect(B.getType(B.getFill(video)!)).toMatch(/fill\/image$/);
    expect(B.getDuration(video)).toBe(6);
    engine.editor.addUndoStep();
    sound(w);
    await expect(T.fill({ nam: 'x' })).rejects.toThrow(/no "nam". It has: name, brand/);
    await expect(T.fill({ Footage: 'https://m.test/a.mp3' })).rejects.toThrow(/picture or a video/);
  });
  it('fills in linked media everywhere it is used', async () => {
    const { E, engine, B, video } = await film();
    engine.variable.setImage('hero', 'https://m.test/v.mp4');
    B.setVariableBinding(B.getFill(video)!, 'fill/video/fileURI', 'hero');
    await E.templates.fill({ hero: 'https://m.test/new.mp4' });
    const f = B.getFill(video)!;
    expect([B.getString(f, 'fill/video/fileURI'), B.getAVResourceTotalDuration(f)]).toEqual([
      'https://m.test/new.mp4',
      20,
    ]);
  });
  it('goes into another project as a clip, a page or the whole thing', async () => {
    const a = await film();
    a.E.templates.open(a.title);
    const saved = await a.engine.scene.saveToString();
    const w = await world();
    const { engine, E, B } = w;
    const v = track(w);
    const old = shot(w, v, 0, 3);
    engine.editor.addUndoStep();
    const id = await E.templates.insert(saved, 2);
    engine.editor.addUndoStep();
    expect(w.ev.start(id)).toBe(2);
    expect(engine.scene.getPages()).toHaveLength(1);
    expect(engine.variable.getString('name')).toBe('Ada');
    expect(B.isValid(old)).toBe(true);
    expect(E.templates.fields().map((f) => f.name)).toEqual(['name', 'Title']);
    sound(w);
    await engine.scene.insertPageTemplateFromString(saved);
    expect(engine.scene.getPages()).toHaveLength(2);
    B.setSize(w.page, 1080, 1920);
    engine.editor.addUndoStep();
    await engine.scene.applyTemplateFromString(saved);
    const p = engine.scene.getCurrentPage()!;
    expect([B.getWidth(p), B.getHeight(p), engine.scene.getPages().length]).toEqual([1080, 1920, 1]);
    engine.editor.undo();
    expect(engine.scene.getPages()).toHaveLength(2);
  });
});

describe('locks', () => {
  it('let people change what is open and nothing else', async () => {
    const w = await film();
    const {
      engine: { editor, store, variable },
      engine,
      B,
      E,
      C,
      title,
      box,
      video,
    } = w;
    E.templates.open(title);
    E.templates.open(video);
    editor.addUndoStep();
    editor.setRole('Adopter');
    let said = '';
    store.on('locked', (s) => {
      said = String(s);
    });
    const was = plain(store.state);
    const step = (): unknown => {
      said = '';
      editor.addUndoStep();
      return said;
    };
    B.replaceText(title, 'My words');
    expect(step()).toBe('');
    expect(B.getString(title, 'text/text')).toBe('My words');
    editor.undo();
    expect(plain(store.state)).toEqual(was);
    for (const [f, scope] of [
      [() => B.setPositionX(title, 5), 'layer/move'],
      [() => B.setTextFontSize(title, 20), 'text/character'],
      [() => B.setOpacity(box, 0.5), 'layer/opacity'],
      [() => B.destroy(box), 'lifecycle/destroy'],
      [() => B.destroy(title), 'lifecycle/destroy'],
      [() => B.setDuration(video, 2), 'timeline/change'],
      [() => B.duplicate(box), 'editor/add'],
      [() => B.setFill(box, B.createFill('gradient/linear', true)), 'fill/changeType'],
      [() => B.setScopeEnabled(box, 'layer/move', true), 'template'],
      [() => B.appendEffect(video, B.createEffect('glow', true)), 'appearance/effect'],
      [() => B.destroy(B.getParent(box)!), 'lifecycle/destroy'],
    ] as [() => void, string][]) {
      f();
      expect(step(), scope).toBe(scope);
      expect(plain(store.state), scope).toEqual(was);
    }
    await E.templates.replace(video, 'https://m.test/mine.mp4');
    expect(step()).toBe('');
    await E.templates.replace(video, 'https://m.test/mine.jpg');
    expect(step()).toBe('');
    variable.setString('name', 'Me');
    expect(step()).toBe('');
    await expect(C.run('clip.move', { clip: box, start: 3 })).rejects.toThrow(/locked/);
    expect(B.isAllowedByScope(title, 'text/edit')).toBe(true);
    expect(B.isAllowedByScope(box, 'text/edit')).toBe(false);
    editor.setGlobalScope('editor/add', 'Allow');
    const mine = await C.run<number>('clip.text', { text: 'Mine', start: 0, duration: 1 });
    B.setPositionX(mine, 50);
    expect(step()).toBe('');
    B.destroy(mine);
    expect(step()).toBe('');
    editor.asCreator(() => B.setOpacity(box, 0.5));
    expect(B.getOpacity(box)).toBe(0.5);
    editor.setRole('Viewer');
    B.replaceText(title, 'no');
    expect(step()).toBe('text/edit');
    editor.setRole('Creator');
    B.setOpacity(box, 1);
    expect(step()).toBe('');
    expect(() => editor.setRole('Boss')).toThrow();
    void engine;
  });
  it('do nothing until something is marked', async () => {
    const {
      engine: { editor },
      B,
      box,
    } = await film();
    editor.setRole('Adopter');
    B.setOpacity(box, 0.2);
    editor.addUndoStep();
    expect(B.getOpacity(box)).toBe(0.2);
  });
});

it('reads tables as spreadsheets write them', () => {
  expect(parseTable('\uFEFFname,line\r\nAda,"Hello, ""you"""\r\n\r\nBob,"two\nlines"\r\n')).toEqual([
    { name: 'Ada', line: 'Hello, "you"' },
    { name: 'Bob', line: 'two\nlines' },
  ]);
  expect(parseTable('a;b\n1;2')).toEqual([{ a: '1', b: '2' }]);
  expect(() => parseTable('a,b')).toThrow(/at least one line/);
});
