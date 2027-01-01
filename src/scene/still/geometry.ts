/** Turning, sizing and cutting a whole page, with everything on it. */
import type { SceneEngine } from '../engine';
import type { DesignBlockId } from '../document/types';

type Id = DesignBlockId;
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Where one thing on the page was, to change it again from there. */
export interface Placed {
  id: Id;
  /** Its middle. */
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export function place({ block }: Pick<SceneEngine, 'block'>, page: Id): Placed[] {
  return block.getChildren(page).map((id) => ({
    id,
    x: block.getPositionX(id) + block.getFrameWidth(id) / 2,
    y: block.getPositionY(id) + block.getFrameHeight(id) / 2,
    rotation: block.getRotation(id),
    scaleX: block.getFloat(id, 'transform/scale/x'),
    scaleY: block.getFloat(id, 'transform/scale/y'),
  }));
}

/** Turns and scales everything around the middle of the page, from where it was. */
export function turn(
  { block }: Pick<SceneEngine, 'block'>,
  page: Id,
  from: readonly Placed[],
  angle: number,
  scale = 1,
  to = { x: block.getWidth(page) / 2, y: block.getHeight(page) / 2 },
): void {
  const middle = { x: block.getWidth(page) / 2, y: block.getHeight(page) / 2 };
  const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  for (const { id, x, y, rotation, scaleX, scaleY } of from) {
    if (!block.isValid(id)) {
      continue;
    }
    const [dx, dy] = [x - middle.x, y - middle.y];
    block.setRotation(id, rotation + angle);
    block.setFloat(id, 'transform/scale/x', scaleX * scale);
    block.setFloat(id, 'transform/scale/y', scaleY * scale);
    block.setPosition(
      id,
      to.x + dx * cos - dy * sin - block.getFrameWidth(id) / 2,
      to.y + dx * sin + dy * cos - block.getFrameHeight(id) / 2,
    );
  }
}

/** How much larger a picture has to be to still fill its frame once it is turned. */
export const cover = (width: number, height: number, angle: number): number =>
  Math.abs(Math.cos(angle)) + Math.max(width / height, height / width) * Math.abs(Math.sin(angle));

/** Moves the edges of a page. What is outside stays in the document, so a crop can be taken back later. */
export function reframe({ block }: Pick<SceneEngine, 'block'>, page: Id, frame: Frame): void {
  for (const id of block.getChildren(page)) {
    block.setPosition(id, block.getPositionX(id) - frame.x, block.getPositionY(id) - frame.y);
  }
  block.setSize(page, Math.max(1, Math.round(frame.width)), Math.max(1, Math.round(frame.height)));
}
