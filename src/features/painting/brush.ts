import { EngineError } from '../../core/errors';
import { heal } from '../../core/pixels/heal';
import type { Mixframe } from '../../editor/sdk';
import { invert, type Matrix, multiply } from '../../scene/document/evaluator';
import type { Color, DesignBlockId } from '../../scene/document/types';
import { fitOf } from '../../scene/masks/mask';
import { pen, sheet } from './area';

type Id = DesignBlockId;
type Point = readonly [x: number, y: number];
export type BrushTool = 'brush' | 'eraser' | 'heal' | 'clone' | 'dodge' | 'burn';
export interface BrushSettings {
  /** Across, in page units. */
  size: number;
  /** 0 to 1. */
  hardness: number;
  opacity: number;
  color: Color;
  /** On a mask: hide instead of show. */
  hide: boolean;
}
const IMAGE = 'fill/image/imageFileURI';
const MASK = 'modifier/mask/imageFileURI';
const LARGEST = 4096;
/** Pictures that stay ready for undo. */
const READY = 6;

/** Something with pixels to paint on. */
interface Surface {
  block: Id;
  property: string;
  uri: string;
  /** From page units to its pixels. */
  to: Matrix;
  /** Nothing in it can be seen through, so it can stay a JPEG. */
  solid: boolean;
  width: number;
  height: number;
}
export interface Stroke {
  add(point: Point): void;
  end(): Promise<void>;
}

/** Brushes: they paint on a layer of their own, on a mask, or change a picture itself. */
export class Brush {
  /** Where the clone brush takes from, on the page, and how far that is from the brush once it has begun. */
  source: Point | null = null;
  private away: Point | null = null;
  private last: { uri: string; canvas: OffscreenCanvas } | null = null;
  private kept: string[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly sdk: Mixframe) {}

  get settings(): BrushSettings {
    return this.sdk.ui.getGlobalStateValue<BrushSettings>('brush', {
      size: 40,
      hardness: 0.7,
      opacity: 1,
      color: { r: 1, g: 0.23, b: 0.19, a: 1 },
      hide: true,
    });
  }

  set(change: Partial<BrushSettings>): void {
    this.sdk.ui.setGlobalStateValue('brush', { ...this.settings, ...change });
  }

  /** The painted mask that is being worked on, when its layer is the selected one. */
  get mask(): Id | null {
    const { engine, ui } = this.sdk;
    const open = ui.getGlobalStateValue<Id | null>('brush.mask', null);
    return open !== null && engine.block.isValid(open) ? open : null;
  }

  set mask(id: Id | null) {
    this.sdk.ui.setGlobalStateValue('brush.mask', id);
  }

  setSource(at: Point): void {
    this.source = at;
    this.away = null;
    this.sdk.ui.setGlobalStateValue('brush.source', at);
  }

  private get ev() {
    return this.sdk.engine.runtime.evaluator;
  }

  private one(): Id | null {
    const { block } = this.sdk.engine;
    const [id, ...more] = block.findAllSelected();
    return id === undefined || more.length ? null : id;
  }

  isPicture(id: Id | null): id is Id {
    const { block } = this.sdk.engine;
    const fill = id !== null && block.supportsFill(id) ? block.getFill(id) : null;
    return fill !== null && block.getType(fill).endsWith('fill/image') && !!block.getString(fill, IMAGE);
  }

  isPainting(id: Id | null): id is Id {
    const { block } = this.sdk.engine;
    return this.isPicture(id) && block.hasMetadata(id, 'painting');
  }

  /** What a tool would change now. */
  private async surface(tool: BrushTool): Promise<Surface> {
    const { engine } = this.sdk;
    const { block, scene } = engine;
    const one = this.one();
    if ((tool === 'brush' || tool === 'eraser') && this.mask !== null) {
      return this.ofMask(this.owner(this.mask), this.mask);
    }
    if (tool === 'brush') {
      return this.ofPicture(this.isPainting(one) ? one : await this.layer(one));
    }
    if (tool === 'eraser' && !this.isPainting(one)) {
      const page = scene.getCurrentPage()!;
      const on = one ?? [...block.getChildren(page)].reverse().find((id) => this.isPicture(id));
      if (on === undefined || !block.supportsModifiers(on)) {
        throw new EngineError('Select a layer first');
      }
      return this.ofMask(on, await this.maskOf(on));
    }
    const page = scene.getCurrentPage()!;
    const picture = this.isPicture(one)
      ? one
      : one === null
        ? [...block.getChildren(page)].reverse().find((id) => this.isPicture(id) && !this.isPainting(id))
        : undefined;
    if (picture === undefined) {
      throw new EngineError('Select a picture first');
    }
    return this.ofPicture(picture);
  }

