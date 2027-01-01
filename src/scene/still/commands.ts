/** Commands for pages without a timeline: pictures, and later the pages of a document. */
import { EngineError } from '../../core/errors';
import type { SceneCommand, SceneCommandContext } from '../command-context';
import { BLEND_MODES } from '../document/schema';
import type { DesignBlockId } from '../document/types';
import { cover, type Frame, place, reframe, turn } from './geometry';

type Id = DesignBlockId;
type Context = SceneCommandContext;

const needPage = ({ engine }: Context): Id => {
  const page = engine.scene.getCurrentPage();
  if (page === null) {
    throw new EngineError('There is no picture yet');
  }
  return page;
};
const still = ({ engine }: Context): boolean | string =>
  (engine.scene.get() !== null && engine.scene.getMode() === 'Design') || 'Only for pictures';

/** The picture at the bottom: what a page without a crop is the size of. */
export function basePicture({ engine }: Pick<Context, 'engine'>, page: Id): Id | null {
  const { block } = engine;
  return (
    block
      .getChildren(page)
      .find((id) => block.supportsFill(id) && block.getType(block.getFill(id)!).endsWith('fill/image')) ??
    null
  );
}

const image = (
  id: string,
  title: string,
  description: string,
  params: SceneCommand['params'],
  run: (params: any, context: Context, page: Id) => unknown,
  required?: string[],
): SceneCommand => ({
  id,
  title,
  category: id.split('.')[0]!,
  description,
  params: params ?? {},
  ...(required ? { required } : {}),
  enabled: still,
  run: (params, context) => run(params, context, needPage(context)),
});
const pixels = { type: 'number', minimum: 1 } as const;

