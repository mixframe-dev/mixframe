/**
 * Draws the block tree. The media engine owns decoding, the clock and encoding, and calls in here
 * for every frame; nothing below knows whether it is a preview, a still or an export.
 */
import { pickSource, type Source } from '../scene/document/source-sets';
import type { NodeFactory, SceneBackend, SceneNode, VideoSceneNode } from '@miraiclip/renderer';
import {
  defaultFilterVert,
  GlProgram,
  AlphaFilter,
  AlphaMask,
  Application,
  Assets,
  BlurFilter,
  ColorMatrixFilter,
  Container,
  DOMAdapter,
  FillGradient,
  Graphics,
  GraphicsPath,
  ImageSource,
  Matrix as PixiMatrix,
  Rectangle,
  Sprite,
  Text,
  Texture,
  Filter,
  RenderTexture,
  WebWorkerAdapter,
  type Renderer,
  type TextStyleOptions,
} from 'pixi.js';
import { type Evaluator, IDENTITY, type Matrix, invert, multiply } from '../scene/document/evaluator';
import { lookOf } from '../scene/canvas/perspective';
import { WarpFilter } from './warp';
import { ease } from '../scene/document/easing';
import { fitOf } from '../scene/masks/mask';
import type { Color, DesignBlockId, GradientColorStop } from '../scene/document/types';
import { ROOT_KIND, blockOfClip } from './compile';
import { BlurFilter as SoftFilter } from './blurs';
import { cutFilter, EffectStack, setUniforms } from './effects';
import { customTransitions, uniformsFor, valuesOf } from '../scene/effects/custom-effects';
import { shaderPrograms } from '../scene/effects/shaders';
import { allowReplacing, blendFilter, useBlends } from './blends';
import { MaskSheet } from './masks';
import { MotionBlurFilter, moved, trailOf } from './motionblur';
import { type LutTexture, lutTexture } from './grade';
import { ShaderFilter, shaderFilter } from './shaders';
import { parseCube } from '../scene/effects/color';
import { type Letters, type Motion, motionAt, still, edgeAt, transitionAt } from './motion';
import { type Outline, band, buildPath, isOpen, isPlainRect, outlineOf, strokePieces } from './shapes';
import { BackwardVideo } from '../media/video/backwards';
import { LottieSurface } from './lottie';
import { remapOf } from '../scene/document/evaluator';
import {
  type Highlight,
  highlightOf,
  isRich,
  layoutRich,
  lift,
  type Piece,
  type RichLayout,
  type RichSource,
  sourceOf,
  spoken,
} from './rich';
import { Bent } from './bend';
import { reversePath, walkOf } from '../scene/shapes/vector';
import { hex, layoutLetters, type LetterPlace, shownText, sizeOfText, styleOf } from './text';

type Id = DesignBlockId;
const BLEND: Record<string, string> = {
  PassThrough: 'normal',
  Normal: 'normal',
  Darken: 'darken',
  Multiply: 'multiply',
  ColorBurn: 'color-burn',
  LinearBurn: 'linear-burn',
  DarkenColor: 'darker-color',
  LightenColor: 'lighter-color',
  Hue: 'hue',
  Lighten: 'lighten',
  Screen: 'screen',
  ColorDodge: 'color-dodge',
  LinearDodge: 'linear-dodge',
  Overlay: 'overlay',
  SoftLight: 'soft-light',
  HardLight: 'hard-light',
  VividLight: 'vivid-light',
  LinearLight: 'linear-light',
  PinLight: 'pin-light',
  HardMix: 'hard-mix',
  Difference: 'difference',
  Exclusion: 'exclusion',
  Subtract: 'subtract',
  Divide: 'divide',
  Saturation: 'saturation',
  Color: 'color',
  Luminosity: 'luminosity',
};
useBlends();
/** Standard deviations, in pixels of the page, for a uniform blur at full strength and for one pixel of blur radius. */
const INTENSITY = 28;
const RADIUS = 0.281;
const DASH: Record<string, [number, number]> = {
  Dashed: [2, 2],
  DashedRound: [1, 3],
  Dotted: [0.01, 2],
  LongDashed: [4, 4],
  LongDashedRound: [3, 5],
};

/** Latest decoded picture of a video block, as a GPU texture. */
class VideoSurface {
  texture: Texture | null = null;
  private source: ImageSource | null = null;
  private last: unknown = null;
  show(native: ImageBitmap | VideoFrame): boolean {
    if (native === this.last) {
      return false;
    }
    this.last = native;
    const width = 'displayWidth' in native ? native.displayWidth : native.width;
    const height = 'displayHeight' in native ? native.displayHeight : native.height;
    if (!this.source || this.source.width !== width || this.source.height !== height) {
      this.destroy();
      this.last = native;
      this.source = new ImageSource({ resource: native as ImageBitmap, width, height });
      this.texture = new Texture({ source: this.source });
    } else {
      this.source.resource = native as ImageBitmap;
      this.source.update();
    }
    return true;
  }

  /** The same canvas with something new on it. */
  refresh(): void {
    this.source?.update();
  }

  destroy(): void {
    this.texture?.destroy(true);
    this.texture = null;
    this.source = null;
    this.last = null;
  }
}

/** Whether a layer changes what lies below it, and so has to be kept from what is below its group. */
const stirs = (ev: Evaluator, id: Id): boolean =>
  ev.block(id).type === 'adjustment' ||
  (ev.still && !['Normal', 'PassThrough'].includes(ev.raw<string>(id, 'blend/mode')));
const WEBKIT =
  typeof navigator !== 'undefined' &&
  /AppleWebKit/.test(navigator.userAgent) &&
  !/Chrom(e|ium)|Edg/.test(navigator.userAgent);
let paints = 0;

export interface BackendOptions {
  /** The playhead is past the end, where there is nothing. */
  beyond?: () => boolean;
  /** One block plays while the rest stands still at a time. */
  solo?: () => {
    has(id: DesignBlockId): boolean;
    at: number;
  } | null;
  canvas: HTMLCanvasElement | OffscreenCanvas;
  width: number;
  height: number;
  evaluator: Evaluator;
  page: () => Id | null;
  resolve: (uri: string) => string;
  keepBuffer?: boolean;
  /** The longest side video needs when read here. */
  detail?: number;
  onImageError?: (uri: string, why?: unknown) => void;
}

export class BlockBackend implements SceneBackend {
  readonly root = new Container();
  private background = new Graphics();
  private layers = new Container();
  private nodes = new Map<string, BlockNode>();
  private surfaces = new Map<Id, VideoSurface>();
  private images = new Map<string, { texture: Texture | null; ready: Promise<void> }>();
  private luts = new Map<string, { texture: LutTexture | null; ready: Promise<void> }>();
  private watchers = new Set<(canvas: HTMLCanvasElement | OffscreenCanvas) => void>();
  private composition = { width: 1, height: 1 };
  private output = { width: 1, height: 1 };
  private hasOutput = false;
  private backgroundKey = '';
  private used = new Set<string>();
  time = 0;
  dirty = true;
  private lastTime = NaN;
  private lastState: unknown;
  private destroyed = false;

  private constructor(
    private readonly app: Application,
    readonly options: BackendOptions,
  ) {
    this.root.addChild(this.background, this.layers);
    app.stage.addChild(this.root);
  }