  private owner(mask: Id): Id {
    const found = this.sdk.engine.store.all().find((b) => b.modifiers.includes(mask));
    if (!found) {
      throw new EngineError('This mask is gone');
    }
    return found.id;
  }

  private async ofPicture(layer: Id): Promise<Surface> {
    const { block } = this.sdk.engine;
    const fill = block.getFill(layer)!;
    const uri = block.getString(fill, IMAGE);
    const canvas = await this.pixels(uri);
    const { width, height } = canvas;
    const box = this.ev.size(layer, 0);
    const f = fitOf(this.ev, layer, 0, box.width, box.height, width, height);
    const [cos, sin] = [Math.cos(f.rotation), Math.sin(f.rotation)];
    const [kx, ky] = [f.w / width, f.h / height];
    const [cx, cy] = [f.x + f.w / 2, f.y + f.h / 2];
    // Around its middle, as it is drawn.
    const place: Matrix = [
      cos * kx,
      sin * kx,
      -sin * ky,
      cos * ky,
      cx - (cos * f.w) / 2 + (sin * f.h) / 2,
      cy - (sin * f.w) / 2 - (cos * f.h) / 2,
    ];
    if (!block.getName(layer)) {
      // It is called after its file, which is about to be another one.
      block.setName(layer, this.sdk.utils.generateBlockName(layer));
    }
    return {
      block: fill,
      property: IMAGE,
      uri,
      to: invert(multiply(this.ev.worldMatrix(layer, 0), place)),
      solid: !block.hasMetadata(layer, 'painting') && opaque(canvas),
      width,
      height,
    };
  }

  private async ofMask(layer: Id, mask: Id): Promise<Surface> {
    const uri = this.sdk.engine.block.getString(mask, MASK);
    const { width, height } = await this.pixels(uri);
    const box = this.ev.size(layer, 0);
    const own: Matrix = [box.width / width, 0, 0, box.height / height, 0, 0];
    return {
      block: mask,
      property: MASK,
      uri,
      to: invert(multiply(this.ev.worldMatrix(layer, 0), own)),
      solid: false,
      width,
      height,
    };
  }

