import { beforeEach, describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine.entry';
import type { Block } from '../../src/scene/document/types';

let engine: CreativeEngine;
let page: number;
let main: number;
let title: number;
let bar: number;
let track: number;
const B = () => engine.block;
const tick = () => new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
const step = () => engine.editor.addUndoStep();
const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
const GREEN = { r: 0, g: 1, b: 0, a: 1 };
const kids = (id: number) => {
  const [b, t] = B().getChildren(id);
  return { bar: b!, title: t! };
};
const color = (id: number) => B().getColor(B().getFill(id)!, 'fill/color/value');
const paint = (id: number, c: typeof RED) => B().setColor(B().getFill(id)!, 'fill/color/value', c);
const newTrack = () => {
  const t = B().create('track', true);
  B().setBool(t, 'track/automaticallyManageBlockOffsets', false);
  B().appendChild(page, t);
  return t;
};
const use = (at: number) => {
  const i = B().createInstance(main);
  B().appendChild(track, i);
  B().setTimeOffset(i, at);
  return i;
};
/** No block belongs to nothing, unless it is an original that is only kept. */
const loose = () => {
  const all = engine.store.all();
  const used = new Set(
    all.flatMap((b: Block) => [
      b.fill,
      b.shape,
      b.blur,
      b.inAnimation,
      b.loopAnimation,
      b.outAnimation,
      b.transition,
      b.headTransition,
      b.tailTransition,
      ...b.effects,
      ...b.modifiers,
      ...b.children,
    ]),
  );
  return all
    .filter((b) => !used.has(b.id) && b.type !== 'scene' && !b.meta['nle/component'])
    .map((b) => b.type);
};
beforeEach(async () => {
  engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  page = engine.scene.getCurrentPage()!;
  track = newTrack();
  bar = B().create('graphic', true);
  B().setShape(bar, B().createShape('rect', true));
  B().setFill(bar, B().createFill('color', true));
  paint(bar, RED);
  B().setSize(bar, 600, 100);
  title = B().create('text', true);
  B().replaceText(title, 'Name');
  for (const x of [bar, title]) {
    B().appendChild(page, x);
    B().setDuration(x, 5);
  }
  main = B().group([bar, title]);
  B().appendChild(track, main);
  B().setTimeOffset(main, 0);
  B().setDuration(main, 5);
  step();
  B().convertToComponent(main);
  step();
});

describe('components', () => {
  it('copies follow the original, and keep what they changed', async () => {
    const a = use(10);
    const b = use(20);
    step();
    expect([B().isComponent(main), B().isInstance(a), B().getMainComponent(a), B().isInstance(main)]).toEqual(
      [true, true, main, false],
    );
    B().replaceText(kids(a).title, 'Ada');
    await tick();
    paint(bar, BLUE);
    B().setPositionY(main, 300);
    await tick();
    expect([color(kids(a).bar), color(kids(b).bar)]).toEqual([BLUE, BLUE]);
    expect(B().getPositionY(a)).toBe(300);
    paint(kids(a).bar, GREEN);
    await tick();
    paint(bar, RED);
    B().replaceText(title, 'Your name');
    step();
    expect([color(kids(a).bar), color(kids(b).bar)]).toEqual([GREEN, RED]);
    expect([a, b].map((x) => B().getString(kids(x).title, 'text/text'))).toEqual(['Ada', 'Your name']);
    expect([a, b].map((x) => B().getTimeOffset(x))).toEqual([10, 20]);
    expect(loose()).toEqual([]);
  });
  it('something set on a copy stays, even when the original passes through the same value', () => {
    const a = use(10);
    step();
    paint(kids(a).bar, BLUE);
    step();
    paint(bar, BLUE);
    step();
    paint(bar, GREEN);
    step();
    expect(color(kids(a).bar)).toEqual(BLUE);
  });
  it('length and place in time belong to each copy', () => {
    const a = use(10);
    step();
    B().setDuration(main, 3);
    B().setTimeOffset(main, 1);
    step();
    expect([B().getDuration(a), B().getTimeOffset(a)]).toEqual([5, 10]);
  });
  it('follows keyframes, effects, animations, and clips added to or taken from the original', () => {
    const a = use(10);
    step();
    const e = B().createEffect('gaussian-blur', true);
    B().appendEffect(bar, e);
    B().setInAnimation(main, B().createAnimation('fade', true));
    B().setTimedKeyframes(bar, 'opacity', [
      { time: 0, value: { type: 'Float', value: 0 } },
      { time: 1, value: { type: 'Float', value: 1 } },
    ] as never);
    step();
    expect([
      B().getEffects(kids(a).bar).length,
      B().getInAnimation(a) !== null,
      B().getTimedKeyframes(kids(a).bar, 'opacity').length,
    ]).toEqual([1, true, 2]);
    B().setFloat(e, 'effect/gaussian-blur/blurriness', 77);
    step();
    expect(B().getFloat(B().getEffects(kids(a).bar)[0]!, 'effect/gaussian-blur/blurriness')).toBe(77);
    const more = B().create('text', true);
    B().replaceText(more, 'Role');
    B().appendChild(main, more);
    step();
    expect(B().getChildren(a)).toHaveLength(3);
    B().destroy(bar);
    step();
    expect(
      B()
        .getChildren(a)
        .map((c) => B().getString(c, 'text/text')),
    ).toEqual(['Name', 'Role']);
    expect(loose()).toEqual([]);
  });
  it('an effect or a clip of its own on a copy stays', () => {
    const a = use(10);
    const b = use(20);
    step();
    B().appendEffect(kids(a).bar, B().createEffect('invert', true));
    B().destroy(kids(b).title);
    step();
    B().appendEffect(bar, B().createEffect('gaussian-blur', true));
    paint(bar, BLUE);
    step();
    expect(
      B()
        .getEffects(kids(a).bar)
        .map((e) => B().getType(e).split('/').pop()),
    ).toEqual(['invert']);
    expect(B().getChildren(b)).toHaveLength(1);
    expect(color(kids(a).bar)).toEqual(BLUE);
    expect(B().getEffects(kids(b).bar)).toHaveLength(1);
  });
  it('undo and redo take the copies along', () => {
    const a = use(10);
    step();
    paint(bar, BLUE);
    step();
    engine.editor.undo();
    expect([color(bar), color(kids(a).bar)]).toEqual([RED, RED]);
    engine.editor.redo();
    expect(color(kids(a).bar)).toEqual(BLUE);
    engine.editor.undo();
    paint(bar, GREEN);
    step();
    expect(color(kids(a).bar)).toEqual(GREEN);
    expect(engine.components.changes(a)).toEqual([]);
  });
  it('one step of undo each, not one for the original and one for the copies', async () => {
    use(10);
    step();
    const n = engine.store.steps;
    paint(bar, BLUE);
    step();
    await tick();
    step();
    expect(engine.store.steps).toBe(n + 1);
  });
  it('copy, paste, duplicate and split make more copies', () => {
    const a = B().duplicate(main);
    const b = B().split(a, 2);
    engine.edits.copy([main]);
    const [c] = engine.edits.paste(40);
    step();
    for (const x of [a, b, c!]) {
      expect(B().getMainComponent(x)).toBe(main);
    }
    paint(bar, BLUE);
    step();
    for (const x of [a, b, c!]) {
      expect(color(kids(x).bar)).toEqual(BLUE);
    }
    expect([B().getDuration(a), B().getDuration(b)]).toEqual([2, 3]);
  });
  it('the original can be deleted: the copies still have it to follow', () => {
    const a = use(10);
    const b = use(20);
    step();
    B().destroy(main);
    step();
    expect(B().isValid(main)).toBe(true);
    expect(B().getParent(main)).toBe(null);
    expect(B().getMainComponent(a)).toBe(main);
    paint(bar, BLUE);
    step();
    expect([color(kids(a).bar), color(kids(b).bar)]).toEqual([BLUE, BLUE]);
    engine.editor.undo();
    engine.editor.undo();
    expect(B().getParent(main)).toBe(track);
    engine.editor.redo();
    expect(B().getParent(main)).toBe(null);
    expect(engine.components.place(main, 50, true)).toBe(main);
    step();
    expect(engine.runtime.evaluator.start(main)).toBe(50);
  });
  it('an original nobody uses goes when it is deleted', () => {
    B().destroy(main);
    step();
    expect(engine.components.all()).toEqual([]);
    expect(loose()).toEqual([]);
  });
  it('a copy can go back, let go, or pass its look on', () => {
    const a = use(10);
    const b = use(20);
    step();
    paint(kids(a).bar, GREEN);
    B().replaceText(kids(a).title, 'Ada');
    B().replaceText(kids(b).title, 'Bob');
    B().setRotation(a, 1);
    B().appendEffect(a, B().createEffect('gaussian-blur', true));
    step();
    expect([engine.components.restyled(a), engine.components.restyled(b)]).toEqual([true, false]);
    engine.components.push(a);
    step();
    expect([
      color(bar),
      color(kids(b).bar),
      B().getRotation(b),
      B().getEffects(main).length,
      B().getEffects(b).length,
    ]).toEqual([GREEN, GREEN, 1, 1, 1]);
    expect([title, kids(a).title, kids(b).title].map((x) => B().getString(x, 'text/text'))).toEqual([
      'Name',
      'Ada',
      'Bob',
    ]);
    expect(engine.components.restyled(a)).toBe(false);
    B().removeEffect(main, 0);
    paint(bar, RED);
    step();
    expect([color(kids(a).bar), B().getEffects(a).length, B().getEffects(b).length]).toEqual([RED, 0, 0]);
    B().setPositionX(a, 99);
    B().destroy(kids(a).bar);
    step();
    B().resetInstance(a);
    step();
    expect([
      B().getPositionX(a),
      B().getChildren(a).length,
      B().getString(kids(a).title, 'text/text'),
      B().getTimeOffset(a),
    ]).toEqual([B().getPositionX(main), 2, 'Name', 10]);
    B().detachInstance(a);
    step();
    paint(bar, BLUE);
    step();
    expect([B().isInstance(a), color(kids(a).bar)]).toEqual([false, RED]);
    engine.components.release(main);
    step();
    expect([B().isComponent(main), B().isInstance(b)]).toEqual([false, false]);
    expect(
      engine.store
        .all()
        .some((x) => Object.keys(x.meta).some((k) => /^nle\/(component|instance|of|own)$/.test(k))),
    ).toBe(false);
    expect(loose()).toEqual([]);
  });
  it('has named properties that copies set as text', () => {
    const a = use(10);
    B().addComponentProperty(main, 'name', title, 'text/text');
    B().addComponentProperty(main, 'color', B().getFill(bar)!, 'fill/color/value');
    B().addComponentProperty(main, 'size', title, 'text/fontSize');
    step();
    expect(B().findAllComponentProperties(main)).toEqual(['color', 'name', 'size']);
    B().setComponentProperty(a, 'name', 'Ada');
    B().setComponentProperty(a, 'color', '#00ff00');
    B().setComponentProperty(a, 'size', '40');
    step();
    expect([
      B().getComponentProperty(a, 'name'),
      B().getComponentProperty(a, 'color'),
      B().getComponentProperty(a, 'size'),
    ]).toEqual(['Ada', '#00ff00ff', '40']);
    expect(B().getString(title, 'text/text')).toBe('Name');
    expect(() => B().setComponentProperty(a, 'size', 'big')).toThrow();
    expect(() => B().getComponentProperty(a, 'nope')).toThrow();
    expect(() => B().addComponentProperty(main, 'x', page, 'width')).toThrow();
  });
  it('an original can hold a copy of another', () => {
    const small = B().create('text', true);
    B().replaceText(small, 'dot');
    B().appendChild(newTrack(), small);
    B().setDuration(small, 5);
    step();
    B().convertToComponent(small);
    const inner = B().createInstance(small);
    B().appendChild(main, inner);
    step();
    const a = use(10);
    step();
    B().setFloat(small, 'text/fontSize', 123);
    step();
    expect(B().getFloat(B().getChildren(a)[2]!, 'text/fontSize')).toBe(123);
    expect(B().getFloat(inner, 'text/fontSize')).toBe(123);
    expect(B().isInstance(B().getChildren(a)[2]!)).toBe(false);
  });
  it('cannot hold itself', () => {
    const a = use(10);
    step();
    B().appendChild(main, a);
    step();
    expect(B().isInstance(a)).toBe(false);
    expect(engine.store.all().length).toBeLessThan(60);
  });
  it('survives saving and loading, and moves to another project', async () => {
    const a = use(10);
    B().replaceText(kids(a).title, 'Ada');
    step();
    const saved = await engine.scene.saveToString();
    await engine.scene.loadFromString(saved);
    const [m] = engine.components.all();
    const [i] = engine.components.instances(m!);
    paint(kids(m!).bar, BLUE);
    step();
    expect([color(kids(i!).bar), B().getString(kids(i!).title, 'text/text')]).toEqual([BLUE, 'Ada']);
    const n = engine.components.all().length;
    await engine.edits.templates.insert(saved, 60);
    step();
    await engine.edits.templates.insert(saved, 80);
    step();
    expect(engine.components.all().length).toBe(n + 2);
    for (const x of engine.components.all()) {
      const all = engine.components.instances(x);
      expect(all.length).toBeGreaterThan(0);
      paint(kids(x).bar, GREEN);
      step();
      for (const y of all) {
        expect(color(kids(y).bar)).toEqual(GREEN);
      }
    }
  });
  it('an original that is off the timeline is saved with its copies', async () => {
    const a = use(10);
    step();
    B().destroy(main);
    step();
    const saved = await engine.scene.saveToString();
    await engine.scene.loadFromString(saved);
    expect(await engine.scene.saveToString()).toBe(saved);
    const [m] = engine.components.all();
    expect(engine.components.instances(m!)).toEqual([a]);
    paint(kids(m!).bar, BLUE);
    step();
    expect(color(kids(a).bar)).toEqual(BLUE);
    B().destroy(a);
    step();
    expect((await engine.scene.saveToString()).includes('nle/component')).toBe(false);
  });
  it('refuses what makes no sense', () => {
    const s = B().create('audio', true);
    expect(() => B().convertToComponent(s)).toThrow();
    expect(() => B().createInstance(bar)).toThrow();
    expect(() => B().getMainComponent(bar)).toThrow();
    expect(() => B().convertToComponent(use(10))).toThrow();
  });
  it('taking the original apart leaves the copies whole', () => {
    const a = use(10);
    step();
    B().ungroup(main);
    paint(bar, BLUE);
    step();
    const m = B().getMainComponent(a);
    expect(B().getParent(m)).toBe(null);
    expect(kids(m).bar).not.toBe(bar);
    expect([color(bar), color(kids(m).bar), color(kids(a).bar)]).toEqual([BLUE, RED, RED]);
    paint(kids(m).bar, GREEN);
    step();
    expect([color(bar), color(kids(a).bar)]).toEqual([BLUE, GREEN]);
    expect(new Set(engine.store.all().map((b) => b.uuid)).size).toBe(engine.store.all().length);
  });
  it('holds together under random edits, undo and redo', () => {
    for (let seed = 1; seed <= 40; seed++) {
      let n = seed * 7919;
      const rnd = (k: number): number => {
        n = (n * 1103515245 + 12345) % 2147483648;
        return Math.floor((n / 2147483648) * k);
      };
      const pick = <T>(l: T[]): T => l[rnd(l.length)]!;
      const tops = () =>
        engine.store
          .all()
          .filter((b) => (b.meta['nle/component'] || b.meta['nle/instance']) && b.parent !== null)
          .map((b) => b.id);
      const log: string[] = [];
      const words = (s: object): string => JSON.stringify(s);
      const check = (what: string): void => {
        const note = `seed ${seed}: ${log.slice(-6).join(', ')} (${what})`;
        expect(loose(), note).toEqual([]);
        for (const b of engine.store.all()) {
          for (const x of [b.fill, b.shape, b.blur, b.inAnimation, ...b.effects, ...b.children]) {
            if (x !== null) {
              expect(B().isValid(x), note).toBe(true);
            }
          }
          for (const c of b.children) {
            expect(B().getParent(c), note).toBe(b.id);
          }
        }
        const pair = (i: number, m: number, top: boolean): void => {
          const x = engine.store.get(i);
          const y = engine.store.get(m);
          const own = new Set(JSON.parse(x.meta['nle/own'] ?? '[]') as string[]);
          for (const k of ['opacity', 'rotation', 'position/x', 'fill/color/value', 'text/text', 'width']) {
            if (!own.has(k)) {
              expect(words([x.props[k]]), `${note} ${k}`).toBe(words([y.props[k]]));
            }
          }
          if (!own.has('#effects')) {
            expect(x.effects.length, note).toBe(y.effects.length);
          }
          if (!own.has('#children')) {
            expect(x.children.length, note).toBe(y.children.length);
          }
          for (const slot of ['children', 'effects'] as const) {
            if (!own.has(`#${slot}`)) {
              x[slot].forEach((c, j) => pair(c, y[slot][j]!, false));
            }
          }
          if (!own.has('#fill') && x.fill !== null) {
            pair(x.fill, y.fill!, false);
          }
          void top;
        };
        for (const i of engine.components.all().flatMap((m) => engine.components.instances(m))) {
          pair(i, B().getMainComponent(i), true);
        }
      };
      for (let t = 0; t < 30; t++) {
        const l = tops();
        if (!l.length) {
          break;
        }
        const top = pick(l);
        const inside = pick([top, ...B().getChildren(top)]);
        const acts: [string, () => void][] = [
          ['opacity', () => B().setOpacity(inside, rnd(100) / 100)],
          ['turn', () => B().setRotation(inside, rnd(6))],
          [
            'paint',
            () => {
              const f = B().getFill(inside);
              if (f !== null && B().getType(f).endsWith('color')) {
                paint(inside, pick([RED, GREEN, BLUE]));
              }
            },
          ],
          [
            'effect',
            () => B().appendEffect(inside, B().createEffect(pick(['invert', 'gaussian-blur']), true)),
          ],
          [
            'no effect',
            () => {
              if (B().getEffects(inside).length) {
                B().removeEffect(inside, 0);
              }
            },
          ],
          [
            'words',
            () => {
              if (B().getType(inside).endsWith('text')) {
                B().replaceText(inside, `w${rnd(99)}`);
              }
            },
          ],
          [
            'copy',
            () => {
              const c = B().duplicate(top);
              B().setTimeOffset(c, rnd(100));
            },
          ],
          ['delete', () => B().destroy(inside)],
          [
            'add',
            () => {
              if (B().getType(top).endsWith('group')) {
                const x = B().create('text', true);
                B().replaceText(x, 'new');
                B().appendChild(top, x);
              }
            },
          ],
          [
            'push',
            () => {
              if (B().isInstance(top)) {
                engine.components.push(top);
              }
            },
          ],
          [
            'reset',
            () => {
              if (B().isInstance(top)) {
                B().resetInstance(top);
              }
            },
          ],
          [
            'detach',
            () => {
              if (B().isInstance(top) && l.length > 3) {
                B().detachInstance(top);
              }
            },
          ],
          [
            'ungroup',
            () => {
              if (rnd(4) === 0 && B().getType(top).endsWith('group')) {
                B().ungroup(top);
              }
            },
          ],
          ['undo', () => engine.editor.undo()],
          [
            'redo',
            () => {
              if (engine.editor.canRedo()) {
                engine.editor.redo();
              }
            },
          ],
        ];
        const [name, run] = pick(acts);
        log.push(name);
        run();
        step();
        check('after');
        const now = words(engine.store.state.blocks);
        if (engine.editor.canUndo()) {
          engine.editor.undo();
          check('undone');
          engine.editor.redo();
          expect(words(engine.store.state.blocks), `seed ${seed} redo ${name}`).toBe(now);
        }
      }
    }
  });
});