  static async create(options: BackendOptions): Promise<BlockBackend> {
    const page = typeof document !== 'undefined';
    if (!page) {
      // In a worker or in Node. The parts of Pixi for pointers and screen readers need a page, so they stay out.
      await import('pixi.js/webworker');
      DOMAdapter.set({
        ...WebWorkerAdapter,
        getBaseUrl: () => globalThis.location?.href ?? 'file:///',
      });
    }
    if (page && WEBKIT) {
      // There, a decoded picture that two canvases draw, such as the preview and an export, comes out empty in one of them.
      Assets.setPreferences({ preferCreateImageBitmap: false });
    }
    const app = new Application();
    await app.init({
      canvas: options.canvas as HTMLCanvasElement,
      width: options.width,
      height: options.height,
      background: 0x000000,
      // Made with room for transparency; each kind of document says whether it has any.
      backgroundAlpha: 0,
      preference: 'webgl',
      autoStart: false,
      sharedTicker: false,
      antialias: true,
      preserveDrawingBuffer: options.keepBuffer ?? false,
      useBackBuffer: true,
      skipExtensionImports: !page,
      eventMode: 'none',
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false },
    });
    // The finished frame takes the place of the last one. Pixi would lay it over that, and what is half clear would add up.
    allowReplacing(app.renderer);
    const { backBuffer } = app.renderer as unknown as { backBuffer?: { _state: { blend: boolean } } };
    if (backBuffer) {
      backBuffer._state.blend = false;
    }
    return new BlockBackend(app, options);
  }

  /** Register beside the media engine's own node factories. */
  static readonly factories: Record<string, NodeFactory> = {
    [ROOT_KIND]: (_clip, { backend }) => (backend as BlockBackend).clock(),
  };

  /** A picture of the size of the output that stays on top of everything. */
  cover(picture: HTMLCanvasElement | OffscreenCanvas): void {
    const top = new Sprite(Texture.from(picture));
    top.width = this.output.width;
    top.height = this.output.height;
    this.app.stage.addChild(top);
    this.dirty = true;
  }

  get ev(): Evaluator {
    return this.options.evaluator;
  }

  get scale(): number {
    return this.output.width / this.composition.width;
  }

  frame = (): { width: number; height: number } => this.composition;

  // --- called by the media engine ---
  private clock(): SceneNode {
    return {
      ...noop(),
      tick: (_clip, timeUs) => {
        this.time = timeUs / 1e6;
      },
      whenReady: () => this.whenReady(),
      isPending: () => [...this.images.values()].some((i) => i.texture === null) && false,
    };
  }

  resize(width: number, height: number): void {
    this.composition = { width, height };
    if (!this.hasOutput) {
      this.output = { width, height };
    }
    this.fit();
  }

  setOutputSize(width: number, height: number): void {
    this.output = { width, height };
    this.hasOutput = true;
    this.fit();
  }

  private fit(): void {
    this.app.renderer.resize(this.output.width, this.output.height);
    this.root.scale.set(
      this.output.width / this.composition.width,
      this.output.height / this.composition.height,
    );
    this.dirty = true;
  }

  createVideo(clip: { id: string }): VideoSceneNode {
    const id = blockOfClip(clip.id);
    let visible = false;
    const node = noop();
    return {
      ...node,
      setVisible: (v) => {
        visible = v;
      },
      setFrame: (native) => {
        if (!native || !visible) {
          return;
        }
        let surface = this.surfaces.get(id);
        if (!surface) {
          this.surfaces.set(id, (surface = new VideoSurface()));
        }
        if (surface.show(native as ImageBitmap)) {
          this.dirty = true;
        }
      },
      getLocalBounds: () => null,
    };
  }

  createImage(): SceneNode {
    return noop();
  }

  createText(): SceneNode {
    return noop();
  }

  videoTexture(id: Id): Texture | null {
    const media = this.ev.media(id);
    if (media !== null && this.ev.reversed(media)) {
      const canvas = this.backwards(id, media)?.at(this.backTime(media, this.time - this.ev.start(id)));
      if (!canvas) {
        return null;
      }
      let surface = this.surfaces.get(id);
      if (!surface) {
        this.surfaces.set(id, (surface = new VideoSurface()));
      }
      surface.show(canvas as unknown as ImageBitmap);
      return surface.texture;
    }
    const old = this.turned.get(id);
    if (old) {
      old.close();
      this.turned.delete(id);
    }
    return this.surfaces.get(id)?.texture ?? null;
  }

  /** Readers for clips that play backwards. */
  private turned = new Map<Id, BackwardVideo>();
  /** Frames sit at their start, so look a hair before the moment itself. */
  private backTime(media: Id, local: number): number {
    return Math.max(0, this.ev.sourceAt(media, local) - 0.002);
  }

  private backwards(id: Id, media: Id): BackwardVideo | null {
    const raw = this.ev.raw<string>(media, 'fill/video/fileURI');
    if (!raw || raw.startsWith('offline:')) {
      return null;
    }
    const uri = this.options.resolve(raw);
    let r = this.turned.get(id);
    if (r && r.uri !== uri) {
      r.close();
      r = undefined;
    }
    if (!r) {
      this.turned.set(
        id,
        (r = new BackwardVideo(
          uri,
          this.options.detail ?? 1280,
          () => {
            this.dirty = true;
          },
          () => this.options.onImageError?.(raw),
        )),
      );
    }
    return r;
  }

  /** Wait for the pictures of reversed clips showing at a time. */
  async whenBackwards(time: number): Promise<void> {
    const { ev } = this;
    const page = this.options.page();
    if (page === null) {
      return;
    }
    await Promise.all(
      Object.values(ev.state.blocks).flatMap((b) => {
        if (b.type !== 'graphic' || ev.page(b.id) !== page) {
          return [];
        }
        const media = ev.media(b.id);
        if (media === null || !ev.reversed(media) || !ev.isActive(b.id, time)) {
          return [];
        }
        return [this.backwards(b.id, media)?.ready(this.backTime(media, time - ev.start(b.id)))];
      }),
    );
  }

  private streams = new Map<
    Id,
    {
      surface: VideoSurface;
      from: HTMLCanvasElement | HTMLVideoElement | OffscreenCanvas;
      turned: OffscreenCanvas | null;
    }
  >();

  /** A new picture for a pixel stream fill, from a canvas or a camera. */
  stream(fill: Id, from: HTMLCanvasElement | HTMLVideoElement | OffscreenCanvas): void {
    const had = this.streams.get(fill);
    if (had) {
      had.from = from;
    } else {
      this.streams.set(fill, { surface: new VideoSurface(), from, turned: null });
    }
    this.dirty = true;
    this.fresh.add(fill);
  }

  private fresh = new Set<Id>();
  streamTexture(fill: Id): Texture | null {
    const s = this.streams.get(fill);
    if (!s) {
      return null;
    }
    const way = this.ev.raw<string>(fill, 'fill/pixelStream/orientation');
    const w = 'videoWidth' in s.from ? s.from.videoWidth : s.from.width;
    const h = 'videoHeight' in s.from ? s.from.videoHeight : s.from.height;
    if (!w || !h) {
      return null;
    }
    if (!this.fresh.delete(fill) && s.surface.texture) {
      return s.surface.texture;
    }
    const side = /^(Left|Right)/.test(way);
    const W = side ? h : w;
    const H = side ? w : h;
    if (!s.turned || s.turned.width !== W || s.turned.height !== H) {
      s.turned = new OffscreenCanvas(W, H);
    }
    const g = s.turned.getContext('2d')!;
    g.save();
    g.clearRect(0, 0, W, H);
    g.translate(W / 2, H / 2);
    if (way.endsWith('Mirrored')) {
      g.scale(-1, 1);
    }
    g.rotate({ U: 0, R: Math.PI / 2, D: Math.PI, L: -Math.PI / 2 }[way[0] as 'U']);
    g.drawImage(s.from, -w / 2, -h / 2);
    g.restore();
    if (!s.surface.show(s.turned as unknown as ImageBitmap)) {
      s.surface.refresh();
    }
    return s.surface.texture;
  }

  private lotties = new Map<Id, LottieSurface>();
  private lottie(id: Id, fill: Id): LottieSurface | null {
    const raw = this.ev.raw<string>(fill, 'fill/lottie/fileURI');
    if (!raw) {
      return null;
    }
    const uri = this.options.resolve(raw);
    let l = this.lotties.get(id);
    if (l && l.uri !== uri) {
      l.close();
      l = undefined;
    }
    if (!l) {
      this.lotties.set(id, (l = new LottieSurface(uri)));
      l.ready.then(
        () => {
          this.dirty = true;
        },
        (why) => this.options.onImageError?.(raw, why),
      );
    }
    return l;
  }

  lottieTexture(id: Id, fill: Id, t: number): Texture | null {
    const l = this.lottie(id, fill);
    const { ev } = this;
    const all = ev.raw<number>(fill, 'fill/lottie/duration');
    const speed = ev.block(fill).keyframes['fill/lottie/speed'];
    const played = remapOf(speed, ev.raw<number>(fill, 'fill/lottie/speed')).at(t);
    const changed = l?.show(all > 0 && ev.raw<boolean>(fill, 'fill/lottie/looping') ? played % all : played);
    if (!l?.canvas) {
      return null;
    }
    let surface = this.surfaces.get(id);
    if (!surface) {
      this.surfaces.set(id, (surface = new VideoSurface()));
    }
    if (!surface.show(l.canvas as unknown as ImageBitmap) && changed) {
      surface.refresh();
    }
    return surface.texture;
  }

  picture = (uri: string): Texture | null => this.imageTexture(uri);
  /** The size of a picture that suits this canvas, or another one while it loads. */
  stillTexture(id: Id, fill: Id): Texture | null {
    const uri = pickSource(this.ev, id, fill, this.scale);
    const now = this.imageTexture(uri);
    if (now) {
      return now;
    }
    for (const s of (this.ev.block(fill).props['fill/image/sourceSet'] as unknown as Source[] | undefined) ??
      []) {
      const t = this.images.get(s.uri)?.texture;
      if (t) {
        return t;
      }
    }
    return null;
  }

  imageTexture(uri: string): Texture | null {
    if (!uri) {
      return null;
    }
    const painted = this.painted.get(uri);
    if (painted) {
      return painted;
    }
    let entry = this.images.get(uri);
    if (!entry) {
      const src = this.options.resolve(uri);
      entry = { texture: null, ready: Promise.resolve() };
      const mine = entry;
      // blob: addresses carry no extension, so name the parser.
      entry.ready = (
        /^data:image\/svg|\.svg([?#]|$)/i.test(src)
          ? drawing(src)
          : Assets.load<Texture>({ src, parser: 'texture' }).then(
              (t) => t ?? drawing(src),
              () => drawing(src),
            )
      ).then(
        (t) => {
          mine.texture = t;
          this.dirty = true;
        },
        () => this.options.onImageError?.(uri),
      );
      this.images.set(uri, entry);
    }
    return entry.texture;
  }

  private painted = new Map<string, Texture>();
  /** A canvas in place of a picture, as it is being painted on. */
  paint(uri: string, canvas: HTMLCanvasElement | OffscreenCanvas | null): void {
    const now = this.painted.get(uri);
    if (now && now.source.resource === canvas) {
      now.source.update();
      now.label = `painted ${++paints}`;
    } else {
      now?.destroy(true);
      this.painted.delete(uri);
      if (canvas) {
        const source = new ImageSource({
          resource: canvas as never,
          width: canvas.width,
          height: canvas.height,
        });
        this.painted.set(uri, new Texture({ source, label: `painted ${++paints}` }));
      }
    }
    this.dirty = true;
  }

  keepPicture(uri: string, picture: ImageBitmap | null): void {
    if (picture) {
      const texture = new Texture({ source: new ImageSource({ resource: picture }) });
      this.images.set(uri, { texture, ready: Promise.resolve() });
    } else {
      const entry = this.images.get(uri);
      if (entry?.texture) {
        entry.texture.destroy(true);
        this.images.delete(uri);
      }
    }
    this.dirty = true;
  }

  lut = (uri: string): LutTexture | null => {
    let entry = this.luts.get(uri);
    if (!entry) {
      const mine: { texture: LutTexture | null; ready: Promise<void> } = (entry = {
        texture: null,
        ready: Promise.resolve(),
      });
      mine.ready = fetch(this.options.resolve(uri))
        .then(async (r) => {
          if (!r.ok) {
            throw new Error(String(r.status));
          }
          const lut = parseCube(await r.text());
          mine.texture = { ...lutTexture(lut), lut };
          this.dirty = true;
        })
        .catch(() => this.options.onImageError?.(uri));
      this.luts.set(uri, entry);
    }
    return entry.texture;
  };

  /** Called with the canvas right after each frame, while its pixels can still be read. */
  watch(fn: (canvas: HTMLCanvasElement | OffscreenCanvas) => void): () => void {
    this.watchers.add(fn);
    this.dirty = true;
    return () => void this.watchers.delete(fn);
  }

  /** Every image the page shows is loaded; stills and exports wait for this. */
  async whenReady(): Promise<void> {
    for (const b of Object.values(this.ev.state.blocks)) {
      const f = b.fill === null ? undefined : this.ev.state.blocks[b.fill];
      if (f?.type === 'fill/image') {
        const sizes = (f.props['fill/image/sourceSet'] as unknown as Source[] | undefined)?.length;
        this.imageTexture(
          sizes
            ? pickSource(this.ev, b.id, f.id, this.scale)
            : this.ev.raw<string>(f.id, 'fill/image/imageFileURI'),
        );
      }
    }
    for (const b of Object.values(this.ev.state.blocks)) {
      if (b.type === 'modifier/mask') {
        this.imageTexture(this.ev.raw<string>(b.id, 'modifier/mask/imageFileURI') ?? '');
      }
      if (b.type === 'effect/color') {
        const uri = this.ev.raw<string>(b.id, 'effect/color/lut/fileURI');
        if (uri) {
          this.lut(uri);
        }
      }
    }
    for (const b of Object.values(this.ev.state.blocks)) {
      if (shaderPrograms.has(b.type)) {
        for (const [k, uri] of Object.entries(b.props)) {
          if (k.endsWith('FileURI') && typeof uri === 'string') {
            this.imageTexture(uri);
          }
        }
      }
    }
    const page = this.options.page();
    const played = Object.values(this.ev.state.blocks).flatMap((b) =>
      b.fill !== null && this.ev.state.blocks[b.fill]?.type === 'fill/lottie' && this.ev.page(b.id) === page
        ? [this.lottie(b.id, b.fill)?.ready.catch(() => {})]
        : [],
    );
    await Promise.all(played);
    await Promise.all([...this.images.values(), ...this.luts.values()].map((i) => i.ready));
  }

  render(): void {
    if (this.destroyed) {
      return;
    }
    const state = this.ev.state;
    if (!this.dirty && this.time === this.lastTime && state === this.lastState) {
      return;
    }
    this.lastTime = this.time;
    this.lastState = state;
    this.dirty = false;
    const page = this.options.page();
    this.used.clear();
    this.layers.visible = !this.options.beyond?.();
    if (page !== null && state.blocks[page]) {
      this.drawPage(page);
    }
    for (const [key, node] of this.nodes) {
      if (!this.used.has(key)) {
        node.destroy();
        this.nodes.delete(key);
      }
    }
    for (const [id, s] of this.streams) {
      if (!state.blocks[id]) {
        s.surface.destroy();
        this.streams.delete(id);
      }
    }
    for (const [id, l] of this.lotties) {
      if (!state.blocks[id]) {
        l.close();
        this.lotties.delete(id);
      }
    }
    for (const [id, r] of this.turned) {
      if (!state.blocks[id]) {
        r.close();
        this.turned.delete(id);
      }
    }
    for (const [id, surface] of this.surfaces) {
      if (!state.blocks[id]) {
        surface.destroy();
        this.surfaces.delete(id);
      }
    }
    // Transitions between two pictures need both as textures before the frame is put together.
    for (const key of this.used) {
      const n = this.nodes.get(key);
      if (n?.sheet) {
        n.sheet.prepare(this.app.renderer);
      }
      n?.bent?.prepare(this.app.renderer);
    }
    for (const key of this.used) {
      const n = this.nodes.get(key);
      if (n instanceof CutNode) {
        n.prepare(this.app.renderer, this.output);
      }
    }
    this.app.render();
    for (const fn of this.watchers) {
      fn(this.options.canvas);
    }
  }

  private drawPage(page: Id): void {
    const { ev, time } = this;
    const fill = ev.block(page).fill;
    const { width, height } = ev.size(page, time);
    const key = JSON.stringify([
      width,
      height,
      ev.raw(page, 'fill/enabled'),
      fill !== null && ev.block(fill).props,
    ]);
    // What is clear in a picture stays clear. Film is on black.
    this.app.renderer.background.alpha = ev.still ? 0 : 1;
    if (key !== this.backgroundKey) {
      this.backgroundKey = key;
      this.background.clear().rect(0, 0, width, height);
      if (fill !== null && ev.raw<boolean>(page, 'fill/enabled')) {
        paint(this.background, ev, fill, 0, width, height);
      } else if (!ev.still) {
        this.background.fill(0x000000);
      }
    }
    const mattes = new Set(Object.values(ev.state.blocks).flatMap((b) => (b.matte ? [b.matte.source] : [])));
    const order: Container[] = [];
    for (const child of ev.paintOrder(page)) {
      if (!ev.raw<boolean>(child, 'visible')) {
        continue;
      }
      if (ev.block(child).type === 'track') {
        this.drawTrack(child, '', this.layers, IDENTITY, mattes, order);
      } else {
        this.draw(child, '', this.layers, IDENTITY, mattes, order, undefined);
      }
    }
    arrange(this.layers, order);
  }

  private drawTrack(
    track: Id,
    scope: string,
    into: Container,
    space: Matrix,
    mattes: ReadonlySet<Id>,
    order: Container[],
  ): void {
    const { ev } = this;
    const items = [...ev.block(track).children]
      .map((id) => ({ id, start: ev.start(id), end: ev.end(id) }))
      .sort((a, b) => a.start - b.start);
    items.forEach((item, i) => {
      const time = this.timeFor(item.id);
      if (time < item.start - 1e-6 || time >= item.end - 1e-6) {
        return;
      }
      let cut: CutNode | null = null;
      let side: 'in' | 'out' = 'in';
      let motion: Partial<Motion> | undefined;
      let hidden = false;
      let cover: { color: number; alpha: number } | undefined;
      const across = (
        from: typeof item | undefined,
        to: typeof item | undefined,
        role: 'in' | 'out',
      ): void => {
        const transition = from && ev.block(from.id).transition;
        if (transition == null || !from || !to || !ev.block(transition)) {
          return;
        }
        const span = from.end - to.start;
        if (span <= 0.001 || time < to.start || time >= from.end) {
          return;
        }
        if (customTransitions.get(ev.block(transition).type)?.glsl) {
          cut = this.node(`${scope}cut:${from.id}`, () => new CutNode()) as CutNode;
          side = role;
          if (role === 'in') {
            cut.place(this, transition, (time - to.start) / span, time - to.start, invert(space));
            order.push(cut.outer);
          }
          return;
        }
        const f = transitionAt(ev, transition, role, (time - to.start) / span, this.composition);
        motion = { ...motion, ...f.motion };
        hidden ||= !!f.hidden;
        cover = f.cover ?? cover;
      };
      across(items[i - 1], item, 'in');
      across(item, items[i + 1], 'out');
      // On its own a clip comes in from nothing and leaves to nothing: what is under it shows through.
      const own = ev.block(item.id);
      const { head, tail } = ev.edges(item.id);
      const alone = (transition: Id | null, role: 'in' | 'out', from: number, span: number): void => {
        if (transition === null || cut || span <= 0.001 || time < from || time >= from + span) {
          return;
        }
        const p = (time - from) / span;
        if (customTransitions.get(ev.block(transition).type)?.glsl) {
          cut = this.node(`${scope}edge:${item.id}:${role}`, () => new CutNode()) as CutNode;
          side = role;
          cut.place(this, transition, p, time - from, invert(space));
          order.push(cut.outer);
          return;
        }
        const f = edgeAt(
          ev,
          transition,
          role,
          p,
          this.composition,
          ['fill/video', 'fill/image', 'fill/lottie'].includes(
            own.fill === null ? '' : ev.block(own.fill).type,
          ) || own.type === 'group',
        );
        motion = {
          ...motion,
          ...f.motion,
          alpha: ((motion as Partial<Motion> | undefined)?.alpha ?? 1) * (f.motion.alpha ?? 1),
        };
        hidden ||= !!f.hidden;
        cover = f.cover ?? cover;
      };
      if (head) {
        alone(own.headTransition, 'in', item.start, head);
      }
      if (tail) {
        alone(own.tailTransition, 'out', item.end - tail, tail);
      }
      if (cut) {
        const own: Container[] = [];
        const holder = (cut as CutNode).sides[side];
        this.draw(item.id, scope, holder, IDENTITY, mattes, own, motion);
        arrange(holder, own);
        return;
      }
      if (!hidden) {
        this.draw(item.id, scope, into, space, mattes, order, motion);
      }
      if (cover && !hidden) {
        const node = this.node(`${scope}cover:${track}`, () => new CoverNode()) as CoverNode;
        node.set(this.composition, cover);
        node.root.setFromMatrix(matrix.set(...invert(space)));
        order.push(node.root);
      }
    });
  }

  private node(key: string, make: () => BlockNode): BlockNode {
    this.used.add(key);
    let node = this.nodes.get(key);
    if (!node) {
      this.nodes.set(key, (node = make()));
    }
    return node;
  }

  /** Draw a block and its children into `into`, whose page-space matrix is `space`. */
  private draw(
    id: Id,
    scope: string,
    into: Container,
    space: Matrix,
    mattes: ReadonlySet<Id>,
    order: Container[],
    extra: Partial<Motion> | undefined,
    asMatte = false,
  ): BlockNode | null {
    const clock = this.time;
    this.time = this.timeFor(id);
    try {
      return this.drawAt(id, scope, into, space, mattes, order, extra, asMatte);
    } finally {
      this.time = clock;
    }
  }

  /** The playhead, or where everything but the one that plays on its own stands still. */
  private timeFor(id: Id): number {
    const s = this.options.solo?.();
    return !s || s.has(id) ? this.time : s.at;
  }

  private drawAt(
    id: Id,
    scope: string,
    into: Container,
    space: Matrix,
    mattes: ReadonlySet<Id>,
    order: Container[],
    extra: Partial<Motion> | undefined,
    asMatte: boolean,
  ): BlockNode | null {
    const { ev, time } = this;
    const block = ev.block(id);
    if (
      !block ||
      !ev.raw<boolean>(id, 'visible') ||
      !ev.isActive(id, time) ||
      block.type === 'audio' ||
      (!asMatte && mattes.has(id))
    ) {
      return null;
    }
    const node = this.node(`${scope}${id}`, () => new BlockNode());
    const world = ev.worldMatrix(id, time);
    const motion = combine(motionAt(ev, id, time, this.composition), extra);
    node.update(this, id, multiply(invert(space), world), motion, space);
    if (block.type === 'group') {
      const inner: Container[] = [];
      // Children move with the group's animation, but take their place from its resting matrix.
      for (const child of ev.paintOrder(id)) {
        if (ev.block(child).type === 'track') {
          if (ev.raw<boolean>(child, 'visible')) {
            this.drawTrack(child, `${scope}${id}/`, node.content, world, mattes, inner);
          }
        } else {
          this.draw(
            child,
            `${scope}${id}/`,
            node.content,
            world,
            mattes,
            inner,
            undefined,
            asMatte && mattes.has(child),
          );
        }
      }
      arrange(node.content, [...new Set(inner)]);
    }
    order.push(node.outer);
    if (block.matte && ev.state.blocks[block.matte.source]) {
      const source = this.draw(
        block.matte.source,
        `${scope}${id}~`,
        into,
        space,
        mattes,
        order,
        undefined,
        true,
      );
      node.setMatte(source?.outer ?? null, block.matte.mode);
      if (!source && !block.matte.mode.endsWith('Inverted')) {
        node.outer.visible = false;
      }
    } else {
      node.setMatte(undefined, 'Alpha');
    }
    return node;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    for (const node of this.nodes.values()) {
      node.destroy();
    }
    for (const r of this.turned.values()) {
      r.close();
    }
    for (const l of this.lotties.values()) {
      l.close();
    }
    for (const s of this.surfaces.values()) {
      s.destroy();
    }
    this.app.destroy({ removeView: false }, { children: true });
  }
}

const noop = (): SceneNode => ({ setPlacement() {}, setVisible() {}, setZ() {}, update() {}, destroy() {} });
/** Put exactly these children in this order, touching the scene graph only when it changed. */
function arrange(parent: Container, order: Container[]): void {
  if (parent.children.length === order.length && order.every((c, i) => parent.children[i] === c)) {
    return;
  }
  parent.removeChildren();
  if (order.length) {
    parent.addChild(...order);
  }
}
function combine(a: Motion, b: Partial<Motion> | undefined): Motion {
  if (!b) {
    return a;
  }
  return {
    ...a,
    dx: a.dx + (b.dx ?? 0),
    dy: a.dy + (b.dy ?? 0),
    scale: a.scale * (b.scale ?? 1),
    alpha: a.alpha * (b.alpha ?? 1),
    reveal: Math.min(a.reveal, b.reveal ?? 1),
    edge: b.reveal !== undefined ? b.edge! : a.edge,
  };
}
const rgba = (c: Color): { color: number; alpha: number } => ({ color: hex(c), alpha: c.a });

type StrokeInput = NonNullable<Parameters<Graphics['stroke']>[0]>;
/** The end of a line where the other end looks different. */
function tip(
  g: Graphics,
  from: readonly [number, number],
  at: readonly [number, number],
  kind: string,
  w: number,
  ink: object,
): void {
  if (kind === 'Butt') {
    return;
  }
  const a = Math.atan2(at[1] - from[1], at[0] - from[0]);
  const r = w / 2;
  const p = (x: number, y: number): [number, number] => [
    at[0] + Math.cos(a) * x - Math.sin(a) * y,
    at[1] + Math.sin(a) * x + Math.cos(a) * y,
  ];
  g.poly(
    (kind === 'Square'
      ? [p(0, -r), p(r, -r), p(r, r), p(0, r)]
      : Array.from({ length: 17 }, (_, i) => {
          const t = -Math.PI / 2 + (i / 16) * Math.PI;
          return p(Math.cos(t) * r, Math.sin(t) * r);
        })
    ).flat(),
  ).fill(ink as never);
}
/** What a fill block paints with, for anything that isn't a plain area. */
function inkOf(
  ev: Evaluator,
  fill: Id,
  t: number,
  width: number,
  height: number,
  backend: BlockBackend,
): Record<string, unknown> {
  const type = ev.block(fill).type;
  if (type === 'fill/color') {
    return rgba(ev.color(fill, 'fill/color/value', t));
  }
  if (type === 'fill/gradient/linear' || type === 'fill/gradient/radial') {
    return { fill: gradient(ev, fill, t, width, height) };
  }
  const texture =
    type === 'fill/image'
      ? backend.imageTexture(ev.raw<string>(fill, 'fill/image/imageFileURI'))
      : swatch(ev, fill, t, width, height);
  if (!texture) {
    return { color: 0, alpha: 0 };
  }
  return {
    texture,
    color: 0xffffff,
    alpha: 1,
    textureSpace: 'global',
    matrix: new PixiMatrix().scale(width / texture.width, height / texture.height),
  };
}
/** A picture repeated over the clip. */
function tiled(
  ev: Evaluator,
  fill: Id,
  t: number,
  width: number,
  height: number,
  backend: BlockBackend,
): Texture | null {
  if (ev.block(fill).type !== 'fill/image') {
    return null;
  }
  const mode = ev.raw<string>(fill, 'fill/image/tileMode');
  if (mode === 'None') {
    return null;
  }
  const uri = ev.raw<string>(fill, 'fill/image/imageFileURI');
  const picture = backend.imageTexture(uri);
  if (!picture) {
    return null;
  }
  const n = (k: string): number => ev.num(fill, `fill/image/${k}`, t);
  const k = Math.min(2, 4096 / Math.max(width, height, 1));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const key = JSON.stringify([
    uri,
    mode,
    n('tileWidth'),
    n('tileHeight'),
    n('tileOffsetX'),
    n('tileOffsetY'),
    w,
    h,
  ]);
  const had = swatches.get(key);
  if (had) {
    return had;
  }
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d');
  const tw = Math.max(1, n('tileWidth') * k);
  const th = Math.max(1, n('tileHeight') * k);
  const ox = ((((n('tileOffsetX') * k) % (tw * 2)) + tw * 2) % (tw * 2)) - tw * 2;
  const oy = ((((n('tileOffsetY') * k) % (th * 2)) + th * 2) % (th * 2)) - th * 2;
  if (!g || (w / tw) * (h / th) > 40000) {
    return null;
  }
  for (let j = 0, y = oy; y < h; y += th, j++) {
    for (let i = 0, x = ox; x < w; x += tw, i++) {
      const fx = mode === 'Mirror' && i % 2;
      const fy = mode === 'Mirror' && j % 2;
      g.setTransform(fx ? -1 : 1, 0, 0, fy ? -1 : 1, fx ? x + tw : x, fy ? y + th : y);
      g.drawImage(picture.source.resource as CanvasImageSource, 0, 0, tw, th);
    }
  }
  const texture = Texture.from({ resource: canvas, antialias: true } as never, true);
  swatches.set(key, texture);
  return texture;
}
const swatches = new Map<string, Texture>();
/** Cone and stripe fills, which are drawn once as a picture. */
function swatch(ev: Evaluator, fill: Id, t: number, width: number, height: number): Texture | null {
  const type = ev.block(fill).type;
  const n = (k: string): number => ev.num(fill, `${type}/${k}`, t);
  const k = Math.min(2, 2048 / Math.max(width, height, 1));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  if (type !== 'fill/gradient/conical' && type !== 'fill/stripe') {
    return null;
  }
  const key = JSON.stringify([type, ev.findValues(fill, t), w, h]);
  const had = swatches.get(key);
  if (had) {
    return had;
  }
  const canvas = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(w, h);
  const g = canvas?.getContext('2d');
  if (!canvas || !g) {
    return null;
  }
  const css = (c: Color): string => `rgba(${c.r * 255},${c.g * 255},${c.b * 255},${c.a})`;
  if (type === 'fill/gradient/conical') {
    const c = g.createConicGradient(n('angle'), n('centerPointX') * w, n('centerPointY') * h);
    const spread = Math.max(0.001, Math.min(1, n('spread')));
    for (const s of ev.raw<GradientColorStop[]>(fill, 'fill/gradient/colors')) {
      c.addColorStop(Math.min(1, Math.max(0, s.stop * spread)), css(s.color));
    }
    g.fillStyle = c;
    g.fillRect(0, 0, w, h);
  } else {
    const line = n('width') * k;
    const step = line + n('gap') * k;
    const reach = Math.hypot(w, h);
    g.rotate(-n('angle'));
    g.fillStyle = css(ev.color(fill, 'fill/stripe/color', t));
    /* From the corner, with half a gap first. */ if (step > 0.2) {
      for (let x = (step - line) / 2 - Math.ceil(reach / step) * step; x < reach; x += step) {
        g.fillRect(x, -reach, line, reach * 2);
      }
    }
  }
  const texture = Texture.from({ resource: canvas, antialias: true } as never, true);
  if (swatches.size > 60) {
    const [k0, old] = [...swatches][0]!;
    swatches.delete(k0);
    old.destroy(true);
  }
  swatches.set(key, texture);
  return texture;
}
function paint(g: Graphics, ev: Evaluator, fill: Id, local: number, width: number, height: number): void {
  const type = ev.block(fill).type;
  if (type === 'fill/color') {
    g.fill(rgba(ev.color(fill, 'fill/color/value', local)));
    return;
  }
  if (type === 'fill/gradient/conical' || type === 'fill/stripe') {
    const texture = swatch(ev, fill, local, width, height);
    if (texture) {
      g.fill({
        texture,
        color: 0xffffff,
        textureSpace: 'global',
        matrix: new PixiMatrix().scale(width / texture.width, height / texture.height),
      });
    }
    return;
  }
  if (type.startsWith('fill/gradient')) {
    g.fill(gradient(ev, fill, local, width, height));
  }
}
function gradient(ev: Evaluator, fill: Id, local: number, width: number, height: number): FillGradient {
  const type = ev.block(fill).type;
  const n = (k: string): number => ev.num(fill, `${type}/${k}`, local);
  const stops = ev
    .raw<GradientColorStop[]>(fill, 'fill/gradient/colors')
    .map((s) => ({ offset: s.stop, color: [s.color.r, s.color.g, s.color.b, s.color.a] }));
  return type === 'fill/gradient/linear'
    ? new FillGradient({
        type: 'linear',
        start: { x: n('startPointX') * width, y: n('startPointY') * height },
        end: { x: n('endPointX') * width, y: n('endPointY') * height },
        colorStops: stops,
        textureSpace: 'global',
      })
    : new FillGradient({
        type: 'radial',
        center: { x: n('centerPointX') * width, y: n('centerPointY') * height },
        innerRadius: 0,
        outerCenter: { x: n('centerPointX') * width, y: n('centerPointY') * height },
        outerRadius: Math.max(1, n('radius') * Math.min(width, height)),
        colorStops: stops,
        textureSpace: 'global',
      });
}

/** Replaces an adjustment layer's own pixels with whatever has been drawn under it, for the filters after this one. */
class BelowFilter extends Filter {
  constructor() {
    super({
      blendRequired: true,
      glProgram: GlProgram.from({
        vertex: defaultFilterVert,
        name: 'below',
        fragment:
          'precision highp float;\nin vec2 vTextureCoord;\nout vec4 finalColor;\nuniform sampler2D uTexture;\nuniform sampler2D uBackTexture;\nvoid main() { finalColor = texture(uBackTexture, vTextureCoord) * step(0.5, texture(uTexture, vTextureCoord).a); }',
      }),
      resources: {},
    });
  }
}
const matrix = new PixiMatrix();
class BlockNode {
  /** Carries the matte. */
  readonly outer = new Container();
  /** Placement, opacity, blending and filters. */
  readonly root = new Container();
  /** Everything drawn; carries the wipe mask. */
  readonly content = new Container();
  private shadow: Graphics | null = null;
  private shadowBlur: BlurFilter | null = null;
  private shadowHole: Graphics | null = null;
  private fills: Graphics[] = [];
  private strokes: Graphics[] = [];
  private media: {
    sprite: Sprite;
    mask: Graphics;
    maskKey: string;
    view: Texture | null;
    viewKey: string;
  } | null = null;

  private text: Text | null = null;
  private keys: Record<string, string> = {};
  private wipe: Graphics | null = null;
  private effects = new EffectStack();
  /** Blends what the other filters made with what is below. */
  private mixer: { mode: string; filter: Filter | null } | null = null;
  private blur: BlurFilter | null = null;
  private soft: SoftFilter | null = null;
  private alphaFilter: AlphaFilter | null = null;
  sheet: MaskSheet | null = null;
  bent: Bent | null = null;
  private smear: MotionBlurFilter | null = null;
  private warp: WarpFilter | null = null;
  private letters: Container | null = null;
  private rich: {
    box: Container;
    back: Graphics;
    front: Graphics;
    words: Container;
    layout: RichLayout;
  } | null = null;

  private frameMask: Graphics | null = null;
  private below: BelowFilter | null = null;
  private matte: AlphaMask | null = null;
  private luma: ColorMatrixFilter | null = null;
  private filterKey = '';

  constructor() {
    this.outer.addChild(this.root);
    this.root.addChild(this.content);
  }

  update(backend: BlockBackend, id: Id, local: Matrix, motion: Motion, space: Matrix): void {
    const { ev, time } = backend;
    const b = ev.block(id);
    const t = time - ev.start(id);
    const { width, height } = ev.size(id, time);
    const cx = width / 2;
    const cy = height / 2;
    const m = moved(local, motion, cx, cy);
    this.outer.visible = true;
    this.root.setFromMatrix(matrix.set(...m));

    if (b.type === 'graphic') {
      this.drawGraphic(backend, id, t, width, height, motion);
    } else if (b.type === 'text') {
      this.drawText(backend, id, t, width, height, motion, Math.hypot(m[0], m[1]) * backend.scale);
    }
    this.drawWipe(motion, width, height, b.type, b.type === 'text' ? this.inkOfText(ev, id, t) : null);
    const zoomed = motion.inner !== null && this.media === null;
    if (b.type === 'group' || zoomed || this.frameMask) {
      this.clip(
        (zoomed || (b.type === 'group' && ev.raw<boolean>(id, 'clipped'))) &&
          motion.reveal >= 1 &&
          !motion.swipe,
        width,
        height,
        b.type === 'text',
      );
    }
    if (zoomed) {
      const { x, y, zoom } = motion.inner!;
      this.content.position.set(
        width / 2 - (width / 2) * zoom + x * width,
        height / 2 - (height / 2) * zoom + y * height,
      );
      this.content.scale.set(zoom);
    } else {
      this.content.position.set(0, 0);
      this.content.scale.set(1);
    }

    // Filters, in order: the block's effects, its blur, then group opacity.
    const alpha = ev.num(id, 'opacity', t) * motion.alpha;
    const toScreen = multiply(multiply([backend.scale, 0, 0, backend.scale, 0, 0], space), m);
    const masked =
      b.modifiers.length > 0 &&
      (this.sheet ??= new MaskSheet()).update(
        ev,
        id,
        t,
        width,
        height,
        toScreen,
        Math.hypot(toScreen[0], toScreen[1]),
        backend.picture,
      );
    const back = invert(toScreen);
    const filters: Filter[] = this.effects.sync(
      ev,
      b.effects,
      t,
      backend.frame,
      backend.lut,
      {
        x: [back[0] / width, back[2] / width, back[4] / width],
        y: [back[1] / height, back[3] / height, back[5] / height],
        width,
        height,
        scale: backend.scale,
      },
      backend.picture,
    );
    // A clip is cut first and its effects see the cut shape. An adjustment layer is cut last, so it only changes that area.
    if (masked && b.type !== 'adjustment') {
      filters.unshift(this.sheet!.filter!);
    }
    if (b.type === 'adjustment') {
      this.drawAdjustment(width, height);
      filters.unshift((this.below ??= new BelowFilter()));
    }
    const own = b.blur !== null && ev.raw<boolean>(id, 'blur/enabled') ? ev.block(b.blur) : null;
    const even = own?.type === 'blur/uniform';
    const inside = even && ev.raw<string>(own.id, 'blur/uniform/mode') === 'Fill';
    const blur =
      motion.blur +
      (even && !inside ? ev.num(own.id, 'blur/uniform/intensity', t) * backend.frame().height * 0.06 : 0);
    if (own && (inside || !even)) {
      const n = (k: string): number => ev.num(own.id, `${own.type}/${k}`, t);
      const px = Math.hypot(toScreen[0], toScreen[1]);
      const round = own.type === 'blur/radial';
      const sigma = (even ? n('intensity') * INTENSITY : n('blurRadius') * RADIUS) * px;
      if (sigma > 0.05) {
        const place = {
          x: [back[0] / width, back[2] / width, back[4] / width] as [number, number, number],
          y: [back[1] / height, back[3] / height, back[5] / height] as [number, number, number],
          width,
          height,
        };
        const shape = b.shape !== null ? ev.block(b.shape) : null;
        const square =
          b.type === 'graphic' &&
          shape?.type === 'shape/rect' &&
          !b.modifiers.length &&
          !ev.raw<boolean>(id, 'stroke/enabled') &&
          ['TL', 'TR', 'BL', 'BR'].every((c) => !ev.raw<number>(shape.id, `shape/rect/cornerRadius${c}`));
        (this.soft ??= new SoftFilter('blur')).set({
          sigma,
          keep: true,
          ...(square ? { box: { sigma: sigma / px, place } } : {}),
          ...(even
            ? {}
            : {
                tilt: {
                  kind: round ? 2 : own.type === 'blur/mirrored' ? 1 : 0,
                  points: round ? [n('x'), n('y'), 0, 0] : [n('x1'), n('y1'), n('x2'), n('y2')],
                  size: round ? n('radius') : own.type === 'blur/mirrored' ? n('size') : 0,
                  ramp: round ? n('gradientRadius') : own.type === 'blur/mirrored' ? n('gradientSize') : 1,
                  place,
                },
              }),
        });
        filters.push(this.soft);
      }
    }
    const lateMask = masked && b.type === 'adjustment' ? this.sheet!.filter! : null;
    if (blur > 0.05) {
      this.blur ??= new BlurFilter({ quality: 4 });
      this.blur.strength = blur * backend.scale;
      filters.push(this.blur);
    }
    const look = lookOf(ev, id, t, width, height);
    if (
      look.kind === 'gone' ||
      (look.kind === 'seen' && !(this.warp ??= new WarpFilter()).set(look.map, toScreen, width, height))
    ) {
      this.outer.visible = false;
    } else if (look.kind === 'seen') {
      filters.push(this.warp!);
    }
    if (b.type !== 'adjustment' && ev.raw<boolean>(id, 'motionBlur/enabled')) {
      const trail = trailOf(ev, id, time, backend.frame(), backend.scale, space, m, width, height);
      if (trail) {
        this.smear ??= new MotionBlurFilter();
        this.smear.set(trail);
        filters.push(this.smear);
      }
    }
    if (lateMask) {
      filters.push(lateMask);
    }
    const blending = ev.raw<string>(id, 'blend/mode');
    const flatten =
      (b.type === 'group' &&
        (alpha < 1 || (blending !== 'PassThrough' && b.children.some((c) => stirs(ev, c))))) ||
      (b.type === 'adjustment' && alpha < 1);
    if (flatten) {
      this.alphaFilter ??= new AlphaFilter({ alpha: 1 });
      this.alphaFilter.alpha = alpha;
      filters.push(this.alphaFilter);
    }
    this.root.alpha = flatten ? 1 : Math.min(1, Math.max(0, alpha));
    // Over an empty background only the slower way of multiplying is right. A film has none.
    const mode =
      ev.still && b.type === 'adjustment'
        ? 'nle-adjusted'
        : ev.still && blending === 'Multiply'
          ? 'nle-multiply'
          : (BLEND[blending] ?? 'normal');
    if (filters.length && this.mixer?.mode !== mode) {
      this.mixer?.filter?.destroy();
      this.mixer = { mode, filter: blendFilter(mode) };
    }
    if (filters.length && this.mixer?.filter) {
      filters.push(this.mixer.filter);
    }
    const key = `${filters.map((f) => f.uid).join()}|${mode}`;
    if (key !== this.filterKey) {
      this.filterKey = key;
      for (const f of filters) {
        f.antialias = 'inherit';
        f.resolution = 'inherit';
        if (f !== this.mixer?.filter) {
          f.blendMode = 'normal';
        }
      }
      if (filters.length && !this.mixer?.filter) {
        filters[filters.length - 1]!.blendMode = mode as never;
      }
      this.root.filters = filters;
      this.root.blendMode = filters.length ? 'inherit' : (mode as never);
    }
  }

  private drawAdjustment(width: number, height: number): void {
    this.fit(this.fills, 1);
    if (this.changed('fill', `${width}x${height}`)) {
      this.fills[0]!.clear().rect(0, 0, width, height).fill(0xffffff);
    }
    this.stack();
  }

  private changed(slot: string, key: string): boolean {
    if (this.keys[slot] === key) {
      return false;
    }
    this.keys[slot] = key;
    return true;
  }

  private drawGraphic(
    backend: BlockBackend,
    id: Id,
    t: number,
    width: number,
    height: number,
    motion: Motion,
  ): void {
    const { ev } = backend;
    const b = ev.block(id);
    const outline = outlineOf(ev, b.shape, t, width, height, b.modifiers);
    const fill = b.fill !== null && ev.raw<boolean>(id, 'fill/enabled') ? b.fill : null;
    const fillType = fill === null ? '' : ev.block(fill).type;
    const isMedia =
      fillType === 'fill/image' ||
      fillType === 'fill/video' ||
      fillType === 'fill/lottie' ||
      fillType === 'fill/pixelStream';
    const bends = b.shape === null ? b.modifiers : [...ev.block(b.shape).modifiers, ...b.modifiers];
    const copies = this.copies(ev, bends, t);

    this.drawShadow(backend, id, t, outline, fill !== null);

    // Solid and gradient fills, once per repeater copy.
    const solid = fill !== null && !isMedia && !isOpen(outline);
    this.fit(this.fills, solid ? copies.length : 0);
    if (solid) {
      const props = ev.findValues(fill, t);
      const dirty = this.changed('fill', outline.key + JSON.stringify(props) + copies.length);
      copies.forEach((c, i) => {
        const g = this.fills[i]!;
        if (dirty) {
          g.clear().path(buildPath(outline));
          paint(g, ev, fill, t, width, height);
        }
        place(g, c, width, height);
      });
    } else {
      delete this.keys.fill;
    }

    if (isMedia) {
      this.drawMedia(backend, id, fill!, fillType === 'fill/video', t, outline, motion.inner);
    } else if (this.media) {
      this.media.sprite.destroy();
      this.media.mask.destroy();
      this.media.view?.destroy(false);
      this.media = null;
    }

    const stroked = ev.raw<boolean>(id, 'stroke/enabled') && ev.num(id, 'stroke/width', t) > 0;
    this.fit(this.strokes, stroked ? copies.length : 0);
    if (stroked) {
      const w = ev.num(id, 'stroke/width', t);
      const color = ev.color(id, 'stroke/color', t);
      const style = ev.raw<string>(id, 'stroke/style');
      const trimmer = bends.find((x) => ev.block(x).type === 'modifier/trim');
      const trim =
        trimmer === undefined
          ? null
          : {
              start: ev.num(trimmer, 'modifier/trim/start', t),
              end: ev.num(trimmer, 'modifier/trim/end', t),
              offset: ev.num(trimmer, 'modifier/trim/offset', t),
            };
      const position = ev.raw<string>(id, 'stroke/position');
      const corner = ev.raw<string>(id, 'stroke/cornerGeometry');
      const list = ev.raw<never>(id, 'stroke/dashArray') as unknown as number[];
      const dash = list.length
        ? list.length % 2
          ? [...list, ...list]
          : list
        : (DASH[style]?.map((v) => v * w) ?? null);
      const shift = ev.num(id, 'stroke/dashOffset', t);
      const limit = ev.raw<number>(id, 'stroke/miterLimit');
      const one = trimmer !== undefined && ev.raw<string>(trimmer, 'modifier/trim/mode') === 'Individual';
      const round = !list.length && (style.endsWith('Round') || style === 'Dotted');
      const cap = (k: string): string => ev.raw<string>(id, `stroke/${k}`);
      const ends = [cap('startCap'), cap('endCap')] as const;
      const dashes = round
        ? (['Round', 'Round'] as const)
        : ([cap('dashStartCap'), cap('dashEndCap')] as const);
      const painted = b.strokeFill != null && ev.state.blocks[b.strokeFill] ? b.strokeFill : null;
      const dirty = this.changed(
        'stroke',
        [
          outline.key,
          w,
          JSON.stringify(color),
          style,
          trim && [trim.start, trim.end, trim.offset, one].join(),
          position,
          corner,
          copies.length,
          dash,
          shift,
          limit,
          ends,
          dashes,
          painted !== null && JSON.stringify(ev.findValues(painted, t)),
        ].join('|'),
      );
      copies.forEach((c, i) => {
        const g = this.strokes[i]!;
        if (dirty) {
          g.clear();
          const ink: Record<string, unknown> =
            painted === null ? rgba(color) : inkOf(ev, painted, t, width, height, backend);
          const stroke = {
            width: w,
            ...ink,
            join: corner.toLowerCase() as 'miter',
            miterLimit: Math.max(1, limit),
          } as object;
          const open =
            isOpen(outline) ||
            !!trim ||
            (outline.type === 'shape/vector_path' && !/z\s*$/i.test(outline.path));
          if (trim || dash || open) {
            const pieces = strokePieces(outline, trim, dash, shift, one, !list.length);
            pieces.forEach((piece, k) => {
              const caps = dash ? dashes : ends;
              const soft: readonly [string, string] =
                trim && !dash && corner === 'Round'
                  ? ['Round', 'Round']
                  : dash && open
                    ? [
                        k === 0 ? (ends[0] === 'Butt' ? dashes[0] : ends[0]) : dashes[0],
                        k === pieces.length - 1 ? (ends[1] === 'Butt' ? dashes[1] : ends[1]) : dashes[1],
                      ]
                    : caps;
              const exact = soft[0] === 'Butt' && soft[1] === 'Butt' ? band(outline, piece, w) : null;
              if (exact) {
                g.poly(exact.flat()).fill(ink as never);
                return;
              }
              g.poly(piece.flat(), false).stroke({
                ...stroke,
                cap: soft[0] === soft[1] ? soft[0].toLowerCase() : 'butt',
              } as StrokeInput);
              if (soft[0] !== soft[1]) {
                const z = piece.length - 1;
                tip(g, piece[1]!, piece[0]!, soft[0], w, ink);
                tip(g, piece[z - 1]!, piece[z]!, soft[1], w, ink);
              }
            });
          } else {
            g.path(buildPath(outline)).stroke({
              ...stroke,
              cap: 'round',
              alignment: position === 'Inner' ? 1 : position === 'Outer' ? 0 : 0.5,
            } as StrokeInput);
          }
        }
        place(g, c, width, height);
      });
    } else {
      delete this.keys.stroke;
    }
    this.stack();
  }

  /** Repeater copies as offsets from the original, first copy first. */
  private copies(ev: Evaluator, modifiers: readonly Id[], t: number): Copy[] {
    const id = modifiers.find((m) => ev.block(m).type === 'modifier/repeater');
    if (id === undefined) {
      return [{ x: 0, y: 0, rotation: 0, sx: 1, sy: 1, alpha: 1 }];
    }
    const n = (k: string): number => ev.num(id, `modifier/repeater/${k}`, t);
    const count = Math.max(1, Math.round(n('copies')));
    const above = ev.raw<string>(id, 'modifier/repeater/composite') === 'Above';
    const all = Array.from({ length: count }, (_, i) => {
      const k = i + n('offset');
      const p = count === 1 ? 0 : i / (count - 1);
      return {
        ax: n('anchorX'),
        ay: n('anchorY'),
        x: n('positionX') * k,
        y: n('positionY') * k,
        rotation: n('rotation') * k,
        sx: n('scaleX') ** k,
        sy: n('scaleY') ** k,
        alpha: n('startOpacity') + (n('endOpacity') - n('startOpacity')) * p,
      };
    });
    // Later ones are drawn over earlier ones; `Below` puts the first on top.
    return above ? all : all.reverse();
  }

  private drawShadow(backend: BlockBackend, id: Id, t: number, outline: Outline, filled: boolean): void {
    const { ev } = backend;
    if (!ev.raw<boolean>(id, 'dropShadow/enabled')) {
      if (this.shadowHole) {
        if (this.shadow) {
          this.shadow.mask = null;
        }
        this.shadowHole.destroy();
        this.shadowHole = null;
      }
      this.shadow?.destroy();
      this.shadow = null;
      delete this.keys.shadow;
      return;
    }
    const color = ev.color(id, 'dropShadow/color', t);
    const strokeWidth = ev.raw<boolean>(id, 'stroke/enabled') ? ev.num(id, 'stroke/width', t) : 0;
    let grow = 0;
    if (!this.shadow) {
      this.shadow = new Graphics();
      this.shadowBlur = new BlurFilter({ quality: 4 });
      this.shadow.filters = [this.shadowBlur];
      delete this.keys.shadow;
    }
    if (
      this.changed(
        'shadow',
        outline.key +
          JSON.stringify(color) +
          strokeWidth +
          filled +
          (grow = ev.num(id, 'dropShadow/spread', t)),
      )
    ) {
      this.shadow.clear().path(buildPath(outline));
      if (filled && !isOpen(outline)) {
        this.shadow.fill(rgba(color));
      }
      if (strokeWidth || grow > 0) {
        this.shadow.stroke({
          width: Math.max(0, strokeWidth + Math.max(0, grow) * 2),
          ...rgba(color),
          join: grow > 0 ? 'round' : 'miter',
        });
      }
    }
    if (ev.raw<boolean>(id, 'dropShadow/clip')) {
      if (!this.shadowHole) {
        this.shadowHole = new Graphics();
        this.content.addChild(this.shadowHole);
        delete this.keys.hole;
      }
      if (this.changed('hole', outline.key)) {
        this.shadowHole.clear().path(buildPath(outline)).fill(0xffffff);
      }
      this.shadow.setMask({ mask: this.shadowHole, inverse: true });
    } else if (this.shadowHole) {
      this.shadow.mask = null;
      this.shadowHole.destroy();
      this.shadowHole = null;
    }
    this.shadow.position.set(ev.num(id, 'dropShadow/offset/x', t), ev.num(id, 'dropShadow/offset/y', t));
    this.shadowBlur!.strengthX = (ev.num(id, 'dropShadow/blurRadius/x', t) / 2) * backend.scale;
    this.shadowBlur!.strengthY = (ev.num(id, 'dropShadow/blurRadius/y', t) / 2) * backend.scale;
  }

  private drawMedia(
    backend: BlockBackend,
    id: Id,
    fill: Id,
    video: boolean,
    t: number,
    o: Outline,
    inner: Motion['inner'],
  ): void {
    const { ev } = backend;
    const texture = video
      ? backend.videoTexture(id)
      : ev.block(fill).type === 'fill/lottie'
        ? backend.lottieTexture(id, fill, t)
        : ev.block(fill).type === 'fill/pixelStream'
          ? backend.streamTexture(fill)
          : (tiled(ev, fill, t, o.width, o.height, backend) ?? backend.stillTexture(id, fill));
    this.media ??= {
      sprite: new Sprite(Texture.EMPTY),
      mask: new Graphics(),
      maskKey: '',
      view: null,
      viewKey: '',
    };
    const { sprite, mask } = this.media;
    if (!texture || texture.destroyed) {
      sprite.visible = false;
      mask.visible = false;
      return;
    }
    sprite.visible = true;
    const fit = fitOf(ev, id, t, o.width, o.height, texture.width, texture.height);
    const { rotation } = fit;
    let { x, y, w, h } = fit;
    if (inner) {
      const { zoom } = inner;
      x = o.width / 2 + (x - o.width / 2) * zoom + inner.x * o.width;
      y = o.height / 2 + (y - o.height / 2) * zoom + inner.y * o.height;
      w *= zoom;
      h *= zoom;
    }
    const plain = isPlainRect(o) && rotation === 0 && w > 0 && h > 0;
    if (plain) {
      // A straight crop is just a smaller texture frame: no mask, clean edges.
      const left = Math.max(0, -x / w);
      const top = Math.max(0, -y / h);
      const right = Math.min(1, (o.width - x) / w);
      const bottom = Math.min(1, (o.height - y) / h);
      const key = [
        texture.uid,
        texture.source.uid,
        texture.width,
        texture.height,
        left,
        top,
        right,
        bottom,
      ].join();
      if (key !== this.media.viewKey) {
        this.media.view?.destroy(false);
        this.media.viewKey = key;
        this.media.view =
          right > left && bottom > top
            ? new Texture({
                source: texture.source,
                frame: new Rectangle(
                  left * texture.width,
                  top * texture.height,
                  (right - left) * texture.width,
                  (bottom - top) * texture.height,
                ),
              })
            : null;
      }
      sprite.texture = this.media.view ?? Texture.EMPTY;
      sprite.anchor.set(0);
      sprite.rotation = 0;
      sprite.position.set(x + left * w, y + top * h);
      sprite.width = (right - left) * w;
      sprite.height = (bottom - top) * h;
      if (sprite.mask) {
        sprite.mask = null;
      }
      mask.visible = false;
    } else {
      sprite.texture = texture;
      sprite.anchor.set(0.5);
      sprite.rotation = rotation;
      sprite.position.set(x + w / 2, y + h / 2);
      sprite.width = Math.abs(w);
      sprite.height = Math.abs(h);
      if (this.media.maskKey !== o.key) {
        this.media.maskKey = o.key;
        mask.clear().path(buildPath(o)).fill(0xffffff);
      }
      mask.visible = true;
      if (sprite.mask !== mask) {
        sprite.mask = mask;
      }
    }
  }

  private drawText(
    backend: BlockBackend,
    id: Id,
    t: number,
    width: number,
    height: number,
    motion: Motion,
    zoom: number,
  ): void {
    const { ev } = backend;
    const full = shownText(ev, id);
    const source = sourceOf(ev, id);
    const lit = highlightOf(ev, id, t);
    const rich = isRich(source, lit !== null);
    let shown = full;
    if (motion.text < 1) {
      if (motion.words) {
        const words = full.split(/(\s+)/);
        shown = words.slice(0, Math.floor(motion.text * Math.ceil(words.length / 2)) * 2).join('');
      } else {
        shown = [...full].slice(0, Math.floor(motion.text * [...full].length)).join('');
      }
    }
    const line = ev.raw<string>(id, 'text/path');
    const road = line ? walkOf(ev.raw<boolean>(id, 'text/pathFlipped') ? reversePath(line) : line) : null;
    const wrap = road || ev.raw<string>(id, 'width/mode') === 'Auto' ? null : width;
    const fill = ev.block(id).fill;
    const color =
      fill !== null && ev.block(fill).type === 'fill/color'
        ? ev.color(fill, 'fill/color/value', t)
        : { r: 1, g: 1, b: 1, a: 1 };
    const stroked = ev.raw<boolean>(id, 'stroke/enabled') && ev.num(id, 'stroke/width', t) > 0;
    const shadowed = ev.raw<boolean>(id, 'dropShadow/enabled');
    const dx = ev.num(id, 'dropShadow/offset/x', t);
    const dy = ev.num(id, 'dropShadow/offset/y', t);
    const style = {
      ...styleOf(ev, id, t, wrap),
      fill: rgba(color),
      ...(stroked
        ? {
            stroke: {
              width: ev.num(id, 'stroke/width', t) * 2,
              ...rgba(ev.color(id, 'stroke/color', t)),
              join: 'round' as const,
            },
          }
        : {}),
      ...(shadowed
        ? {
            dropShadow: {
              ...rgba(ev.color(id, 'dropShadow/color', t)),
              distance: Math.hypot(dx, dy),
              angle: Math.atan2(dy, dx),
              blur: ev.num(id, 'dropShadow/blurRadius/x', t),
            },
          }
        : {}),
      padding: Math.ceil(
        sizeOfText(ev, id, t) * 0.3 +
          (shadowed ? ev.num(id, 'dropShadow/blurRadius/x', t) + Math.hypot(dx, dy) : 0),
      ),
    };
    const resolution = Math.min(4, Math.max(0.5, 2 ** (Math.ceil(Math.log2(Math.max(0.01, zoom)) * 2) / 2)));
    const measured = ev.measureText(ev.state, id, t, wrap);
    const align = ev.raw<string>(id, 'text/horizontalAlignment');
    const vertical = ev.raw<string>(id, 'text/verticalAlignment');
    const beside = (ink: number): number => {
      const free = width - Math.max(ink, 0);
      return align === 'Center' ? free / 2 : align === 'Right' ? free : 0;
    };
    const under = (height - measured.height) * (vertical === 'Center' ? 0.5 : vertical === 'Bottom' ? 1 : 0);
    // On a path the letters stand where the path is, whatever box the text has.
    const size = sizeOfText(ev, id, t);
    const offset = road ? ev.num(id, 'text/pathOffset', t) * road.length : 0;
    let base = 0;
    const track: Track | null = road
      ? (x, y, ink) => {
          const from =
            align === 'Center' ? (road.length - ink) / 2 : align === 'Right' ? road.length - ink : 0;
          const p = road.at(from + offset + x);
          const up = y - base;
          return { x: p.x - Math.sin(p.angle) * up, y: p.y + Math.cos(p.angle) * up, turn: p.angle };
        }
      : null;
    if (track) {
      base =
        measured.height /
          Math.max(1, Math.round(measured.height / (ev.num(id, 'text/lineHeight', t) * size))) /
          2 +
        size * 0.34;
    }
    if (rich) {
      if (this.text) {
        this.content.removeChild(this.text);
        this.text.destroy();
        this.text = null;
      }
      this.drawRich(
        source,
        style,
        wrap,
        resolution,
        lit,
        color,
        motion,
        beside,
        under,
        t,
        size,
        zoom,
        track,
        stroked ? ev.num(id, 'stroke/width', t) : 0,
      );
    } else {
      if (this.rich) {
        this.content.removeChild(this.rich.box);
        this.rich.box.destroy({ children: true });
        this.rich = null;
        delete this.keys.rich;
      }
      if (!this.text) {
        this.text = new Text({ text: '', style });
        delete this.keys.text;
      }
      const key = JSON.stringify([shown, style, resolution]) + fontEpoch;
      if (this.changed('text', key)) {
        this.text.text = shown;
        this.text.style = style;
        this.text.resolution = resolution;
      }
      this.text.position.set(beside(this.text.width), under);
    }
    if ((motion.letters.length || track) && !rich && this.text) {
      this.drawLetters(
        shown,
        style,
        resolution,
        motion.letters,
        track ? 0 : this.text.x,
        track ? 0 : this.text.y,
        size,
        zoom,
        track,
        measured.width,
        color,
        stroked ? ev.num(id, 'stroke/width', t) : 0,
      );
    } else if (this.letters) {
      this.content.removeChild(this.letters);
      this.letters.destroy({ children: true });
      this.letters = null;
      delete this.keys.letters;
    }
    // Background plate.
    const plate = ev.raw<boolean>(id, 'backgroundColor/enabled');
    this.fit(this.fills, plate ? 1 : 0);
    if (plate) {
      const p = (k: string): number => ev.num(id, `backgroundColor/${k}`, t);
      const c = ev.color(id, 'backgroundColor/color', t);
      const box = [
        -p('paddingLeft'),
        -p('paddingTop'),
        width + p('paddingLeft') + p('paddingRight'),
        height + p('paddingTop') + p('paddingBottom'),
        p('cornerRadius'),
      ] as const;
      if (this.changed('fill', JSON.stringify([box, c]))) {
        this.fills[0]!.clear()
          .roundRect(box[0], box[1], box[2], box[3], Math.min(box[4], box[2] / 2, box[3] / 2))
          .fill(rgba(c));
      }
    } else {
      delete this.keys.fill;
    }
    const bend = ev.raw<string>(id, 'text/warpStyle');
    if (bend !== 'None') {
      this.bent ??= new Bent();
      this.bent.set(
        {
          style: bend,
          bend: ev.num(id, 'text/warpBend', t),
          across: ev.num(id, 'text/warpHorizontalDistortion', t),
          along: ev.num(id, 'text/warpVerticalDistortion', t),
        },
        Math.max(1, width),
        Math.max(1, height),
        Math.ceil(size * 0.6 + style.padding),
        resolution,
      );
    } else if (this.bent) {
      this.bent.destroy();
      this.bent = null;
    }
    this.stack();
  }

  private inkOfText(ev: Evaluator, id: Id, t: number): Color {
    const f = ev.block(id).fill;
    return f !== null && ev.block(f).type === 'fill/color'
      ? ev.color(f, 'fill/color/value', t)
      : { r: 1, g: 1, b: 1, a: 1 };
  }

  private sweep: Graphics | null = null;
  private drawWipe(motion: Motion, width: number, height: number, type: string, ink: Color | null): void {
    if (motion.swipe) {
      // A block grows over the text from one side, then leaves by the other and the text stays.
      const { p, edge, color } = motion.swipe;
      const a = Math.min(1, p * 2);
      const b = Math.max(0, p * 2 - 1);
      const part = (x: number, y: number): [number, number, number, number] =>
        edge === 'Right'
          ? [x * width, 0, (y - x) * width, height]
          : edge === 'Left'
            ? [(1 - y) * width, 0, (y - x) * width, height]
            : edge === 'Down'
              ? [0, x * height, width, (y - x) * height]
              : [0, (1 - y) * height, width, (y - x) * height];
      if (!this.sweep) {
        this.sweep = new Graphics();
        this.root.addChild(this.sweep);
      }
      this.sweep.clear();
      if (b < 1) {
        this.sweep.rect(...part(b, a)).fill(rgba(color ?? ink ?? { r: 1, g: 1, b: 1, a: 1 }));
      }
      if (!this.wipe) {
        this.wipe = new Graphics();
        this.root.addChild(this.wipe);
        this.content.mask = this.wipe;
      }
      this.wipe
        .clear()
        .rect(...part(0, b))
        .fill(0xffffff);
      return;
    }
    if (this.sweep) {
      this.sweep.destroy();
      this.sweep = null;
    }
    if (motion.reveal >= 1) {
      if (this.wipe) {
        this.content.mask = null;
        this.wipe.destroy();
        this.wipe = null;
      }
      return;
    }
    if (!this.wipe) {
      this.wipe = new Graphics();
      this.root.addChild(this.wipe);
      this.content.mask = this.wipe;
    }
    const pad = type === 'text' ? height : 0;
    const p = motion.reveal;
    const w = width + pad * 2;
    const h = height + pad * 2;
    const g = this.wipe.clear();
    if (motion.edge === 'Right') {
      g.rect(-pad, -pad, w * p, h);
    } else if (motion.edge === 'Left') {
      g.rect(-pad + w * (1 - p), -pad, w * p, h);
    } else if (motion.edge === 'Down') {
      g.rect(-pad, -pad, w, h * p);
    } else {
      g.rect(-pad, -pad + h * (1 - p), w, h * p);
    }
    g.fill(0xffffff);
  }

  private clip(on: boolean, width: number, height: number, loose = false): void {
    if (!on) {
      if (this.frameMask) {
        if (this.content.mask === this.frameMask) {
          this.content.mask = null;
        }
        this.frameMask.destroy();
        this.frameMask = null;
      }
      return;
    }
    if (!this.frameMask) {
      this.frameMask = new Graphics();
      this.root.addChild(this.frameMask);
      this.content.mask = this.frameMask;
    }
    const pad = loose ? height * 0.08 : 0;
    if (this.changed('clip', `${width}x${height}${loose}`)) {
      this.frameMask
        .clear()
        .rect(-pad, -pad, width + pad * 2, height + pad * 2)
        .fill(0xffffff);
    }
  }

  /** Text as separate letters, each moved on its own. */
  private drawLetters(
    shown: string,
    style: TextStyleOptions,
    resolution: number,
    letters: Letters[],
    left: number,
    top: number,
    size: number,
    zoom: number,
    track: Track | null,
    ink: number,
    fill: Ink,
    edge: number,
  ): void {
    this.letters ??= new Container();
    const box = this.letters;
    if (this.changed('letters', JSON.stringify([shown, style, resolution]) + fontEpoch)) {
      for (const c of box.removeChildren()) {
        c.destroy();
      }
      const { wordWrap: _, wordWrapWidth: __, letterSpacing = 0, ...plain } = style;
      for (const g of layoutLetters(shown, style)) {
        const t = new Text({ text: g.text, style: plain, resolution }) as Letter;
        t.pivot.set(g.width / 2, g.height / 2);
        t.home = { ...g, cx: g.x + g.width / 2, cy: g.y + g.height / 2 };
        t.dress = '';
        box.addChild(t);
      }
      void letterSpacing;
    }
    box.position.set(left, top);
    const all = box.children as Letter[];
    const room = spaced(all, letters, size);
    for (const [i, t] of all.entries()) {
      this.settle(t, letters, size, zoom, 1, 1, track, ink, room?.[i] ?? 0);
      this.dress(t, letters, fill, edge, style.stroke as object | undefined);
    }
  }

  /** Put a letter or a piece of text where the animation has it now. */
  private settle(
    t: Letter,
    letters: Letters[],
    size: number,
    zoom: number,
    grow = 1,
    seen = 1,
    track: Track | null = null,
    ink = 0,
    room = 0,
  ): void {
    const h = t.home;
    let lean = 0;
    let x = h.cx + room;
    let y = h.cy;
    let scale = 1;
    let tall = 1;
    let turn = 0;
    let alpha = 1;
    let blur = 0;
    for (const l of letters) {
      const i = l.unit === 'Character' ? h.index : l.unit === 'Word' ? h.word : h.line;
      const n = l.unit === 'Character' ? h.count : l.unit === 'Word' ? h.words : h.lines;
      const k = l.amount(i, n, h.word);
      // Words and lines turn and grow around their own middle.
      const mx = l.unit === 'Character' ? h.cx : l.unit === 'Word' ? h.wordX : h.lineX;
      const s = 1 + (l.scale - 1) * k;
      const v = l.scaleY === undefined ? s : 1 + (l.scaleY - 1) * k;
      const far = l.absolute ? 1 : size;
      const a = l.rotation * k;
      const dx = (x - mx) * s;
      const dy = (y - h.cy) * v;
      x = mx + dx * Math.cos(a) - dy * Math.sin(a) + l.x * far * k + (h.cx - h.lineX) * l.spread * k;
      y = h.cy + dx * Math.sin(a) + dy * Math.cos(a) + l.y * far * k;
      scale *= s;
      tall *= v;
      turn += a;
      alpha *= Math.min(1, Math.max(0, 1 + (l.opacity - 1) * k));
      blur += Math.max(0, l.blur * k) * (l.absolute ? 1 : size * 0.3);
      lean += (l.skew ?? 0) * k;
    }
    // A spoken word grows around its own middle.
    x = h.wordX + (x - h.wordX) * grow;
    scale *= grow;
    tall *= grow;
    alpha *= seen;
    if (track) {
      const p = track(x, y, ink);
      x = p.x;
      y = p.y;
      turn += p.turn;
    }
    t.position.set(x, y);
    t.scale.set(scale, tall);
    t.skew.set(0, 0);
    t.rotation = turn;
    if (lean) {
      t.skew.x = -lean;
    }
    t.alpha = alpha;
    const radius = blur * zoom;
    if (radius > 0.3 && alpha > 0) {
      t.soft ??= new BlurFilter({ quality: 3 });
      t.soft.strength = radius;
      if (t.filters !== undefined && (t.filters as readonly Filter[])[0] !== t.soft) {
        t.filters = [t.soft];
      }
    } else if ((t.filters as readonly Filter[] | undefined)?.length) {
      t.filters = [];
    }
  }

  /** Colors and outlines that a range of letters has of its own. */
  private dress(t: Letter, letters: Letters[], fill: Ink, edge: number, stroke?: object): boolean {
    let color = fill;
    let line: { color: Ink; width: number } | null = null;
    let on = false;
    const h = t.home;
    const mix = (a: Ink, b: Ink, k: number): Ink => ({
      r: a.r + (b.r - a.r) * k,
      g: a.g + (b.g - a.g) * k,
      b: a.b + (b.b - a.b) * k,
      a: a.a + (b.a - a.a) * k,
    });
    for (const l of letters) {
      if (!l.color && !l.stroke) {
        continue;
      }
      const i = l.unit === 'Character' ? h.index : l.unit === 'Word' ? h.word : h.line;
      const n = l.unit === 'Character' ? h.count : l.unit === 'Word' ? h.words : h.lines;
      const k = Math.round(Math.min(1, Math.max(0, l.amount(i, n, h.word))) * 16) / 16;
      if (!k) {
        continue;
      }
      on = true;
      if (l.color) {
        color = mix(color, l.color, k);
      }
      if (l.stroke) {
        line = { color: l.stroke.color, width: edge + (l.stroke.width - edge) * k };
      }
    }
    const key = on ? JSON.stringify([color, line]) : '';
    if (key === t.dress) {
      return on;
    }
    t.dress = key;
    t.style.fill = rgba(color);
    t.style.stroke = (
      line
        ? { width: line.width * 2, ...rgba(line.color), join: 'round' }
        : (stroke ?? { width: 0, color: 0 })
    ) as never;
    return on;
  }

  /** Text in pieces: styles of their own, lists, lines under it, and words that light up as they are spoken. */
  private drawRich(
    source: RichSource,
    style: TextStyleOptions,
    wrap: number | null,
    resolution: number,
    lit: Highlight | null,
    fill: { r: number; g: number; b: number; a: number },
    motion: Motion,
    beside: (ink: number) => number,
    under: number,
    t: number,
    size: number,
    zoom: number,
    track: Track | null,
    edge: number,
  ): void {
    const split = motion.letters.length > 0 || !!track || (motion.text < 1 && !motion.words);
    if (!this.rich) {
      const box = new Container();
      const back = new Graphics();
      const front = new Graphics();
      const words = new Container();
      box.addChild(back, words, front);
      this.rich = {
        box,
        back,
        front,
        words,
        layout: { pieces: [], width: 0, height: 0, rows: 0, broken: false },
      };
      delete this.keys.rich;
    }
    const r = this.rich;
    if (this.changed('rich', JSON.stringify([source, style, wrap, resolution, split]) + fontEpoch)) {
      for (const c of r.words.removeChildren()) {
        c.destroy();
      }
      r.layout = layoutRich(source, style, wrap, split);
      for (const p of r.layout.pieces) {
        if (!p.text.trim()) {
          continue;
        }
        const c = new Text({ text: p.text, style: { ...p.style }, resolution }) as Written;
        c.pivot.set(p.width / 2, p.height / 2);
        c.home = { ...p, cx: p.x + p.width / 2, cy: p.y + p.height / 2 };
        c.piece = p;
        c.fill = '';
        c.dress = '';
        r.words.addChild(c);
      }
    }
    r.box.position.set(track ? 0 : beside(r.layout.width), track ? 0 : under);
    r.back.clear();
    r.front.clear();
    const state = (p: Piece): 'past' | 'now' | 'next' =>
      lit && p.at >= 0 ? spoken(lit.timings, p.at, p.to, t) : 'past';
    const colorOf = (p: Piece): { r: number; g: number; b: number; a: number } => {
      const s = state(p);
      const on = lit && p.at >= 0 && (s === 'now' || (s === 'past' && lit.mode === 'Spoken'));
      return on ? lit.color : (p.span.color ?? fill);
    };
    const typed = (p: Piece): boolean =>
      motion.text >= 1 ||
      (motion.words
        ? p.word < Math.floor(motion.text * p.words)
        : p.index < Math.floor(motion.text * p.count));
    const boxes = new Set<number>();
    const room = spaced(r.words.children as Letter[], motion.letters, size);
    let place = -1;
    for (const c of r.words.children as Written[]) {
      place++;
      const p = c.piece;
      const color = colorOf(p);
      const key = JSON.stringify(color);
      const s = state(p);
      const seen = (lit?.mode === 'Reveal' && s === 'next') || !typed(p) ? 0 : 1;
      if (c.fill !== key) {
        c.fill = key;
        c.style.fill = rgba(color);
      }
      this.settle(
        c,
        motion.letters,
        size,
        zoom,
        lit && lit.scale !== 1 && p.at >= 0 ? 1 + (lit.scale - 1) * lift(lit.timings, p.at, p.to, t) : 1,
        seen,
        track,
        r.layout.width,
        room?.[place] ?? 0,
      );
      if (motion.letters.some((l) => l.color || l.stroke)) {
        if (this.dress(c, motion.letters, color, edge, style.stroke as object | undefined)) {
          c.fill = '';
        }
      }
      if (lit?.box && !track && s === 'now' && p.at >= 0 && seen && !boxes.has(p.word)) {
        boxes.add(p.word);
        const b = lit.box;
        r.back
          .roundRect(
            p.box.x - b.padX,
            p.box.y - b.padY,
            p.box.width + b.padX * 2,
            p.box.height + b.padY * 2,
            Math.min(b.radius, (p.box.height + b.padY * 2) / 2),
          )
          .fill(rgba(b.color));
      }
    }
    for (const p of r.layout.pieces) {
      if (track || p.at < 0 || !typed(p) || (lit?.mode === 'Reveal' && state(p) === 'next')) {
        continue;
      }
      const line = (on: boolean | undefined, y: number): void => {
        if (on) {
          r.front
            .rect(p.x, p.baseline + y * p.size - p.size * 0.035, p.width, p.size * 0.07)
            .fill(rgba(colorOf(p)));
        }
      };
      const has = (k: 'underline' | 'strikethrough' | 'overline'): boolean => p.span[k] ?? source.lines[k];
      line(has('underline'), 0.13);
      line(has('strikethrough'), -0.27);
      line(has('overline'), -0.86);
    }
    r.front.alpha = motion.letters.length ? Math.min(1, ...r.words.children.map((c) => c.alpha)) : 1;
  }

  private fit(list: Graphics[], count: number): void {
    while (list.length > count) {
      list.pop()!.destroy();
    }
    while (list.length < count) {
      list.push(new Graphics());
    }
  }

  private stack(): void {
    const words = this.rich?.box ?? this.letters ?? this.text;
    if (this.bent && words) {
      arrange(this.bent.holder, [words as Graphics]);
    }
    arrange(
      this.content,
      [
        this.shadowHole,
        this.shadow,
        ...this.fills,
        this.media?.sprite,
        this.media?.mask,
        this.bent && words ? this.bent.mesh : words,
        ...this.strokes,
      ].filter((c): c is Graphics => !!c),
    );
  }

  /** `undefined` clears the matte, `null` means its source is not on screen. */
  setMatte(source: Container | null | undefined, mode: string): void {
    const inverse = mode.endsWith('Inverted');
    const channel = mode.startsWith('Luma') ? 'red' : 'alpha';
    if (
      this.matte &&
      (this.matte.mask !== source || this.matte.inverse !== inverse || this.matte.channel !== channel)
    ) {
      this.outer.removeEffect(this.matte);
      this.matte.reset();
      this.matte = null;
    }
    if (!source || this.matte) {
      return;
    }
    if (channel === 'red') {
      this.luma ??= new ColorMatrixFilter();
      this.luma.desaturate();
      source.filters = [this.luma];
    }
    this.matte = new AlphaMask({ mask: source });
    this.matte.inverse = inverse;
    this.matte.channel = channel;
    this.outer.addEffect(this.matte);
  }

  destroy(): void {
    if (this.matte) {
      this.outer.removeEffect(this.matte);
      this.matte = null;
    }
    if (this.wipe || this.frameMask) {
      this.content.mask = null;
    }
    if (this.media?.sprite.mask) {
      this.media.sprite.mask = null;
    }
    this.media?.view?.destroy(false);
    this.root.filters = [];
    this.effects.destroy();
    this.blur?.destroy();
    this.soft?.destroy();
    this.alphaFilter?.destroy();
    this.shadowBlur?.destroy();
    this.luma?.destroy();
    this.smear?.destroy();
    this.warp?.destroy();
    this.mixer?.filter?.destroy();
    this.below?.destroy();
    this.sheet?.destroy();
    this.bent?.destroy();
    if (this.letters) {
      this.text?.destroy();
    }
    if (this.rich) {
      this.content.removeChild(this.rich.box);
      this.rich.box.destroy({ children: true });
      this.rich = null;
    }
    this.content.removeChildren().forEach((c) => {
      if (!(c instanceof Container && c.children.length)) {
        c.destroy();
      }
    });
    this.outer.parent?.removeChild(this.outer);
    this.outer.destroy({ children: true });
  }
}
/** Two clips and the shader that turns one into the other. */
class CutNode extends BlockNode {
  readonly sides = { out: new Container(), in: new Container() };
  private roots = { out: new Container(), in: new Container() };
  private frames: { out: RenderTexture; in: RenderTexture } | null = null;
  private sprite = new Sprite(Texture.EMPTY);
  private filter: Filter | null = null;
  private type = '';
  private rate = 30;
  private pictures: (uri: string) => Texture | null = () => null;
  private values: { progress: number; time: number; props: Record<string, unknown> } = {
    progress: 0,
    time: 0,
    props: {},
  };

  constructor() {
    super();
    this.root.addChild(this.sprite);
    for (const k of ['out', 'in'] as const) {
      this.roots[k].addChild(this.sides[k]);
    }
  }

  place(backend: BlockBackend, transition: Id, progress: number, time: number, space: Matrix): void {
    const { ev } = backend;
    const { type } = ev.block(transition);
    this.values = {
      progress: ease(ev.raw<string>(transition, 'transition/easing') ?? 'Linear', progress),
      time,
      props: valuesOf(type, (k) => ev.raw(transition, k)),
    };
    this.pictures = backend.picture;
    this.rate = ev.state.scene === null ? 30 : ev.raw<number>(ev.state.scene, 'scene/frameRate');
    if (type !== this.type) {
      this.filter?.destroy();
      this.filter = null;
      this.type = type;
    }
    this.root.setFromMatrix(matrix.set(...space));
    this.backendFrame = backend.frame();
  }

  prepare(renderer: Renderer, size: { width: number; height: number }): void {
    if (this.frames && (this.frames.in.width !== size.width || this.frames.in.height !== size.height)) {
      this.frames.in.destroy(true);
      this.frames.out.destroy(true);
      this.frames = null;
      this.filter?.destroy();
      this.filter = null;
    }
    const make = (): RenderTexture =>
      RenderTexture.create({ width: size.width, height: size.height, antialias: true });
    this.frames ??= { in: make(), out: make() };
    const frame = this.backendFrame;
    for (const k of ['out', 'in'] as const) {
      this.sides[k].scale.set(size.width / frame.width, size.height / frame.height);
      renderer.render({
        container: this.roots[k],
        target: this.frames[k],
        clear: true,
        clearColor: [0, 0, 0, 0],
      });
    }
    this.sprite.texture = this.frames.in;
    this.sprite.setSize(frame.width, frame.height);
    const { progress, time, props } = this.values;
    if (!this.filter && shaderPrograms.has(this.type)) {
      this.filter = shaderFilter(this.type, 'transition', this.pictures, {
        before: this.frames.out,
        after: this.frames.in,
      });
      if (this.filter) {
        this.root.filters = [this.filter];
      } else {
        this.type = 'transition/custom-shader';
      }
    }
    if (this.filter instanceof ShaderFilter) {
      this.filter.set({
        values: props,
        time,
        rate: this.rate,
        progress,
        width: size.width,
        height: size.height,
      });
      return;
    }
    if (!this.filter) {
      this.filter = cutFilter(this.type, props, this.frames.out, size);
      this.root.filters = [this.filter];
    }
    setUniforms(this.filter, { ...uniformsFor(this.type, props), progress, time }, size);
  }

  backendFrame = { width: 1, height: 1 };
  override destroy(): void {
    this.root.filters = [];
    this.filter?.destroy();
    this.frames?.in.destroy(true);
    this.frames?.out.destroy(true);
    for (const k of ['out', 'in'] as const) {
      this.sides[k].removeChildren();
      this.roots[k].destroy({ children: true });
    }
    super.destroy();
  }
}
class CoverNode extends BlockNode {
  private g = new Graphics();
  constructor() {
    super();
    this.root.addChild(this.g);
  }

  set(frame: { width: number; height: number }, cover: { color: number; alpha: number }): void {
    this.g.clear().rect(0, 0, frame.width, frame.height).fill(cover.color);
    this.g.alpha = cover.alpha;
  }
}
interface Written extends Letter {
  piece: Piece;
  fill: string;
}
type Ink = { r: number; g: number; b: number; a: number };
/** Puts a place in straight text where a path has it. `ink` is the width of the text. */
type Track = (x: number, y: number, ink: number) => { x: number; y: number; turn: number };
/** How far each letter moves aside to make room between letters, kept in the middle of its line. Null when nothing does. */
function spaced(all: readonly Letter[], letters: readonly Letters[], size: number): number[] | null {
  if (!letters.some((l) => l.tracking)) {
    return null;
  }
  const out = all.map(() => 0);
  const lines = new Map<number, number[]>();
  all.forEach((t, i) => lines.set(t.home.line, [...(lines.get(t.home.line) ?? []), i]));
  const wide = (t: Letter): number => {
    const h = t.home;
    return letters.reduce(
      (s, l) =>
        s +
        (l.tracking
          ? l.tracking *
            (l.absolute ? 1 : size) *
            l.amount(
              l.unit === 'Character' ? h.index : l.unit === 'Word' ? h.word : h.line,
              l.unit === 'Character' ? h.count : l.unit === 'Word' ? h.words : h.lines,
              h.word,
            )
          : 0),
      0,
    );
  };
  for (const l of lines.values()) {
    let at = 0;
    const w = l.map((i) => wide(all[i]!));
    l.forEach((i, k) => {
      out[i] = at;
      at += w[k]!;
    });
    const back = (at - (w[w.length - 1] ?? 0)) / 2;
    for (const i of l) {
      out[i]! -= back;
    }
  }
  return out;
}
interface Letter extends Text {
  dress?: string;
  home: LetterPlace & { cx: number; cy: number };
  soft?: BlurFilter;
}
interface Copy {
  ax?: number;
  ay?: number;
  x: number;
  y: number;
  rotation: number;
  sx: number;
  sy: number;
  alpha: number;
}
function place(g: Graphics, c: Copy, width: number, height: number): void {
  const px = width / 2 + (c.ax ?? 0);
  const py = height / 2 + (c.ay ?? 0);
  g.pivot.set(px, py);
  g.position.set(px + c.x, py + c.y);
  g.rotation = c.rotation;
  g.scale.set(c.sx, c.sy);
  g.alpha = c.alpha;
}
/** A picture only the browser itself can read, such as SVG. Drawn large, so it stays sharp when scaled up. */
async function drawing(src: string): Promise<Texture> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  await image.decode();
  const w = image.naturalWidth || 300;
  const h = image.naturalHeight || 150;
  const k = Math.max(1, Math.min(4096 / Math.max(w, h), 2560 / Math.max(w, h)));
  const canvas = new OffscreenCanvas(Math.round(w * k), Math.round(h * k));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Texture({
    source: new ImageSource({ resource: canvas, resolution: k, autoGenerateMipmaps: true }),
  });
}
let fontEpoch = 0;
/** Text drawn with a fallback font redraws once the real one has loaded. */
export const fontsChanged = (): void => {
  fontEpoch++;
};
export { still, GraphicsPath };
