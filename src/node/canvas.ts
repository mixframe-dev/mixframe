/** Canvas, pictures and their pixels for Node, under the names that browsers use. Skia draws in 2D, ANGLE in WebGL. */
import * as skia from '@napi-rs/canvas';
import * as headlessGL from 'gl';

type SkiaCanvas = skia.Canvas;
/** Pixels as red, green, blue and alpha, from the top left, with colors that aren't multiplied by alpha. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
/** Everything that can be drawn, whatever it is made of. */
export interface Drawable {
  /** Something Skia can draw. */
  [PICTURE](): SkiaCanvas | skia.Image;
  [PIXELS](): Pixels;
}
export const PICTURE = Symbol('picture');
export const PIXELS = Symbol('pixels');
const isDrawable = (v: unknown): v is Drawable => typeof v === 'object' && v !== null && PICTURE in v;

export function canvasFrom({ data, width, height }: Pixels): SkiaCanvas {
  const canvas = skia.createCanvas(width, height);
  canvas.getContext('2d').putImageData(new skia.ImageData(data, width, height), 0, 0);
  return canvas;
}
const pixelsOf = (picture: SkiaCanvas | skia.Image, width: number, height: number): Pixels => {
  let canvas = picture as SkiaCanvas;
  if (!('getContext' in picture)) {
    canvas = skia.createCanvas(width, height);
    canvas.getContext('2d').drawImage(picture, 0, 0, width, height);
  }
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  return { data: data as Uint8ClampedArray, width, height };
};

/** WebGL gives rows from the bottom up, with colors multiplied by alpha. */
function readWebGL(gl: WebGL2RenderingContext, width: number, height: number): Pixels {
  const raw = new Uint8Array(width * height * 4);
  const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound);
  const data = new Uint8ClampedArray(raw.length);
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    data.set(raw.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  }
  for (let i = 3; i < data.length; i += 4) {
    const alpha = data[i]!;
    if (alpha > 0 && alpha < 255) {
      const k = 255 / alpha;
      data[i - 3] = data[i - 3]! * k;
      data[i - 2] = data[i - 2]! * k;
      data[i - 1] = data[i - 1]! * k;
    }
  }
  return { data, width, height };
}

/** Lets textures be filled from canvases, pictures and video frames, which the native binding can't read. */
function acceptDrawables(gl: WebGL2RenderingContext): WebGL2RenderingContext {
  const image = gl.texImage2D.bind(gl) as (...args: unknown[]) => void;
  const part = gl.texSubImage2D.bind(gl) as (...args: unknown[]) => void;
  const bytes = (p: Pixels): Uint8Array =>
    new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.byteLength);
  gl.texImage2D = (...args: unknown[]) => {
    const source = args.at(-1);
    if (!isDrawable(source)) {
      image(...args);
      return;
    }
    const p = source[PIXELS]();
    const [target, level, internalFormat] = args;
    image(target, level, internalFormat, p.width, p.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes(p));
  };
  gl.texSubImage2D = (...args: unknown[]) => {
    const source = args.at(-1);
    if (!isDrawable(source)) {
      part(...args);
      return;
    }
    const p = source[PIXELS]();
    const [target, level, x, y] = args;
    part(target, level, x, y, p.width, p.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes(p));
  };
  return gl;
}

const FORMATS: Record<string, 'png' | 'jpeg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
};

export class NodeCanvas extends EventTarget implements Drawable {
  readonly style: Record<string, string> = {};
  private flat: SkiaCanvas | null = null;
  private deep: { canvas: { width: number; height: number }; gl: WebGL2RenderingContext } | null = null;

  constructor(
    private w = 300,
    private h = 150,
  ) {
    super();
  }

  get width(): number {
    return this.w;
  }

  set width(value: number) {
    this.w = Math.trunc(value) || 0;
    this.resize();
  }

  get height(): number {
    return this.h;
  }

  set height(value: number) {
    this.h = Math.trunc(value) || 0;
    this.resize();
  }

  private resize(): void {
    const surface = this.flat ?? this.deep?.canvas;
    if (surface) {
      surface.width = Math.max(1, this.w);
      surface.height = Math.max(1, this.h);
    }
  }

  getContext(type: string, attributes?: Record<string, unknown>): unknown {
    if (type === '2d') {
      if (this.deep) {
        return null;
      }
      this.flat ??= skia.createCanvas(Math.max(1, this.w), Math.max(1, this.h));
      return this.flat.getContext('2d');
    }
    if (type === 'webgl2' || type === 'webgl') {
      if (this.flat) {
        return null;
      }
      if (!this.deep) {
        const canvas = headlessGL.createCanvas(Math.max(1, this.w), Math.max(1, this.h));
        // Nothing presents a frame here, so what was drawn has to stay until it is read.
        const gl = canvas.getContext(type, { ...attributes, preserveDrawingBuffer: true } as never);
        if (!gl) {
          return null;
        }
        this.deep = { canvas, gl: acceptDrawables(gl as unknown as WebGL2RenderingContext) };
      }
      return this.deep.gl;
    }
    return null;
  }

