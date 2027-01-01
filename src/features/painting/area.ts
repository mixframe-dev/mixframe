import { EngineError } from '../../core/errors';
import { alike, outline } from '../../core/pixels/regions';
import type { Mixframe } from '../../editor/sdk';
import { invert, type Matrix } from '../../scene/document/evaluator';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;
export type How = 'new' | 'add' | 'subtract' | 'intersect';
const LARGEST = 2048;
const INK = '#fff';

export const sheet = (width: number, height: number): OffscreenCanvas => {
  const made = new OffscreenCanvas(width, height);
  // Without a context an empty one can't be saved.
  made.getContext('2d');
  return made;
};
export const pen = (c: OffscreenCanvas): OffscreenCanvasRenderingContext2D =>
  c.getContext('2d', { willReadFrequently: false })!;

/** Something as large as the page, over a layer's own box, as large as the layer. */
export function overLayer(
  sdk: Mixframe,
  layer: Id,
  from: OffscreenCanvas,
  pageWidth: number,
  pageHeight: number,
): OffscreenCanvas {
  const { evaluator } = sdk.engine.runtime;
  const { width, height } = evaluator.size(layer, 0);
  const k = Math.min(1, LARGEST / Math.max(width, height));
  const back = invert(evaluator.worldMatrix(layer, 0)).map((v) => v * k) as unknown as Matrix;
  const out = sheet(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
  const g = pen(out);
  g.setTransform(...back);
  g.drawImage(from, 0, 0, pageWidth, pageHeight);
  return out;
}

/** The part of the page that is selected. Painting stays inside it, and masks and layers are made from it. */
export class Area {
  private canvas: OffscreenCanvas | null = null;
  private page: { id: Id; width: number; height: number } | null = null;
  private seen: { key: string; data: ImageData } | null = null;
  /** Its edges as a path in page units, for a line around it. */
  path = '';

  constructor(private readonly sdk: Mixframe) {}

  private here(): { id: Id; width: number; height: number; scale: number } {
    const { block, scene } = this.sdk.engine;
    const id = scene.getCurrentPage();
    if (id === null) {
      throw new EngineError('There is no picture yet');
    }
    const [width, height] = [block.getWidth(id), block.getHeight(id)];
    return { id, width, height, scale: Math.min(1, LARGEST / Math.max(width, height)) };
  }

  /** Whether anything is selected on the page that is open. */
  get exists(): boolean {
    if (!this.canvas || !this.page) {
      return false;
    }
    const { block, scene } = this.sdk.engine;
    const { id, width, height } = this.page;
    return (
      scene.getCurrentPage() === id &&
      block.isValid(id) &&
      block.getWidth(id) === width &&
      block.getHeight(id) === height
    );
  }

  /** Changes the area with a shape drawn in page units. */
  draw(shape: (pen: OffscreenCanvasRenderingContext2D) => void, how: How = 'new'): void {
    const { id, width, height, scale } = this.here();
    const [w, h] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
    const had = this.exists ? this.canvas : null;
    const next = sheet(w, h);
    const g = pen(next);
    if (had && how !== 'new') {
      g.drawImage(had, 0, 0);
    }
    if (how === 'intersect' || (how === 'subtract' && had)) {
      g.globalCompositeOperation = how === 'subtract' ? 'destination-out' : 'destination-in';
    }
    const layer = sheet(w, h);
    const l = pen(layer);
    l.setTransform(w / width, 0, 0, h / height, 0, 0);
    l.fillStyle = INK;
    shape(l);
    if (how !== 'subtract' || had) {
      g.drawImage(layer, 0, 0);
    }
    this.canvas = next;
    this.page = { id, width, height };
    this.trace();
  }

  clear(): void {
    this.canvas = null;
    this.path = '';
    this.tell();
  }

  all(): void {
    this.draw((g) => g.fillRect(0, 0, 1e6, 1e6));
  }

  invert(): void {
    const now = this.exists ? this.canvas : null;
    const { width, height } = this.here();
    this.draw((g) => {
      g.fillRect(0, 0, width, height);
      if (now) {
        g.globalCompositeOperation = 'destination-out';
        g.drawImage(now, 0, 0, width, height);
      }
    });
  }

  /** Everything the color of a point, as the finished picture shows it. */
  async like(x: number, y: number, tolerance: number, joined: boolean, how: How = 'new'): Promise<void> {
    const { data, width, height } = await this.look();
    const { width: w, height: h } = this.here();
    const [px, py] = [Math.floor((x / w) * width), Math.floor((y / h) * height)];
    if (px < 0 || py < 0 || px >= width || py >= height) {
      return;
    }
    const found = alike(data, width, height, px, py, tolerance, joined);
    const image = new ImageData(width, height);
    found.forEach((v, i) => (image.data[i * 4 + 3] = v));
    const part = sheet(width, height);
    pen(part).putImageData(image, 0, 0);
    this.draw((g) => g.drawImage(part, 0, 0, w, h), how);
  }

  /** The subject of the picture, as the model for removing backgrounds sees it. */
  async subject(how: How = 'new'): Promise<void> {
    const { providers, engine } = this.sdk;
    if (!providers.has('background-removal')) {
      throw new EngineError('No model for this is connected');
    }
    const { id, width, height } = this.here();
    const blob = await engine.block.export(id, { mimeType: 'image/png', bare: true });
    const uri = URL.createObjectURL(blob);
    try {
      const job = providers.run('background-removal', {
        image: { uri, blob, mimeType: 'image/png', width, height },
      });
      const { outputs } = await job.done;
      const [made] = outputs ?? [];
      const file = made?.blob ?? (made?.uri ? await (await fetch(made.uri)).blob() : null);
      if (!file) {
        throw new EngineError('Nothing was found');
      }
      const picture = await createImageBitmap(file);
      this.draw((g) => g.drawImage(picture, 0, 0, width, height), how);
    } finally {
      URL.revokeObjectURL(uri);
    }
  }

  /** The area in the pixels of something else. `to` goes from page units to those pixels. */
  on(width: number, height: number, to: Matrix): OffscreenCanvas | null {
    if (!this.exists) {
      return null;
    }
    const out = sheet(width, height);
    const g = pen(out);
    g.setTransform(...to);
    g.drawImage(this.canvas!, 0, 0, this.page!.width, this.page!.height);
    return out;
  }

  /** The area over a layer's own box, as large as the layer. */
  over(layer: Id): OffscreenCanvas {
    if (!this.exists) {
      throw new EngineError('Select an area first');
    }
    return overLayer(this.sdk, layer, this.canvas!, this.page!.width, this.page!.height);
  }

  /** The finished page, small enough to read. */
  private async look(): Promise<ImageData> {
    const { engine } = this.sdk;
    const { id, width, height, scale } = this.here();
    const key = `${id}:${engine.store.version}`;
    if (this.seen?.key !== key) {
      const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
      const blob = await engine.block.export(id, {
        mimeType: 'image/png',
        targetWidth: w,
        targetHeight: h,
        bare: true,
      });
      const picture = await createImageBitmap(blob);
      const g = pen(sheet(w, h));
      g.drawImage(picture, 0, 0, w, h);
      this.seen = { key, data: g.getImageData(0, 0, w, h) };
    }
    return this.seen.data;
  }

  private trace(): void {
    const { width, height } = this.page!;
    const k = Math.min(1, 1000 / Math.max(width, height));
    const [w, h] = [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
    const g = pen(sheet(w, h));
    g.drawImage(this.canvas!, 0, 0, w, h);
    const { data } = g.getImageData(0, 0, w, h);
    const alpha = new Uint8Array(w * h);
    let any = false;
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = data[i * 4 + 3]!;
      any ||= alpha[i]! > 127;
    }
    if (!any) {
      this.clear();
      return;
    }
    this.path = outline(alpha, w, h).replace(/([ML])(\d+) (\d+)/g, (_, c: string, x: string, y: string) => {
      const n = (v: number): number => Math.round(v * 100) / 100;
      return `${c}${n((Number(x) / w) * width)} ${n((Number(y) / h) * height)}`;
    });
    this.tell();
  }

  private changes = 0;
  private tell(): void {
    this.sdk.ui.setGlobalStateValue('area', ++this.changes);
  }
}
