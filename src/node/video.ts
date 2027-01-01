/** WebCodecs for Node: encoded chunks, frames and a decoder, on top of FFmpeg. Mediabunny brings its own encoders. */
import type { Canvas } from '@napi-rs/canvas';
import * as av from 'node-av';
import { canvasFrom, type Drawable, PICTURE, type Pixels, PIXELS } from './canvas';

interface ChunkInit {
  type: 'key' | 'delta';
  timestamp: number;
  duration?: number;
  data: BufferSource;
}
const bytesOf = (data: BufferSource): Uint8Array =>
  ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);

export class NodeEncodedVideoChunk {
  readonly type: 'key' | 'delta';
  readonly timestamp: number;
  readonly duration: number | null;
  readonly byteLength: number;
  private readonly data: Uint8Array;
  constructor(init: ChunkInit) {
    this.type = init.type;
    this.timestamp = init.timestamp;
    this.duration = init.duration ?? null;
    this.data = bytesOf(init.data).slice();
    this.byteLength = this.data.byteLength;
  }

  copyTo(to: BufferSource): void {
    bytesOf(to).set(this.data);
  }
}

interface FrameInit {
  timestamp?: number;
  duration?: number;
  codedWidth?: number;
  codedHeight?: number;
}
/** A frame in memory. Its pixels are always given as RGBA. */
export class NodeVideoFrame implements Drawable {
  readonly format = 'RGBA';
  readonly timestamp: number;
  readonly duration: number | null;
  readonly codedWidth: number;
  readonly codedHeight: number;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly colorSpace = { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'rgb', fullRange: true };
  private pixels: Pixels | null;
  private canvas: Canvas | null = null;

  constructor(source: Drawable | BufferSource, init: FrameInit = {}) {
    this.pixels =
      PIXELS in source
        ? source[PIXELS]()
        : {
            data: new Uint8ClampedArray(bytesOf(source)),
            width: init.codedWidth!,
            height: init.codedHeight!,
          };
    this.timestamp = init.timestamp ?? 0;
    this.duration = init.duration ?? null;
    this.codedWidth = this.displayWidth = this.pixels.width;
    this.codedHeight = this.displayHeight = this.pixels.height;
  }

  get codedRect(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: this.codedWidth, height: this.codedHeight };
  }

  get visibleRect(): { x: number; y: number; width: number; height: number } {
    return this.codedRect;
  }

  [PIXELS](): Pixels {
    if (!this.pixels) {
      throw new DOMException('The frame was closed', 'InvalidStateError');
    }
    return this.pixels;
  }

  [PICTURE](): Canvas {
    return (this.canvas ??= canvasFrom(this[PIXELS]()));
  }

  allocationSize(): number {
    return this.codedWidth * this.codedHeight * 4;
  }

  async copyTo(to: BufferSource): Promise<{ offset: number; stride: number }[]> {
    bytesOf(to).set(this[PIXELS]().data);
    return [{ offset: 0, stride: this.codedWidth * 4 }];
  }

  clone(): NodeVideoFrame {
    return new NodeVideoFrame(this, { timestamp: this.timestamp, duration: this.duration ?? undefined });
  }

  close(): void {
    this.pixels = null;
    this.canvas = null;
  }
}

const CODECS: [RegExp, av.AVCodecID][] = [
  [/^(avc1|avc3)/, av.AV_CODEC_ID_H264],
  [/^(hev1|hvc1)/, av.AV_CODEC_ID_HEVC],
  [/^vp8/, av.AV_CODEC_ID_VP8],
  [/^vp09/, av.AV_CODEC_ID_VP9],
  [/^av01/, av.AV_CODEC_ID_AV1],
];
const codecOf = (codec: string): av.AVCodecID | undefined => CODECS.find(([name]) => name.test(codec))?.[1];

interface DecoderConfig {
  codec: string;
  codedWidth?: number;
  codedHeight?: number;
  description?: BufferSource;
}
interface DecoderInit {
  output(frame: NodeVideoFrame): void;
  error(error: Error): void;
}
export class NodeVideoDecoder {
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  decodeQueueSize = 0;
  private context: av.CodecContext | null = null;
  private scaler: av.SoftwareScaleContext | null = null;
  private work: Promise<void> = Promise.resolve();
  /** Goes up when what was asked before no longer matters. */
  private round = 0;
  constructor(private readonly init: DecoderInit) {}

  static async isConfigSupported(
    config: DecoderConfig,
  ): Promise<{ supported: boolean; config: DecoderConfig }> {
    const id = codecOf(config.codec);
    return { supported: id !== undefined && av.Codec.findDecoder(id) !== null, config };
  }

