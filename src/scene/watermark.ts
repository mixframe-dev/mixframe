/** A mark over finished exports: words or a picture, given when the editor or the renderer starts. */
import { EngineError } from '../core/errors';

export interface WatermarkOptions {
  /** The words. */
  text?: string;
  /** Or a picture: an address, or a `data:` address. */
  image?: string;
  /** Default `bottom-right`. `tile` repeats it over the whole picture. */
  position?: 'center' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'tile';
  /** Its width as a share of the picture's. Default 0.18, or 0.5 in the middle. */
  size?: number;
  /** 0 to 1. Default 0.6. */
  opacity?: number;
  /** Space to the edge, as a share of the picture's shorter side. Default 0.03. */
  margin?: number;
  /** For words. Default white. */
  color?: string;
  /** For words, as in CSS. Default a bold sans serif. */
  font?: string;
}
/** Words, the address of a picture, or either with settings. */
export type Watermark = string | WatermarkOptions;
const PICTURE = /^(data:image\/|blob:)|\.(png|jpe?g|webp|svg|gif|avif)(\?.*)?$/i;
const PLACES = ['center', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'tile'];

export function readWatermark(w: Watermark | null | undefined): WatermarkOptions | null {
  if (!w) {
    return null;
  }
  const o = typeof w === 'string' ? (PICTURE.test(w.trim()) ? { image: w.trim() } : { text: w }) : w;
  if (!o.text?.trim() && !o.image) {
    return null;
  }
  if (o.position && !PLACES.includes(o.position)) {
    throw new EngineError(`A watermark goes at ${PLACES.join(', ')}, not at "${o.position}"`);
  }
  for (const k of ['size', 'opacity', 'margin'] as const) {
    if (o[k] !== undefined && !(o[k]! >= 0 && o[k]! <= 1)) {
      throw new EngineError(`The watermark's ${k} is a number from 0 to 1`);
    }
  }
  return o;
}
