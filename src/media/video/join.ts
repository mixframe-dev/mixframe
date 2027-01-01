/** Puts the parts of one export back together. Nothing is encoded again. */
import {
  ALL_FORMATS,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';
import { reach, sourceOf } from '../file';
import { EngineError, NotSupportedError } from '../../core/errors';

export interface JoinVideosOptions {
  audioURI?: string;
  mimeType?: 'video/mp4';
  onProgress?: (copiedSamples: number, totalSamples: number) => void;
  abortSignal?: AbortSignal;
}
const bytes = (d: AllowSharedBufferSource | undefined): string =>
  d
    ? Array.from(
        ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d),
      ).join()
    : '';

export async function joinVideos(
  uris: readonly string[],
  resolve: (uri: string) => string,
  o: JoinVideosOptions = {},
): Promise<Blob> {
  if (!uris.length) {
    throw new EngineError('There is nothing to join');
  }
  if (o.mimeType && o.mimeType !== 'video/mp4') {
    throw new NotSupportedError(`Joining to ${o.mimeType}`);
  }
  const inputs: Input[] = [];
  const open = async (uri: string): Promise<Input> => {
    const i = new Input({
      formats: ALL_FORMATS,
      source: sourceOf(await reach(resolve(uri)), 16 * 1024 * 1024),
    });
    inputs.push(i);
    return i;
  };
  const stop = (): void => o.abortSignal?.throwIfAborted();
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
  let done = false;
  try {
    stop();
    const parts = await Promise.all(
      uris.map(async (uri, i) => {
        const track = await (await open(uri)).getPrimaryVideoTrack();
        const config = await track?.getDecoderConfig();
        if (!track?.codec || !config) {
          throw new EngineError(`Part ${i + 1} has no video`);
        }
        return { track, config, count: (await track.computePacketStats()).packetCount };
      }),
    );
    const first = parts[0]!;
    parts.forEach((p, i) => {
      if (
        p.track.codec !== first.track.codec ||
        p.config.codec !== first.config.codec ||
        p.config.codedWidth !== first.config.codedWidth ||
        p.config.codedHeight !== first.config.codedHeight ||
        bytes(p.config.description) !== bytes(first.config.description)
      ) {
        throw new EngineError(`Part ${i + 1} was not exported with the same size and settings as the first`);
      }
    });
    const sound = o.audioURI ? await (await open(o.audioURI)).getPrimaryAudioTrack() : null;
    const soundConfig = await sound?.getDecoderConfig();
    if (o.audioURI && (!sound?.codec || !soundConfig)) {
      throw new EngineError('The sound file has no sound');
    }
    const total =
      parts.reduce((n, p) => n + p.count, 0) + (sound ? (await sound.computePacketStats()).packetCount : 0);
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });
    const video = new EncodedVideoPacketSource(first.track.codec as 'avc');
    const audio = sound ? new EncodedAudioPacketSource(sound.codec as 'aac') : null;
    output.addVideoTrack(video);
    if (audio) {
      output.addAudioTrack(audio);
    }
    await output.start();
    let copied = 0;
    const step = (): void => {
      stop();
      o.onProgress?.(++copied, total);
    };
    const pictures = async (): Promise<void> => {
      let at = 0;
      for (const [i, p] of parts.entries()) {
        let end = at;
        let started = false;
        for await (const k of new EncodedPacketSink(p.track).packets()) {
          if (!started && k.type !== 'key') {
            throw new EngineError(`Part ${i + 1} does not start on a full frame`);
          }
          await video.add(
            k.clone({ timestamp: at + k.timestamp }),
            started || i ? undefined : { decoderConfig: first.config },
          );
          started = true;
          end = Math.max(end, at + k.timestamp + k.duration);
          step();
        }
        if (!started) {
          throw new EngineError(`Part ${i + 1} has no frames`);
        }
        at = end;
      }
      video.close();
    };
    const words = async (): Promise<void> => {
      if (!sound || !audio) {
        return;
      }
      let one = false;
      for await (const k of new EncodedPacketSink(sound).packets()) {
        await audio.add(k, one ? undefined : { decoderConfig: soundConfig! });
        one = true;
        step();
      }
      audio.close();
    };
    await Promise.all([pictures(), words()]);
    stop();
    await output.finalize();
    done = true;
    return new Blob([output.target.buffer!], { type: 'video/mp4' });
  } finally {
    if (!done && output) {
      await output.cancel().catch(() => {});
    }
    for (const i of inputs) {
      i.dispose();
    }
  }
}