  private queue(task: () => Promise<void>): Promise<void> {
    const round = this.round;
    this.work = this.work.then(async () => {
      if (round !== this.round) {
        return;
      }
      try {
        await task();
      } catch (error) {
        if (round === this.round) {
          this.state = 'closed';
          this.init.error(error as Error);
        }
      }
    });
    return this.work;
  }

  configure(config: DecoderConfig): void {
    const id = codecOf(config.codec);
    this.state = 'configured';
    void this.queue(async () => {
      const codec = id === undefined ? null : av.Codec.findDecoder(id);
      if (!codec) {
        throw new DOMException(`${config.codec} can't be decoded here`, 'NotSupportedError');
      }
      this.context?.freeContext();
      const context = new av.CodecContext();
      context.allocContext3(codec);
      context.threadCount = 0;
      context.width = config.codedWidth ?? 0;
      context.height = config.codedHeight ?? 0;
      context.extraData = config.description ? Buffer.from(bytesOf(config.description)) : null;
      av.FFmpegError.throwIfError(await context.open2(codec, null), 'Open the decoder');
      this.context = context;
    });
  }

  decode(chunk: NodeEncodedVideoChunk): void {
    this.decodeQueueSize++;
    void this.queue(async () => {
      this.decodeQueueSize--;
      const packet = new av.Packet();
      packet.alloc();
      const data = Buffer.alloc(chunk.byteLength);
      chunk.copyTo(data);
      packet.data = data;
      packet.isKeyframe = chunk.type === 'key';
      packet.timeBase = { num: 1, den: 1e6 };
      packet.pts = BigInt(Math.round(chunk.timestamp));
      packet.duration = BigInt(Math.round(chunk.duration ?? 0));
      av.FFmpegError.throwIfError(await this.context!.sendPacket(packet), 'Decode');
      packet.free();
      await this.drain();
    });
  }

  private async drain(): Promise<void> {
    const round = this.round;
    for (;;) {
      const frame = new av.Frame();
      frame.alloc();
      const result = await this.context!.receiveFrame(frame);
      if (result === av.AVERROR_EAGAIN || result === av.AVERROR_EOF) {
        frame.free();
        return;
      }
      av.FFmpegError.throwIfError(result, 'Receive a frame');
      const picture = this.toRGBA(frame);
      const timing = { timestamp: Number(frame.pts), duration: Number(frame.duration) };
      frame.free();
      if (round !== this.round) {
        return;
      }
      this.init.output(new NodeVideoFrame(picture.data, { ...timing, ...picture }));
    }
  }

  private toRGBA(frame: av.Frame): {
    data: Uint8Array<ArrayBuffer>;
    codedWidth: number;
    codedHeight: number;
  } {
    const { width, height } = frame;
    // Chrome reads files that don't say which colors they mean as BT.601, whatever their size.
    if (frame.colorSpace === av.AVCOL_SPC_UNSPECIFIED) {
      frame.colorSpace = av.AVCOL_SPC_SMPTE170M;
    }
    const target = new av.Frame();
    target.alloc();
    target.width = width;
    target.height = height;
    target.format = av.AV_PIX_FMT_RGBA;
    target.colorSpace = av.AVCOL_SPC_RGB;
    target.colorRange = av.AVCOL_RANGE_JPEG;
    av.FFmpegError.throwIfError(target.getBuffer(1), 'Make room for a frame');
    if (!this.scaler) {
      this.scaler = new av.SoftwareScaleContext();
      this.scaler.allocContext();
      this.scaler.setOption('sws_flags', 'bilinear+accurate_rnd+full_chroma_int');
    }
    av.FFmpegError.throwIfError(this.scaler.scaleFrameSync(target, frame), 'Convert a frame');
    const data = new Uint8Array(target.toBuffer());
    target.free();
    return { data, codedWidth: width, codedHeight: height };
  }

  async flush(): Promise<void> {
    await this.queue(async () => {
      if (!this.context) {
        return;
      }
      await this.context.sendPacket(null);
      await this.drain();
      this.context.flushBuffers();
    });
  }

  reset(): void {
    this.round++;
    this.decodeQueueSize = 0;
    this.state = 'unconfigured';
  }

  close(): void {
    this.reset();
    this.state = 'closed';
    const { context, scaler } = this;
    this.context = null;
    this.scaler = null;
    void this.work.then(() => {
      context?.freeContext();
      scaler?.freeContext();
    });
  }
}