export const stillCommands: SceneCommand[] = [
  image(
    'image.crop',
    'Crop',
    'Keeps a part of the picture, in pixels from its top left corner. The rest is hidden, not lost.',
    { x: { type: 'number' }, y: { type: 'number' }, width: pixels, height: pixels },
    (frame: Frame, { engine }, page) => reframe(engine, page, frame),
    ['x', 'y', 'width', 'height'],
  ),
  image(
    'image.uncrop',
    'Whole picture',
    'Takes every crop and straightening back.',
    {},
    (_, context, page) => {
      const { engine } = context;
      const { block } = engine;
      const base = basePicture(context, page);
      if (base === null) {
        throw new EngineError('There is no picture on this page');
      }
      const angle = block.getRotation(base);
      const upright = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
      turn(engine, page, place(engine, page), upright - angle, 1 / block.getFloat(base, 'transform/scale/x'));
      reframe(engine, page, {
        x: block.getGlobalBoundingBoxX(base),
        y: block.getGlobalBoundingBoxY(base),
        width: block.getGlobalBoundingBoxWidth(base),
        height: block.getGlobalBoundingBoxHeight(base),
      });
    },
  ),
  image(
    'image.rotate',
    'Rotate',
    'Turns the whole picture, a quarter at a time. Negative turns to the left.',
    { quarters: { type: 'integer', default: 1 } },
    ({ quarters = 1 }: { quarters?: number }, { engine }, page) => {
      const { block } = engine;
      const [width, height] = [block.getWidth(page), block.getHeight(page)];
      const swap = quarters % 2 !== 0;
      const [w, h] = swap ? [height, width] : [width, height];
      turn(engine, page, place(engine, page), (quarters * Math.PI) / 2, 1, { x: w / 2, y: h / 2 });
      block.setSize(page, w, h);
    },
  ),
  image(
    'image.flip',
    'Flip',
    'Mirrors the whole picture.',
    { direction: { type: 'string', enum: ['horizontal', 'vertical'], default: 'horizontal' } },
    ({ direction = 'horizontal' }: { direction?: string }, { engine }, page) => {
      const { block } = engine;
      const across = direction === 'horizontal';
      for (const { id, x, y } of place(engine, page)) {
        if (across) {
          block.setFlipHorizontal(id, !block.getFlipHorizontal(id));
          block.setPositionX(id, block.getWidth(page) - x - block.getFrameWidth(id) / 2);
        } else {
          block.setFlipVertical(id, !block.getFlipVertical(id));
          block.setPositionY(id, block.getHeight(page) - y - block.getFrameHeight(id) / 2);
        }
      }
    },
  ),
  image(
    'image.straighten',
    'Straighten',
    'Turns the picture a little inside its frame, and enlarges it so that no corner is empty.',
    { degrees: { type: 'number', minimum: -45, maximum: 45 } },
    ({ degrees }: { degrees: number }, { engine }, page) => {
      const angle = (degrees * Math.PI) / 180;
      const { block } = engine;
      turn(
        engine,
        page,
        place(engine, page),
        angle,
        cover(block.getWidth(page), block.getHeight(page), angle),
      );
    },
    ['degrees'],
  ),
  image(
    'image.resize',
    'Resize',
    'Makes the whole picture this wide or this high, with everything on it.',
    { width: pixels, height: pixels },
    ({ width, height }: { width?: number; height?: number }, { engine }, page) => {
      const { block } = engine;
      const [w, h] = [block.getWidth(page), block.getHeight(page)];
      if (!width && !height) {
        throw new EngineError('Say how wide or how high');
      }
      const scale = width ? width / w : height! / h;
      const to = { x: (w * scale) / 2, y: (h * scale) / 2 };
      turn(engine, page, place(engine, page), 0, scale, to);
      block.setSize(page, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    },
  ),
  image(
    'layer.move',
    'Move a layer',
    'Changes what is in front of what. Position 0 is at the back. With `into`, moves it into that group, or out of its group onto the page.',
    {
      layer: { type: 'integer' },
      position: { type: 'integer', minimum: 0 },
      into: { type: 'integer', description: 'A group, or the page' },
    },
    ({ layer, position, into }: { layer: Id; position: number; into?: Id }, { engine }) => {
      const { block } = engine;
      const parent = block.getParent(layer);
      if (parent === null) {
        throw new EngineError(`There is no layer ${layer}`);
      }
      if (into === undefined || into === parent) {
        block.insertChild(parent, layer, Math.min(position, block.getChildren(parent).length - 1));
        return;
      }
      if (!/\/(group|page)$/.test(block.getType(into))) {
        throw new EngineError('Only a group or the page can hold layers');
      }
      block.moveInto(layer, into, position);
      if (block.getType(parent).endsWith('/group') && !block.getChildren(parent).length) {
        block.destroy(parent);
      }
    },
    ['layer', 'position'],
  ),
  image(
    'layer.adjust',
    'Add an adjustment layer',
    'Its color, effects and blur change every layer below it, and nothing above. Returns its id.',
    {
      above: { type: 'integer', description: 'The layer it goes on top of. Without it, over everything' },
      effect: { type: 'string', description: 'An effect to start with, such as color, invert or levels' },
      name: { type: 'string' },
    },
    ({ above, effect, name }: { above?: Id; effect?: string; name?: string }, { engine, edits }, page) => {
      const { block } = engine;
      const home = above === undefined ? page : (block.getParent(above) ?? page);
      const layer = block.create('adjustment', true);
      const children = block.getChildren(home);
      block.insertChild(home, layer, above === undefined ? children.length : children.indexOf(above) + 1);
      block.setName(layer, name ?? 'Adjustment');
      if (effect === 'color') {
        edits.color(layer);
      } else if (effect) {
        block.appendEffect(layer, block.createEffect(effect, true));
      }
      engine.store.select([layer]);
      return layer;
    },
  ),
  image(
    'layer.set',
    'Show, hide, lock, blend or rename a layer',
    'A locked layer can’t be moved or sized by hand.',
    {
      layer: { type: 'integer' },
      visible: { type: 'boolean' },
      locked: { type: 'boolean' },
      name: { type: 'string' },
      opacity: { type: 'number', minimum: 0, maximum: 1 },
      blend: { type: 'string', enum: [...BLEND_MODES] },
    },
    (
      {
        layer,
        visible,
        locked,
        name,
        opacity,
        blend,
      }: {
        layer: Id;
        visible?: boolean;
        locked?: boolean;
        name?: string;
        opacity?: number;
        blend?: (typeof BLEND_MODES)[number];
      },
      { engine: { block } },
    ) => {
      if (visible !== undefined) {
        block.setVisible(layer, visible);
      }
      if (locked !== undefined) {
        block.setTransformLocked(layer, locked);
      }
      if (name !== undefined) {
        block.setName(layer, name);
      }
      if (opacity !== undefined) {
        block.setFloat(layer, 'opacity', opacity);
      }
      if (blend !== undefined) {
        block.setBlendMode(layer, blend);
      }
    },
    ['layer'],
  ),
  image(
    'layer.link',
    'Link layers',
    'Linked layers move together, without being in a group.',
    { layers: { type: 'array', items: { type: 'integer' } } },
    ({ layers }: { layers: Id[] }, { engine: { block } }, page) => {
      if (layers.length < 2) {
        throw new EngineError('Choose two layers or more');
      }
      const all = block.getChildren(page).flatMap(function deep(id: Id): Id[] {
        return [id, ...block.getChildren(id).flatMap(deep)];
      });
      const used = all.map((id) =>
        block.hasMetadata(id, 'link') ? Number(block.getMetadata(id, 'link')) : 0,
      );
      const next = String(Math.max(0, ...used) + 1);
      layers.forEach((id) => block.setMetadata(id, 'link', next));
    },
    ['layers'],
  ),
  image(
    'layer.unlink',
    'Unlink layers',
    '',
    { layers: { type: 'array', items: { type: 'integer' } } },
    ({ layers }: { layers: Id[] }, { engine: { block } }) => {
      for (const id of layers) {
        if (block.hasMetadata(id, 'link')) {
          block.removeMetadata(id, 'link');
        }
      }
    },
    ['layers'],
  ),
];