  /** A new empty layer to paint on, right above another. */
  async layer(above: Id | null = null, filled?: OffscreenCanvas): Promise<Id> {
    const { block, scene } = this.sdk.engine;
    const page = scene.getCurrentPage()!;
    const [w, h] = [block.getWidth(page), block.getHeight(page)];
    const k = Math.min(1, LARGEST / Math.max(w, h));
    const canvas = filled ?? sheet(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    const uri = await this.keep(canvas, false);
    const id = block.create('graphic', true);
    block.setShape(id, block.createShape('rect', true));
    const fill = block.createFill('image', true);
    block.setString(fill, IMAGE, uri);
    block.setFill(id, fill);
    block.setSize(id, w, h);
    block.setPosition(id, 0, 0);
    const children = block.getChildren(page);
    let at = above;
    while (at !== null && block.getParent(at) !== page) {
      at = block.getParent(at);
    }
    block.insertChild(page, id, at === null ? children.length : children.indexOf(at) + 1);
    const paintings = children.filter((c) => block.hasMetadata(c, 'painting')).length;
    block.setName(id, `Paint ${paintings + 1}`);
    block.setMetadata(id, 'painting', '1');
    this.sdk.engine.store.select([id]);
    return id;
  }

  /** The painted mask of a layer. Makes one that shows everything, or only what `shown` covers. */
  async maskOf(layer: Id, shown?: OffscreenCanvas): Promise<Id> {
    const { edits, engine } = this.sdk;
    const { block } = engine;
    const has = edits.masks.list(layer).find((m) => block.getString(m, MASK));
    if (has !== undefined && !shown) {
      return has;
    }
    let canvas = shown;
    if (!canvas) {
      const { width, height } = this.ev.size(layer, 0);
      const k = Math.min(1, 2048 / Math.max(width, height));
      canvas = sheet(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
      const g = pen(canvas);
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
    }
    const uri = await this.keep(canvas, false);
    if (has !== undefined) {
      block.setString(has, MASK, uri);
      return has;
    }
    const mask = edits.masks.add(layer, 'path', []);
    block.setString(mask, MASK, uri);
    return mask;
  }

  /** Takes an area out of a layer: for good from a painted one, behind a mask from any other. */
  async erase(layer: Id, area: OffscreenCanvas): Promise<void> {
    const surface = this.isPainting(layer)
      ? await this.ofPicture(layer)
      : await this.ofMask(layer, await this.maskOf(layer));
    const canvas = copy(await this.pixels(surface.uri));
    const g = pen(canvas);
    g.globalCompositeOperation = 'destination-out';
    g.drawImage(area, 0, 0, canvas.width, canvas.height);
    await this.put(surface, canvas);
  }

  /** Covers the area of a picture with what is around it. */
  async healArea(layer: Id): Promise<void> {
    const surface = await this.ofPicture(layer);
    const { width, height, to } = surface;
    const marks = this.sdk.area.on(width, height, to);
    if (!marks) {
      throw new EngineError('Select an area first');
    }
    const work = new Work(surface, await this.pixels(surface.uri), 'heal', this.settings, null, null);
    work.all(marks);
    work.finish();
    await this.put(surface, work.out);
  }

  /** The picture of a layer where the area is, as a layer of its own. */
  async lift(layer: Id): Promise<Id> {
    const surface = await this.ofPicture(layer);
    const { block } = this.sdk.engine;
    const cut = this.sdk.area.on(surface.width, surface.height, surface.to);
    if (!cut) {
      throw new EngineError('Select an area first');
    }
    const g = pen(cut);
    g.globalCompositeOperation = 'source-in';
    g.drawImage(await this.pixels(surface.uri), 0, 0);
    const uri = await this.keep(cut, false);
    const id = block.duplicate(layer);
    block.setString(block.getFill(id)!, IMAGE, uri);
    block.setMetadata(id, 'painting', '1');
    block.setTransformLocked(id, false);
    block.setName(id, `${this.sdk.utils.generateBlockName(layer)} copy`);
    this.sdk.engine.store.select([id]);
    return id;
  }

  // --- strokes ---
  /** Starts at the first point added. Everything shows as it is painted. */
  stroke(tool: BrushTool): Stroke {
    const settings = { ...this.settings };
    const waiting: Point[] = [];
    let work: Work | null = null;
    let due = 0;
    const flush = (): void => {
      due = 0;
      if (work && waiting.length) {
        work.draw(waiting.splice(0));
        this.sdk.engine.runtime.paint(work.surface.uri, work.out);
      }
    };
    const ready = (this.queue = this.queue
      .catch(() => {})
      .then(async () => {
        if (tool === 'clone' && !this.source) {
          throw new EngineError('Hold Alt and click where to copy from');
        }
        if (tool === 'clone') {
          this.away ??= [waiting[0]![0] - this.source![0], waiting[0]![1] - this.source![1]];
        }
        const surface = await this.surface(tool);
        const masking = surface.property === MASK;
        work = new Work(
          surface,
          await this.pixels(surface.uri),
          masking && tool === 'brush' ? (settings.hide ? 'eraser' : 'brush') : tool,
          masking ? { ...settings, color: { r: 1, g: 1, b: 1, a: 1 } } : settings,
          this.sdk.area.on(surface.width, surface.height, surface.to),
          this.away,
        );
        flush();
      }));
    return {
      add: (point) => {
        waiting.push(point);
        due ||= requestAnimationFrame(flush);
      },
      end: () => {
        const done = ready.then(async () => {
          cancelAnimationFrame(due);
          flush();
          const { surface, out } = work!;
          work!.finish();
          this.sdk.engine.runtime.paint(surface.uri, out);
          await this.put(surface, out);
          this.sdk.engine.editor.addUndoStep();
        });
        this.queue = done;
        return done;
      },
    };
  }

  private async put(surface: Surface, canvas: OffscreenCanvas): Promise<void> {
    const uri = await this.keep(canvas, surface.solid);
    const { engine } = this.sdk;
    if (engine.block.isValid(surface.block)) {
      engine.block.setString(surface.block, surface.property, uri);
    }
    engine.runtime.paint(surface.uri, null);
  }

  /** A canvas as a file, ready to be drawn at once. */
  async keep(canvas: OffscreenCanvas, solid: boolean): Promise<string> {
    const { runtime, store } = this.sdk.engine;
    const blob = await canvas.convertToBlob(
      solid ? { type: 'image/jpeg', quality: 0.95 } : { type: 'image/png' },
    );
    const uri = URL.createObjectURL(blob);
    runtime.keepPicture(uri, await createImageBitmap(canvas));
    this.last = { uri, canvas };
    this.kept.push(uri);
    const used = new Set(store.all().flatMap((b) => [b.props[IMAGE], b.props[MASK]]));
    for (const old of this.kept.slice(0, -READY)) {
      if (!used.has(old)) {
        // The file stays, for undo; only its texture goes.
        runtime.keepPicture(old, null);
        this.kept = this.kept.filter((u) => u !== old);
      }
    }
    return uri;
  }

  /** The pixels of a picture. Not to be changed: copy them first. */
  async pixels(uri: string): Promise<OffscreenCanvas> {
    if (this.last?.uri === uri) {
      return this.last.canvas;
    }
    const r = await fetch(this.sdk.engine.editor.getAbsoluteURI(uri));
    const blob = await r.blob();
    const picture = await createImageBitmap(blob).catch(() => {
      throw new EngineError('This picture can’t be painted on');
    });
    const canvas = sheet(picture.width, picture.height);
    pen(canvas).drawImage(picture, 0, 0);
    this.last = { uri, canvas };
    return canvas;
  }
}

const copy = (c: OffscreenCanvas): OffscreenCanvas => {
  const out = sheet(c.width, c.height);
  pen(out).drawImage(c, 0, 0);
  return out;
};
function opaque(canvas: OffscreenCanvas): boolean {
  const g = pen(sheet(64, 64));
  g.drawImage(canvas, 0, 0, 64, 64);
  const { data } = g.getImageData(0, 0, 64, 64);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 255) {
      return false;
    }
  }
  return true;
}

