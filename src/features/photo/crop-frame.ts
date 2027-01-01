/** Where a crop ends up while someone drags it. Never leaves the picture, and never gets too small to grab. */
export interface CropFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Size {
  width: number;
  height: number;
}
const LEAST = 8;
const clamp = (value: number, from: number, to: number): number => Math.min(to, Math.max(from, value));

/** The largest frame with this shape, in the middle. */
export function fitted(page: Size, ratio: number): CropFrame {
  const width = Math.min(page.width, page.height * ratio);
  const height = width / ratio;
  return { x: (page.width - width) / 2, y: (page.height - height) / 2, width, height };
}

export const moved = (from: CropFrame, dx: number, dy: number, page: Size): CropFrame => ({
  ...from,
  x: clamp(from.x + dx, 0, page.width - from.width),
  y: clamp(from.y + dy, 0, page.height - from.height),
});

/** Drag one side or corner: `side` is -1, 0 or 1 for each direction. The opposite side stays where it is. */
export function resized(
  from: CropFrame,
  side: { x: number; y: number },
  dx: number,
  dy: number,
  page: Size,
  ratio: number | null,
): CropFrame {
  const right = from.x + from.width;
  const bottom = from.y + from.height;
  const roomX = side.x < 0 ? right : side.x > 0 ? page.width - from.x : page.width;
  const roomY = side.y < 0 ? bottom : side.y > 0 ? page.height - from.y : page.height;
  const least = { width: Math.min(LEAST, page.width), height: Math.min(LEAST, page.height) };
  let width = clamp(from.width + dx * side.x, least.width, roomX);
  let height = clamp(from.height + dy * side.y, least.height, roomY);
  if (ratio !== null) {
    width = side.x === 0 || (side.y !== 0 && height * ratio > width) ? height * ratio : width;
    width = Math.min(width, roomX, roomY * ratio);
    height = width / ratio;
  }
  // A side that isn't dragged grows from the middle, which only happens when the shape is fixed.
  const start = (at: number, was: number, now: number, s: number, room: number): number =>
    s < 0 ? at + was - now : s > 0 ? at : clamp(at + (was - now) / 2, 0, room - now);
  return {
    x: start(from.x, from.width, width, side.x, page.width),
    y: start(from.y, from.height, height, side.y, page.height),
    width,
    height,
  };
}