  [PIXELS](): Pixels {
    return this.deep
      ? readWebGL(this.deep.gl, this.w, this.h)
      : pixelsOf(this[PICTURE]() as SkiaCanvas, this.w, this.h);
  }

  [PICTURE](): SkiaCanvas {
    if (this.deep) {
      return canvasFrom(this[PIXELS]());
    }
    this.getContext('2d');
    return this.flat!;
  }

  async convertToBlob({
    type = 'image/png',
    quality,
  }: { type?: string; quality?: number } = {}): Promise<Blob> {
    const format = FORMATS[type] ?? 'png';
    const picture = this[PICTURE]();
    const bytes =
      format === 'png'
        ? await picture.encode('png')
        : await picture.encode(format, Math.round((quality ?? 0.92) * 100));
    return new Blob([new Uint8Array(bytes)], { type: `image/${format}` });
  }

  transferToImageBitmap(): NodeImageBitmap {
    return new NodeImageBitmap(canvasFrom(this[PIXELS]()));
  }
}

export class NodeImageBitmap implements Drawable {
  readonly width: number;
  readonly height: number;
  constructor(private canvas: SkiaCanvas | null) {
    this.width = canvas!.width;
    this.height = canvas!.height;
  }

  [PICTURE](): SkiaCanvas {
    if (!this.canvas) {
      throw new DOMException('The picture was closed', 'InvalidStateError');
    }
    return this.canvas;
  }

  [PIXELS](): Pixels {
    return pixelsOf(this[PICTURE](), this.width, this.height);
  }

  close(): void {
    this.canvas = null;
  }
}

/** A picture by its address, as `new Image()`. */
export class NodeImage extends EventTarget implements Drawable {
  crossOrigin: string | null = null;
  onload: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;
  private image: skia.Image | null = null;
  private address = '';
  private loading: Promise<void> = Promise.resolve();

  get src(): string {
    return this.address;
  }

  set src(address: string) {
    this.address = address;
    this.loading = this.load(address);
    this.loading.then(
      () => this.onload?.(),
      (error) => this.onerror?.(error),
    );
  }

  private async load(address: string): Promise<void> {
    const response = await fetch(address);
    if (!response.ok) {
      throw new DOMException(`The picture answered ${response.status}`, 'EncodingError');
    }
    this.image = await skia.loadImage(Buffer.from(await response.arrayBuffer()));
  }

  decode(): Promise<void> {
    return this.loading;
  }

  get complete(): boolean {
    return this.image !== null;
  }

  get naturalWidth(): number {
    return this.image?.width ?? 0;
  }

  get naturalHeight(): number {
    return this.image?.height ?? 0;
  }

  get width(): number {
    return this.naturalWidth;
  }

  get height(): number {
    return this.naturalHeight;
  }

  [PICTURE](): skia.Image {
    if (!this.image) {
      throw new DOMException('The picture has not loaded', 'InvalidStateError');
    }
    return this.image;
  }

  [PIXELS](): Pixels {
    return pixelsOf(this[PICTURE](), this.width, this.height);
  }
}

interface BitmapOptions {
  resizeWidth?: number;
  resizeHeight?: number;
}
export async function createImageBitmap(
  source: Blob | Drawable | ImageData,
  ...rest: (number | BitmapOptions | undefined)[]
): Promise<NodeImageBitmap> {
  const options = (typeof rest.at(-1) === 'object' ? rest.pop() : {}) as BitmapOptions;
  let picture: SkiaCanvas | skia.Image;
  if (source instanceof Blob) {
    picture = await skia.loadImage(Buffer.from(await source.arrayBuffer()));
  } else if (isDrawable(source)) {
    picture = source[PICTURE]();
  } else {
    picture = canvasFrom(source as unknown as Pixels);
  }
  const [x, y, w, h] = rest.length >= 4 ? (rest as number[]) : [0, 0, picture.width, picture.height];
  const width = options.resizeWidth ?? Math.abs(w!);
  const height = options.resizeHeight ?? Math.abs(h!);
  const canvas = skia.createCanvas(width, height);
  canvas.getContext('2d').drawImage(picture, x!, y!, w!, h!, 0, 0, width, height);
  return new NodeImageBitmap(canvas);
}

/** The class of 2D contexts. */
export const Context2D = skia.createCanvas(1, 1).getContext('2d').constructor;

/** Skia only draws its own kinds, so ours are unwrapped on the way in. */
export function teachSkia(): void {
  const proto = Context2D.prototype as Record<string, (...args: unknown[]) => unknown>;
  for (const name of ['drawImage', 'createPattern']) {
    const original = proto[name]!;
    proto[name] = function (this: unknown, source: unknown, ...rest: unknown[]) {
      return original.call(this, isDrawable(source) ? source[PICTURE]() : source, ...rest);
    };
  }
}
