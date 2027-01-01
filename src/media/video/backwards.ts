/** Pictures of a video from its end to its start. Decoders only run forwards, so it is read in short stretches, the last one first. */
import { ALL_FORMATS, CanvasSink, Input } from 'mediabunny';
import { reach, sourceOf } from '../file';
import { EARLY } from './demux';

interface Stretch {
  from: number;
  to: number;
  frames: { time: number; canvas: HTMLCanvasElement | OffscreenCanvas }[];
  done: boolean;
  failed: boolean;
  ready: Promise<void>;
}
export class BackwardVideo {
  private stretches = new Map<number, Stretch>();
  private input: Input | null = null;
  private sink: Promise<CanvasSink | null> | null = null;
  private long = 0.5;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  constructor(
    readonly uri: string,
    private readonly most: number,
    private readonly onReady: () => void,
    private readonly onError: (e: Error) => void,
  ) {}

  private open(): Promise<CanvasSink | null> {
    return (this.sink ??= (async () => {
      const input = (this.input = new Input({
        formats: ALL_FORMATS,
        source: sourceOf(await reach(new URL(this.uri, globalThis.location?.href).href)),
      }));
      if (this.closed) {
        input.dispose();
        return null;
      }
      const track = await input.getPrimaryVideoTrack();
      if (!track) {
        return null;
      }
      const w = await track.getDisplayWidth();
      const h = await track.getDisplayHeight();
      const k = Math.min(1, this.most / Math.max(w, h));
      const width = Math.max(2, Math.round(w * k));
      const height = Math.max(2, Math.round(h * k));
      // About 200 MB of pictures at a time, whatever their size.
      this.long = Math.min(1, Math.max(0.1, 2e8 / (width * height * 4) / 3 / 30));
      return new CanvasSink(track, { width, height, fit: 'fill', poolSize: 0 });
    })());
  }

  private stretch(i: number): Stretch {
    let s = this.stretches.get(i);
    if (s) {
      this.stretches.delete(i);
      this.stretches.set(i, s);
      return s;
    }
    const mine: Stretch = (s = {
      from: i * this.long,
      to: (i + 1) * this.long,
      frames: [],
      done: false,
      failed: false,
      ready: Promise.resolve(),
    });
    this.stretches.set(i, mine);
    while (this.stretches.size > 3) {
      this.stretches.delete(this.stretches.keys().next().value!);
    }
    mine.ready = this.queue = this.queue.then(async () => {
      if (this.closed || this.stretches.get(i) !== mine) {
        return;
      }
      try {
        const sink = await this.open();
        if (sink) {
          for await (const f of sink.canvases(mine.from, mine.to)) {
            if (this.closed) {
              return;
            }
            mine.frames.push({ time: f.timestamp, canvas: f.canvas });
          }
        }
        mine.done = true;
        this.onReady();
      } catch (e) {
        mine.failed = true;
        if (!this.closed) {
          this.onError(e as Error);
        }
      }
    });
    return mine;
  }

  /** The picture showing at a time in the file, or the nearest one read so far. Reads ahead, which is backwards. */
  at(time: number): HTMLCanvasElement | OffscreenCanvas | null {
    const i = Math.max(0, Math.floor(time / this.long));
    const s = this.stretch(i);
    if (i > 0 && s.done) {
      this.stretch(i - 1);
    }
    if (this.stretches.has(i)) {
      this.stretch(i);
    }
    const own = pick(s, time);
    if (own) {
      return own;
    }
    let best: HTMLCanvasElement | OffscreenCanvas | null = null;
    let d = Infinity;
    for (const x of this.stretches.values()) {
      for (const f of x.frames) {
        if (Math.abs(f.time - time) < d) {
          d = Math.abs(f.time - time);
          best = f.canvas;
        }
      }
    }
    return best;
  }

  /** Wait until the picture for a time is there. */
  async ready(time: number): Promise<void> {
    await this.open();
    for (let n = 0; n < 3; n++) {
      const s = this.stretch(Math.max(0, Math.floor(time / this.long)));
      await s.ready;
      if (s.done || s.failed) {
        return;
      }
    }
  }

  close(): void {
    this.closed = true;
    this.stretches.clear();
    this.input?.dispose();
  }
}
function pick(s: Stretch, time: number): HTMLCanvasElement | OffscreenCanvas | null {
  let found: HTMLCanvasElement | OffscreenCanvas | null = null;
  for (const f of s.frames) {
    if (f.time > time + EARLY && found) {
      break;
    }
    found = f.canvas;
  }
  return s.done ? found : null;
}
