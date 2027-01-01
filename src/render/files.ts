/** Finished files other than video: moving pictures as GIF, sound as MP3 or M4A. */
import type { EngineError } from '../core/errors';

export interface GifWriter {
  add(pixels: Uint8ClampedArray, delayMs: number): void;
  finish(): Blob;
}
export async function gifWriter(width: number, height: number, colors = 256): Promise<GifWriter> {
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const out = GIFEncoder();
  return {
    add(pixels, delay) {
      const palette = quantize(pixels, colors, { format: 'rgb565' });
      out.writeFrame(applyPalette(pixels, palette, 'rgb565'), width, height, { palette, delay, repeat: 0 });
    },
    finish() {
      out.finish();
      return new Blob([out.bytes() as BlobPart], { type: 'image/gif' });
    },
  };
}
export async function encodeSound(
  buffer: AudioBuffer,
  mimeType: 'audio/mpeg' | 'audio/mp4',
  bitrate = 192000,
  signal?: AbortSignal,
): Promise<Blob> {
  const { AudioBufferSource, BufferTarget, canEncodeAudio, Mp3OutputFormat, Mp4OutputFormat, Output } =
    await import('mediabunny');
  const mp3 = mimeType === 'audio/mpeg';
  const codec = mp3 ? 'mp3' : 'aac';
  if (
    !(await canEncodeAudio(codec, {
      numberOfChannels: buffer.numberOfChannels,
      sampleRate: buffer.sampleRate,
      bitrate,
    }))
  ) {
    if (mp3) {
      (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
    } else {
      (await import('@mediabunny/aac-encoder')).registerAacEncoder();
    }
  }
  const target = new BufferTarget();
  const output = new Output({ format: mp3 ? new Mp3OutputFormat() : new Mp4OutputFormat(), target });
  const source = new AudioBufferSource({ codec, bitrate });
  output.addAudioTrack(source);
  await output.start();
  try {
    // A few seconds at a time, so it can be stopped and the page stays alive.
    const step = buffer.sampleRate * 5;
    for (let at = 0; at < buffer.length; at += step) {
      signal?.throwIfAborted();
      const n = Math.min(step, buffer.length - at);
      const part = new AudioBuffer({
        numberOfChannels: buffer.numberOfChannels,
        length: n,
        sampleRate: buffer.sampleRate,
      });
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        part.copyToChannel(buffer.getChannelData(c).subarray(at, at + n), c);
      }
      await source.add(part);
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e as EngineError;
  }
  return new Blob([target.buffer!], { type: mimeType });
}
/** Let everything else have a turn. Unlike a timer, this isn't slowed down in a hidden tab. */
export const breathe = (() => {
  let queue: (() => void)[] = [];
  let port: MessagePort | null = null;
  return (): Promise<void> =>
    new Promise((done) => {
      if (!port) {
        const c = new MessageChannel();
        c.port1.onmessage = () => {
          const q = queue;
          queue = [];
          for (const f of q) {
            f();
          }
        };
        port = c.port2;
      }
      queue.push(done);
      port.postMessage(0);
    });
})();
