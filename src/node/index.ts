/**
 * Runs the editor in Node, without a browser.
 *
 * Everything else in the library is written against web standards. This fills in the ones Node doesn't have, and
 * nothing more: canvas and WebGL, pictures, fonts, video frames, sound graphs and HTML parsing.
 */
import { ImageData, Path2D } from '@napi-rs/canvas';
import { WebGL2RenderingContext, WebGLRenderingContext } from 'gl';
import { registerMediabunnyServer } from '@mediabunny/server';
import { DOMParser } from 'linkedom';
import { AudioBuffer, OfflineAudioContext } from 'node-web-audio-api';
import { Context2D, createImageBitmap, NodeCanvas, NodeImage, NodeImageBitmap, teachSkia } from './canvas';
import { NodeFontFace, NodeFontFaceSet } from './fonts';
import { createFetch, type Reach } from './network';
import { NodeEncodedVideoChunk, NodeVideoDecoder, NodeVideoFrame } from './video';

/** There is no screen to wait for. The timer doesn't keep a finished program running. */
const nextFrame = (draw: (time: number) => void): NodeJS.Timeout =>
  setTimeout(() => draw(performance.now()), 16).unref();

const events = new EventTarget();

export type { Reach };

export interface NodeOptions extends Reach {
  /**
   * Also stand in for `document` and `window`, which Lottie animations need. Off by default, because other packages in the
   * same process may take it for a browser. The render server and the command line turn it on: they draw in a
   * process of their own.
   */
  document?: boolean;
}

/** As much of a page as the Lottie player asks for when it draws on a canvas. */
const page = {
  createElement: () => new NodeCanvas(1, 1),
  createElementNS: () => ({ style: {}, setAttribute() {} }),
  getElementsByTagName: () => [],
  addEventListener() {},
  removeEventListener() {},
};

let installed = false;
/** Call once, before anything is drawn, played or exported. */
export function installNode({ document = false, ...reach }: NodeOptions = {}): void {
  if (installed) {
    return;
  }
  installed = true;
  teachSkia();
  registerMediabunnyServer();
  const missing: Record<string, unknown> = {
    OffscreenCanvas: NodeCanvas,
    OffscreenCanvasRenderingContext2D: Context2D,
    WebGLRenderingContext,
    WebGL2RenderingContext,
    ImageBitmap: NodeImageBitmap,
    createImageBitmap,
    Image: NodeImage,
    ImageData,
    Path2D,
    FontFace: NodeFontFace,
    fonts: new NodeFontFaceSet(),
    EncodedVideoChunk: NodeEncodedVideoChunk,
    VideoFrame: NodeVideoFrame,
    VideoDecoder: NodeVideoDecoder,
    OfflineAudioContext,
    AudioBuffer,
    DOMParser,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    requestAnimationFrame: nextFrame,
    cancelAnimationFrame: clearTimeout,
  };
  if (document) {
    missing.document = page;
    missing.window = { requestAnimationFrame: nextFrame, cancelAnimationFrame: clearTimeout };
  }
  for (const [name, value] of Object.entries(missing)) {
    if (!(name in globalThis)) {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
  }
  globalThis.fetch = createFetch(globalThis.fetch, reach);
}
