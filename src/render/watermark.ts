/** Draws the mark that goes over finished exports. */
import { EngineError } from '../core/errors';
import { fontSet } from './text';
import type { WatermarkOptions } from '../scene/watermark';

/** Where it goes in a picture of this size, given how wide it is for its height. Several for a pattern. */
export function placeWatermark(
  o: WatermarkOptions,
  width: number,
  height: number,
  ratio: number,
): { x: number; y: number; width: number; height: number }[] {
  const at = o.position ?? 'bottom-right';
  const gap = (o.margin ?? 0.03) * Math.min(width, height);
  const room = { w: width - 2 * gap, h: height - 2 * gap };
  let w = Math.min((o.size ?? (at === 'center' ? 0.5 : 0.18)) * width, room.w);
  let h = w / ratio;
  if (h > room.h) {
    h = room.h;
    w = h * ratio;
  }
  if (at === 'tile') {
    const l = [];
    const sx = w * 1.6;
    const sy = Math.max(h * 3, w * 0.5);
    for (let y = sy / 2 - h, row = 0; y < height; y += sy, row++) {
      for (let x = row % 2 ? -sx / 2 : 0; x < width; x += sx) {
        l.push({ x, y, width: w, height: h });
      }
    }
    return l;
  }
  const x = at.endsWith('left') ? gap : at.endsWith('right') ? width - gap - w : (width - w) / 2;
  const y = at.startsWith('top') ? gap : at.startsWith('bottom') ? height - gap - h : (height - h) / 2;
  return [{ x, y, width: w, height: h }];
}
/** A see-through picture of the size of the export with only the mark on it. */
export async function drawWatermark(
  o: WatermarkOptions,
  width: number,
  height: number,
  address: (uri: string) => string,
): Promise<OffscreenCanvas> {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d')!;
  g.globalAlpha = o.opacity ?? 0.6;
  if (o.image) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = address(o.image);
    await img.decode().catch(() => {
      throw new EngineError('The watermark’s picture could not be loaded');
    });
    for (const p of placeWatermark(o, width, height, (img.naturalWidth || 1) / (img.naturalHeight || 1))) {
      g.drawImage(img, p.x, p.y, p.width, p.height);
    }
    return canvas;
  }
  const face = (px: number): string =>
    o.font && /\d(px|em|rem|pt)\b/.test(o.font)
      ? o.font.replace(/[\d.]+(px|em|rem|pt)/, `${px}px`)
      : `700 ${px}px ${o.font ?? 'system-ui, "Helvetica Neue", Arial, sans-serif'}`;
  const lines = o.text!.split('\n');
  await fontSet()
    ?.load(face(100), o.text!)
    .catch(() => {});
  g.font = face(100);
  const wide = Math.max(1, ...lines.map((l) => g.measureText(l).width));
  const tall = lines.length * 120;
  g.fillStyle = o.color ?? '#fff';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.shadowColor = 'rgba(0,0,0,.55)';
  for (const p of placeWatermark(o, width, height, wide / tall)) {
    const px = (p.width / wide) * 100;
    g.font = face(px);
    g.shadowBlur = px * 0.12;
    lines.forEach((l, i) => g.fillText(l, p.x + p.width / 2, p.y + ((i + 0.5) * p.height) / lines.length));
  }
  return canvas;
}
