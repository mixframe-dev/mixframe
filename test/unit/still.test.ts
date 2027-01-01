import { describe, expect, it } from 'vitest';
import { CreativeEngine } from '../../src/engine/creative-engine';
import { fitted, moved, resized } from '../../src/features/photo/crop-frame';
import { createSceneCommands } from '../../src/scene/command-context';
import { builtinCommands } from '../../src/scene/commands';

const picture = async () => {
  const engine = await CreativeEngine.init();
  engine.scene.createDesign({ page: { size: { width: 800, height: 600 } } });
  const { block } = engine;
  const page = engine.scene.getCurrentPage()!;
  const box = (x: number): number => {
    const id = block.create('graphic');
    block.setShape(id, block.createShape('rect'));
    block.setFill(id, block.createFill('color'));
    block.setSize(id, 100, 100);
    block.setPosition(id, x, 0);
    block.appendChild(page, id);
    return id;
  };
  return { engine, block, page, box };
};

describe('a scene without a timeline', () => {
  it('shows everything all the time, whatever times say', async () => {
    const { engine, block, box } = await picture();
    const ev = engine.runtime.evaluator;
    const [a, b] = [box(0), box(200)];
    block.setTimeOffset(b, 40);
    block.setDuration(b, 0.1);
    expect([ev.start(a), ev.start(b), ev.duration(a), ev.duration(b)]).toEqual([0, 0, 1, 1]);
  });
  it('keeps being one when it is saved, opened and undone', async () => {
    const { engine, block, box } = await picture();
    box(0);
    engine.editor.addUndoStep();
    const saved = await engine.scene.saveToString();
    engine.editor.undo();
    expect(engine.scene.getMode()).toBe('Design');
    expect(block.findByType('graphic')).toHaveLength(0);
    const other = await CreativeEngine.init();
    await other.scene.loadFromString(saved);
    expect(other.scene.getMode()).toBe('Design');
    expect(other.runtime.evaluator.still).toBe(true);
    expect(other.block.findByType('graphic')).toHaveLength(1);
  });
  it('leaves films as they are', async () => {
    const engine = await CreativeEngine.init();
    engine.scene.create('Free', { page: {} });
    expect(engine.runtime.evaluator.still).toBe(false);
  });
  it('is cropped without losing anything, and by commands alone', async () => {
    const { engine, block, page, box } = await picture();
    const id = block.create('graphic');
    block.setShape(id, block.createShape('rect'));
    block.setFill(id, block.createFill('image'));
    block.setSize(id, 800, 600);
    block.appendChild(page, id);
    const over = box(200);
    const commands = createSceneCommands(engine);
    commands.register(builtinCommands());
    await commands.run('image.crop', { x: 100, y: 50, width: 400, height: 300 });
    expect([block.getWidth(page), block.getHeight(page)]).toEqual([400, 300]);
    expect([block.getPositionX(id), block.getPositionY(id), block.getPositionX(over)]).toEqual([
      -100, -50, 100,
    ]);
    await commands.run('image.uncrop');
    expect([block.getWidth(page), block.getHeight(page)]).toEqual([800, 600]);
    expect([block.getPositionX(id), block.getPositionX(over)]).toEqual([0, 200]);
  });
  it('is the only kind that can be cropped this way', async () => {
    const engine = await CreativeEngine.init();
    engine.scene.create('Free', { page: {} });
    const commands = createSceneCommands(engine);
    commands.register(builtinCommands());
    await expect(commands.run('image.uncrop')).rejects.toThrow('Only for pictures');
  });
});

describe('a crop while it is dragged', () => {
  const page = { width: 800, height: 600 };
  const all = { x: 0, y: 0, ...page };
  it('stays on the picture', () => {
    const half = { x: 200, y: 150, width: 400, height: 300 };
    expect(moved(half, 900, -900, page)).toEqual({ ...half, x: 400, y: 0 });
    expect(resized(half, { x: 1, y: 1 }, 9000, 9000, page, null)).toEqual({
      x: 200,
      y: 150,
      width: 600,
      height: 450,
    });
    expect(resized(half, { x: -1, y: 0 }, 9000, 0, page, null)).toEqual({
      x: 592,
      y: 150,
      width: 8,
      height: 300,
    });
  });
  it('keeps a shape that was asked for', () => {
    expect(fitted(page, 1)).toEqual({ x: 100, y: 0, width: 600, height: 600 });
    for (const [x, y] of [
      [1, 1],
      [-1, 0],
      [0, -1],
      [-1, 1],
    ] as const) {
      for (const by of [-300, -40, 70, 5000]) {
        const r = resized(fitted(page, 16 / 9), { x, y }, by, by, page, 16 / 9);
        expect(r.width / r.height).toBeCloseTo(16 / 9, 6);
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(-1e-9);
        expect(r.x + r.width).toBeLessThanOrEqual(all.width + 1e-9);
        expect(r.y + r.height).toBeLessThanOrEqual(all.height + 1e-9);
      }
    }
  });
});
