/** Fitting a finished page into another shape. */
import type { SceneEngine } from '../engine';
import type { DesignBlockId } from '../document/types';
import { place } from './geometry';

type Id = DesignBlockId;

/**
 * Backgrounds go on covering what they covered. Everything else keeps its proportions, and stays with its neighbors: what is
 * in the upper, middle or lower part of the page moves as one, held to the top, the middle or the bottom.
 */
export function adapt(engine: Pick<SceneEngine, 'block'>, page: Id, width: number, height: number): void {
  const { block: B } = engine;
  const [w, h] = [B.getWidth(page), B.getHeight(page)];
  if (w === width && h === height) {
    return;
  }
  const k =
    Math.min(width / w, height / h) *
    Math.min(1.35, Math.max(width / w / (height / h), height / h / (width / w)) ** 0.18);
  const near = (a: number, b: number, of: number): boolean => Math.abs(a - b) < of * 0.02;
  const free: ReturnType<typeof place> = [];
  for (const p of place(engine, page)) {
    const [fw, fh] = [B.getFrameWidth(p.id), B.getFrameHeight(p.id)];
    const [x, y] = [p.x - fw / 2, p.y - fh / 2];
    const straight =
      p.rotation === 0 && p.scaleX === 1 && p.scaleY === 1 && B.getType(p.id).endsWith('/graphic');
    const across = straight && x < w * 0.02 && x + fw > w * 0.98;
    const down = straight && y < h * 0.02 && y + fh > h * 0.98;
    if (across && down) {
      B.setSize(p.id, width * (fw / w), height * (fh / h));
      B.setPosition(p.id, x * (width / w), y * (height / h));
    } else if (across && (near(y, 0, h) || near(y + fh, h, h))) {
      const tall = (fh / h) * height;
      B.setSize(p.id, width * (fw / w), tall);
      B.setPosition(p.id, x * (width / w), near(y, 0, h) ? 0 : height - tall);
    } else if (down && (near(x, 0, w) || near(x + fw, w, w))) {
      const wide = (fw / w) * width;
      B.setSize(p.id, wide, height * (fh / h));
      B.setPosition(p.id, near(x, 0, w) ? 0 : width - wide, y * (height / h));
    } else {
      free.push(p);
    }
  }
  if (beside(engine, page, free, { w, h, width, height })) {
    B.setSize(page, width, height);
    return;
  }
  for (const [from, to] of [
    [-Infinity, 1 / 3],
    [1 / 3, 2 / 3],
    [2 / 3, Infinity],
  ] as const) {
    for (const p of free) {
      const at = p.y / h;
      if (at < from || at >= to) {
        continue;
      }
      const y =
        to === 1 / 3 ? p.y * k : from === 2 / 3 ? height - (h - p.y) * k : height / 2 + (p.y - h / 2) * k;
      const side = p.x / w;
      const x = side < 0.42 ? p.x * k : side > 0.58 ? width - (w - p.x) * k : width / 2 + (p.x - w / 2) * k;
      B.setFloat(p.id, 'transform/scale/x', p.scaleX * k);
      B.setFloat(p.id, 'transform/scale/y', p.scaleY * k);
      B.setPosition(p.id, x - B.getFrameWidth(p.id) / 2, y - B.getFrameHeight(p.id) / 2);
    }
  }
  B.setSize(page, width, height);
}

/**
 * From tall to wide, or from wide to tall, a large photo changes sides: next to the words, or above them. The words stay
 * together as one block in the room that is left.
 */
function beside(
  { block: B }: Pick<SceneEngine, 'block'>,
  page: Id,
  free: ReturnType<typeof place>,
  { w, h, width, height }: Record<'w' | 'h' | 'width' | 'height', number>,
): boolean {
  const change = width / height / (w / h);
  const image = (id: Id): boolean => {
    const fill = B.supportsFill(id) ? B.getFill(id) : null;
    return fill !== null && B.getType(fill).endsWith('/image');
  };
  const area = (id: Id): number => B.getFrameWidth(id) * B.getFrameHeight(id);
  const all = B.getChildren(page);
  const photo = all.filter(image).sort((a, b) => area(b) - area(a))[0];
  if (
    (change < 1.5 && change > 1 / 1.5) ||
    photo === undefined ||
    area(photo) < w * h * 0.25 ||
    all.filter(image).length > 1
  ) {
    return false;
  }
  const rest = free.filter(({ id }) => id !== photo);
  if (!rest.length || rest.length < all.length - 1) {
    return false;
  }
  const wide = change > 1;
  const [px, py] = [B.getPositionX(photo), B.getPositionY(photo)];
  const gap = Math.max(0, Math.min(px, py)) * Math.min(width / w, height / h);
  const share = 0.5;
  const at = wide
    ? { x: width * share, y: gap, w: width * (1 - share) - gap, h: height - gap * 2 }
    : { x: gap, y: gap, w: width - gap * 2, h: height * share - gap };
  const room = wide
    ? { x: 0, y: 0, w: width * share, h: height }
    : { x: 0, y: height * share, w: width, h: height * (1 - share) };
  const edge = Math.min(width, height) * 0.07;
  const box = rest.reduce(
    (b, p) => ({
      l: Math.min(b.l, p.x - B.getFrameWidth(p.id) / 2),
      t: Math.min(b.t, p.y - B.getFrameHeight(p.id) / 2),
      r: Math.max(b.r, p.x + B.getFrameWidth(p.id) / 2),
      b: Math.max(b.b, p.y + B.getFrameHeight(p.id) / 2),
    }),
    { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity },
  );
  const k = Math.min((room.w - edge * 2) / (box.r - box.l), (room.h - edge * 2) / (box.b - box.t));
  const left = room.x + edge;
  const top = room.y + (room.h - (box.b - box.t) * k) / 2;
  for (const p of rest) {
    B.setFloat(p.id, 'transform/scale/x', p.scaleX * k);
    B.setFloat(p.id, 'transform/scale/y', p.scaleY * k);
    B.setPosition(
      p.id,
      left + (p.x - box.l) * k - B.getFrameWidth(p.id) / 2,
      top + (p.y - box.t) * k - B.getFrameHeight(p.id) / 2,
    );
  }
  B.setSize(photo, at.w, at.h);
  B.setPosition(photo, at.x, at.y);
  return true;
}