/** One stroke on one surface. */
class Work {
  readonly out: OffscreenCanvas;
  private readonly marks: OffscreenCanvas;
  private readonly part: OffscreenCanvas;
  private readonly tip: OffscreenCanvas;
  private readonly size: number;
  private at: Point | null = null;
  private readonly offset: Point;
  private box: [number, number, number, number] | null = null;

  constructor(
    readonly surface: Surface,
    private readonly before: OffscreenCanvas,
    private readonly tool: BrushTool,
    private readonly settings: BrushSettings,
    private readonly within: OffscreenCanvas | null,
    away: Point | null,
  ) {
    const { width, height, to } = surface;
    this.out = copy(before);
    this.marks = sheet(width, height);
    this.part = sheet(width, height);
    const scale = Math.sqrt(Math.abs(to[0] * to[3] - to[1] * to[2]));
    this.size = Math.max(1, settings.size * scale);
    const [dx, dy] = away ?? [0, 0];
    this.offset = [to[0] * dx + to[2] * dy, to[1] * dx + to[3] * dy];
    const n = Math.ceil(this.size) + 2;
    this.tip = sheet(n, n);
    const g = pen(this.tip);
    const c = settings.color;
    const [r, gr, b] = tool === 'dodge' ? [1, 1, 1] : tool === 'burn' ? [0, 0, 0] : [c.r, c.g, c.b];
    const ink = (a: number): string => `rgba(${[r, gr, b].map((v) => Math.round(v * 255)).join()},${a})`;
    const hard = tool === 'heal' ? 0.75 : Math.min(0.98, settings.hardness);
    const fade = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, this.size / 2);
    fade.addColorStop(0, ink(1));
    fade.addColorStop(hard, ink(1));
    // Eased, or a soft brush shows a ring.
    for (const k of [0.25, 0.5, 0.75]) {
      fade.addColorStop(hard + (1 - hard) * k, ink(0.5 + 0.5 * Math.cos(k * Math.PI)));
    }
    fade.addColorStop(1, ink(0));
    g.fillStyle = fade;
    g.fillRect(0, 0, n, n);
  }

  draw(points: Point[]): void {
    const { to } = this.surface;
    const g = pen(this.marks);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const half = this.tip.width / 2;
    const stamp = (x: number, y: number): void => {
      g.drawImage(this.tip, x - half, y - half);
      x0 = Math.min(x0, x - half);
      y0 = Math.min(y0, y - half);
      x1 = Math.max(x1, x + half);
      y1 = Math.max(y1, y + half);
    };
    const gap = Math.max(0.5, this.size * 0.08);
    for (const [px, py] of points) {
      const next: Point = [to[0] * px + to[2] * py + to[4], to[1] * px + to[3] * py + to[5]];
      if (!this.at) {
        stamp(...next);
        this.at = next;
        continue;
      }
      const [ax, ay] = this.at;
      const far = Math.hypot(next[0] - ax, next[1] - ay);
      let done = 0;
      for (let d = gap; d <= far; d += gap) {
        stamp(ax + ((next[0] - ax) * d) / far, ay + ((next[1] - ay) * d) / far);
        done = d;
      }
      if (done) {
        this.at = [ax + ((next[0] - ax) * done) / far, ay + ((next[1] - ay) * done) / far];
      }
    }
    const { width, height } = this.surface;
    const l = Math.max(0, Math.floor(x0));
    const t = Math.max(0, Math.floor(y0));
    const w = Math.min(width, Math.ceil(x1)) - l;
    const h = Math.min(height, Math.ceil(y1)) - t;
    if (!(w > 0 && h > 0)) {
      return;
    }
    const b = this.box;
    this.box = b
      ? [Math.min(b[0], l), Math.min(b[1], t), Math.max(b[2], l + w), Math.max(b[3], t + h)]
      : [l, t, l + w, t + h];
    this.mix(l, t, w, h);
  }

  /** A whole area at once, in place of a stroke. */
  all(marks: OffscreenCanvas): void {
    const g = pen(this.part);
    g.drawImage(marks, 0, 0);
    const { data, width, height } = g.getImageData(0, 0, marks.width, marks.height);
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    for (let i = 0; i < width * height; i++) {
      if (data[i * 4 + 3]) {
        const [x, y] = [i % width, Math.floor(i / width)];
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
    }
    this.box = x1 > x0 ? [x0, y0, x1, y1] : null;
  }

  private mix(x: number, y: number, w: number, h: number): void {
    const p = pen(this.part);
    const cut = (from: OffscreenCanvas, how: GlobalCompositeOperation): void => {
      p.globalCompositeOperation = how;
      p.drawImage(from, x, y, w, h, x, y, w, h);
    };
    p.save();
    p.beginPath();
    p.rect(x, y, w, h);
    p.clip();
    p.clearRect(x, y, w, h);
    cut(this.marks, 'source-over');
    if (this.within) {
      cut(this.within, 'destination-in');
    }
    if (this.tool === 'clone') {
      p.globalCompositeOperation = 'source-in';
      p.drawImage(this.before, this.offset[0], this.offset[1]);
    }
    p.restore();
    const g = pen(this.out);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(x, y, w, h);
    g.drawImage(this.before, x, y, w, h, x, y, w, h);
    g.globalAlpha = this.settings.opacity;
    if (this.tool === 'eraser') {
      g.globalCompositeOperation = 'destination-out';
    } else if (this.tool === 'dodge' || this.tool === 'burn') {
      g.globalAlpha = this.settings.opacity * 0.5;
      g.globalCompositeOperation = 'soft-light';
    } else if (this.tool === 'heal') {
      g.globalAlpha = 0.45;
    }
    g.drawImage(this.part, x, y, w, h, x, y, w, h);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  /** Healing needs the whole spot before it can begin. */
  finish(): void {
    if (this.tool !== 'heal' || !this.box) {
      return;
    }
    const [x0, y0, x1, y1] = this.box;
    const { width, height } = this.surface;
    // As much around it as there may be something fitting in.
    const [px, py] = [Math.round((x1 - x0) * 2.8) + 32, Math.round((y1 - y0) * 2.8) + 32];
    const x = Math.max(0, x0 - px);
    const y = Math.max(0, y0 - py);
    const w = Math.min(width, x1 + px) - x;
    const h = Math.min(height, y1 + py) - y;
    const picture = pen(this.before).getImageData(x, y, w, h);
    const marks = pen(this.part).getImageData(x, y, w, h).data;
    const spot = new Uint8Array(w * h);
    for (let i = 0; i < spot.length; i++) {
      spot[i] = marks[i * 4 + 3]!;
    }
    heal(picture, spot);
    pen(this.out).putImageData(picture, x, y);
  }
}
