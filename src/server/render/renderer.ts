/** Exports on a server, with the same engine as the editor. */
import { randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWatermark, type Watermark, type WatermarkOptions } from '../../scene/watermark';
import { createChromeEngine } from './chrome-engine';
import { typeOfFile } from './file-types';
import { createNodeEngine, nodeEngineInstalled } from './node-engine';

export interface RendererOptions {
  /** Exports at the same time. Each needs roughly one or two processor cores and 2 GB. Default 1. */
  concurrency?: number;
  /**
   * What draws: `node` needs no browser, `chrome` a headless Chrome and `playwright-core`.
   * Default: `node` when its packages are installed, otherwise `chrome`.
   */
  engine?: 'node' | 'chrome';
  /** For `chrome`: where it is. Default: `CHROME_PATH`, or the installed one. */
  executablePath?: string;
  /** For `chrome`: use the machine's graphics card instead of drawing in software. */
  gpu?: boolean;
  /** Relative media addresses in a scene are read from this folder. */
  media?: string;
  /** Private addresses are refused, so a scene can't reach into your network. Name the hosts that may be reached anyway. */
  allowHosts?: readonly string[];
  /** Give up after this many seconds. Default 3600. */
  timeout?: number;
  /** For `chrome`: the editor's standalone file. Found by itself when installed from npm. */
  bundle?: string;
  /** For `chrome`: more arguments to start it with. */
  args?: readonly string[];
  /** Words or a picture over everything rendered here, whatever the request says. A picture is an address or a file. Default: `NLE_WATERMARK`. */
  watermark?: Watermark | null;
}
export interface RenderOptions {
  mimeType?:
    | 'video/mp4'
    | 'video/webm'
    | 'image/gif'
    | 'image/png'
    | 'image/jpeg'
    | 'audio/wav'
    | 'audio/mpeg'
    | 'audio/mp4';
  targetWidth?: number;
  targetHeight?: number;
  framerate?: number;
  videoBitrate?: number;
  timeOffset?: number;
  duration?: number;
  time?: number;
}
export interface RenderInput {
  /** The saved project. */
  scene: string;
  options?: RenderOptions;
  /** Values for a template, by field name. */
  values?: Record<string, unknown>;
  /** Instead of the renderer's own; null for none. Requests from a page can't set this. */
  watermark?: Watermark | null;
}
export interface RenderContext {
  signal?: AbortSignal;
  progress?: (value: number) => void;
}
export interface RenderedFile {
  path: string;
  mimeType: string;
  size: number;
  /** Deletes the file. */
  remove(): Promise<void>;
}
export interface Renderer {
  /** Render to a temporary file. Call `remove` when it has been used. */
  render(input: RenderInput, context?: RenderContext): Promise<RenderedFile>;
  /** For `createHandler({ render })`: what the editor's Export button calls. */
  run(
    input: Record<string, unknown>,
    context: { signal: AbortSignal; progress(value: number): void },
  ): Promise<{ outputs: [{ blob: Blob; mimeType: string }] }>;
  close(): Promise<void>;
}
/** One export, for an engine to carry out. */
export interface RenderJob {
  scene: string;
  options: RenderOptions;
  values: Record<string, unknown> | null;
  watermark: WatermarkOptions | null;
  /** Where the finished file goes. */
  output: string;
  signal: AbortSignal;
  progress(value: number): void;
}
export interface RenderEngine {
  /** Resolves with the type of the finished file. */
  render(job: RenderJob): Promise<string>;
  close(): Promise<void>;
}

/** A picture on this computer goes along inside the request; whatever draws can't read files. */
async function localMark(w: Watermark | null): Promise<WatermarkOptions | null> {
  const o = readWatermark(w);
  if (!o?.image || /^(https?|data):/i.test(o.image)) {
    return o;
  }
  const type = typeOfFile(o.image);
  if (!type?.startsWith('image/')) {
    throw new Error('A watermark is a PNG, JPEG, WebP, GIF or SVG file');
  }
  const file = await readFile(o.image).catch(() => {
    throw new Error(`There is no watermark picture at ${o.image}`);
  });
  return { ...o, image: `data:${type};base64,${file.toString('base64')}` };
}

/** Lets so many through at a time; the others wait in line. */
function queue(places: number): (signal: AbortSignal) => Promise<() => void> {
  let free = places;
  const line: (() => void)[] = [];
  return async (signal) => {
    if (free > 0) {
      free--;
    } else {
      await new Promise<void>((resolve, reject) => {
        const go = (): void => {
          signal.removeEventListener('abort', leave);
          resolve();
        };
        const leave = (): void => {
          line.splice(line.indexOf(go), 1);
          reject(signal.reason);
        };
        line.push(go);
        signal.addEventListener('abort', leave, { once: true });
      });
    }
    return () => {
      const next = line.shift();
      if (next) {
        next();
      } else {
        free++;
      }
    };
  };
}

export async function createRenderer(o: RendererOptions = {}): Promise<Renderer> {
  const kind = o.engine ?? (nodeEngineInstalled() ? 'node' : 'chrome');
  const engine = await (kind === 'node' ? createNodeEngine(o) : createChromeEngine(o));
  const folder = await mkdtemp(join(tmpdir(), 'mixframe-render-'));
  const usual = o.watermark === undefined ? (process.env.NLE_WATERMARK ?? null) : o.watermark;
  const turn = queue(Math.max(1, o.concurrency ?? 1));
  let closed = false;

  const render: Renderer['render'] = async (
    { scene, options = {}, values, watermark = usual },
    { signal = new AbortController().signal, progress = () => {} } = {},
  ) => {
    if (closed) {
      throw new Error('This renderer is closed');
    }
    signal.throwIfAborted();
    const mark = await localMark(watermark);
    const release = await turn(signal);
    const output = join(folder, randomUUID());
    const limit = AbortSignal.timeout((o.timeout ?? 3600) * 1000);
    try {
      const mimeType = await engine.render({
        scene,
        options,
        values: values ?? null,
        watermark: mark,
        output,
        signal: AbortSignal.any([signal, limit]),
        progress,
      });
      return {
        path: output,
        size: (await stat(output)).size,
        mimeType: mimeType.split(';')[0]!,
        remove: () => rm(output, { force: true }),
      };
    } catch (error) {
      await rm(output, { force: true });
      throw limit.aborted ? new Error('The export took too long', { cause: error }) : error;
    } finally {
      release();
    }
  };

  return {
    render,
    async run(input, context) {
      const { scene, options, values } = input as unknown as RenderInput;
      if (typeof scene !== 'string') {
        throw new TypeError('Send the scene as text');
      }
      const file = await render({ scene, options, values }, context);
      // The file goes once its bytes have been passed on.
      const bytes = await (await openAsBlob(file.path)).arrayBuffer();
      await file.remove();
      const blob = new Blob([bytes], { type: file.mimeType });
      return { outputs: [{ blob, mimeType: file.mimeType }] };
    },
    async close() {
      closed = true;
      await engine.close();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
