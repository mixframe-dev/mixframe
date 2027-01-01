/**
 * Light copies: the picture of a film encoded again for cutting, with a whole frame every half second and no larger than 720 lines. Films made for
 * watching have whole frames seconds apart, and every jump into one means decoding everything since the last. Sound always comes from the original, and so do exports.
 */
import {
  ALL_FORMATS,
  BufferTarget,
  Conversion,
  EncodedPacketSink,
  getFirstEncodableVideoCodec,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  type StreamTargetChunk,
  WebMOutputFormat,
} from 'mediabunny';
import { reach, sourceOf } from '../file';

/** One address for both: the copy for the picture, the original for the sound. */
export const lightSrc = (copy: string, original: string): string =>
  `light:${encodeURIComponent(copy)}:${original}`;
const LIGHT = /light:([^:]*):/;
export const pictureOf = (src: string): string => {
  const m = LIGHT.exec(src);
  return m ? decodeURIComponent(m[1]!) : src;
};
export const soundSideOf = (src: string): string => src.replace(LIGHT, '');

/** Seconds between whole frames that still feels immediate, lines a preview needs, and how short a film isn't worth it. */
const APART = 1.1;
const LINES = 720;
const SHORT = 10;
const input = async (uri: string): Promise<Input> =>
  new Input({
    formats: ALL_FORMATS,
    source: sourceOf(await reach(new URL(uri, globalThis.location?.href).href)),
  });
/** Whether a film is hard to cut: whole frames far apart, or a very large picture. */
export async function isHeavy(uri: string): Promise<boolean> {
  const file = await input(uri);
  try {
    const track = await file.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) {
      return false;
    }
    const length = await track.computeDuration();
    if (length < SHORT) {
      return false;
    }
    if (Math.min(await track.getDisplayWidth(), await track.getDisplayHeight()) > 1080) {
      return true;
    }
    const sink = new EncodedPacketSink(track);
    const look = { metadataOnly: true } as const;
    let at = await sink.getFirstKeyPacket(look);
    let most = 0;
    for (let i = 0; at && i < 6; i++) {
      const next = await sink.getNextKeyPacket(at, look);
      most = Math.max(most, (next?.timestamp ?? length) - at.timestamp);
      if (most > APART) {
        return true;
      }
      at = next;
    }
    return false;
  } finally {
    file.dispose();
  }
}
export interface LightOptions {
  signal?: AbortSignal;
  onProgress?: (part: number) => void;
  /** Waits while something else needs the computer. */
  rest?: () => Promise<void>;
  /** Where to write. In memory without it. */
  to?: FileSystemFileHandle | null;
}
export const canMakeLight = (): boolean =>
  typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
/** Makes the copy. Frames keep their exact times. */
export async function makeLight(uri: string, o: LightOptions = {}): Promise<Blob> {
  const file = await input(uri);
  let work: Conversion | null = null;
  const stop = (): void => void work?.cancel();
  try {
    o.signal?.throwIfAborted();
    const track = await file.getPrimaryVideoTrack();
    if (!track) {
      throw new Error('This file has no picture');
    }
    const w = await track.getDisplayWidth();
    const h = await track.getDisplayHeight();
    const k = Math.min(1, LINES / Math.min(w, h), 1280 / Math.max(w, h));
    const width = Math.max(2, Math.round((w * k) / 2) * 2);
    const height = Math.max(2, Math.round((h * k) / 2) * 2);
    const rate = Math.min(60, (await track.computePacketStats(60)).averagePacketRate || 30);
    const bitrate = Math.round(width * height * rate * 0.16);
    const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width, height, bitrate });
    if (!codec) {
      throw new Error('This browser cannot encode video');
    }
    const disk = o.to
      ? ((await o.to.createWritable()) as unknown as WritableStream<StreamTargetChunk>)
      : null;
    const memory = disk ? null : new BufferTarget();
    const type = codec === 'avc' ? 'video/mp4' : 'video/webm';
    const output = new Output({
      format: codec === 'avc' ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(),
      target: disk ? new StreamTarget(disk, { chunked: true }) : memory!,
    });
    work = await Conversion.init({
      input: file,
      output,
      tracks: 'primary',
      trim: { start: 0 },
      audio: { discard: true },
      showWarnings: false,
      video: {
        width,
        height,
        fit: 'fill',
        codec,
        bitrate,
        keyFrameInterval: 0.5,
        forceTranscode: true,
        ...(o.rest
          ? {
              process: async (frame) => {
                await o.rest!();
                return frame;
              },
            }
          : {}),
      },
    } as Parameters<typeof Conversion.init>[0]);
    if (!work.isValid) {
      throw new Error('This file cannot be converted');
    }
    work.onProgress = (part) => o.onProgress?.(part);
    o.signal?.addEventListener('abort', stop);
    if (o.signal?.aborted) {
      stop();
    }
    await work.execute();
    o.signal?.throwIfAborted();
    return disk ? await o.to!.getFile() : new Blob([memory!.buffer!], { type });
  } finally {
    o.signal?.removeEventListener('abort', stop);
    file.dispose();
  }
}
