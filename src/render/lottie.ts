/** Lottie animations, drawn at any moment onto a canvas of their own. The player loads only when a scene has one. */
import type { AnimationItem } from 'lottie-web';
import { EngineError } from '../core/errors';
import { type LottieInfo, lottieInfo, readLottie } from '../media/lottie';

export class LottieSurface {
  canvas: HTMLCanvasElement | null = null;
  readonly ready: Promise<void>;
  private item: AnimationItem | null = null;
  private frame = -1;
  private info: LottieInfo | null = null;
  private gone = false;
  constructor(
    readonly uri: string,
    detail = 1600,
  ) {
    this.ready = this.load(detail);
  }

  private async load(detail: number): Promise<void> {
    if (typeof document === 'undefined') {
      throw new EngineError(
        'Lottie animations need `document`. In Node, call `installNode({ document: true })` or use the render server',
      );
    }
    const [data, { default: lottie }] = await Promise.all([
      readLottie(this.uri),
      import('lottie-web/build/player/lottie_light_canvas.js'),
    ]);
    if (this.gone) {
      return;
    }
    const canvas = document.createElement('canvas');
    const k = Math.min(4, detail / Math.max(data.w, data.h));
    canvas.width = Math.max(1, Math.round(data.w * k));
    canvas.height = Math.max(1, Math.round(data.h * k));
    // The player changes what it is given, so it gets a copy.
    const item = (this.item = (
      lottie as unknown as { loadAnimation(o: unknown): AnimationItem }
    ).loadAnimation({
      renderer: 'canvas',
      loop: false,
      autoplay: false,
      animationData: structuredClone(data),
      rendererSettings: {
        context: canvas.getContext('2d'),
        clearCanvas: true,
        preserveAspectRatio: 'xMidYMid meet',
        dpr: 1,
      },
    }));
    const pictures = (data.assets ?? []).some((a) => a.p && !a.layers);
    if (pictures) {
      await Promise.race([
        new Promise<void>((done) => item.addEventListener('loaded_images', () => done())),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
    }
    item.setSubframe(true);
    this.info = lottieInfo(data);
    this.canvas = canvas;
    this.frame = -1;
  }

  /** Draw the picture at a time. True when it changed. */
  show(time: number): boolean {
    if (!this.item || !this.info) {
      return false;
    }
    const last = this.info.duration * this.info.frameRate;
    const frame = Math.min(last - 0.001, Math.max(0, time * this.info.frameRate));
    if (Math.abs(frame - this.frame) < 1e-3) {
      return false;
    }
    this.frame = frame;
    this.item.goToAndStop(frame, true);
    return true;
  }

  close(): void {
    this.gone = true;
    this.item?.destroy();
    this.item = null;
    this.canvas = null;
  }
}
