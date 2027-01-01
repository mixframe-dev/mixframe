/** Files with several soundtracks: which one a clip plays, and opening it. */
import type { AudioSourceFactory, AudioTrackSource } from '@miraiclip/renderer';
import { ALL_FORMATS, AudioBufferSink, Input } from 'mediabunny';
import type { Evaluator } from '../document/evaluator';
import { reach, sourceOf } from '../../media/file';
import type { DesignBlockId } from '../document/types';

const absolute = (uri: string): string => new URL(uri, globalThis.location?.href).href;
const MARK = /^track:(\d+):/;
/** One address for a file and one of its soundtracks. Without a number it is the file's main one. */
export const trackSrc = (uri: string, index: number): string =>
  index >= 0 && uri ? `track:${index}:${uri}` : uri;
export function splitTrack(src: string): { uri: string; index: number } {
  const m = MARK.exec(src);
  return m ? { uri: src.slice(m[0].length), index: Number(m[1]) } : { uri: src, index: -1 };
}
/** What a clip plays: its file, and which soundtrack of it. */
export function soundOf(
  ev: Evaluator,
  media: DesignBlockId,
  resolve: (uri: string) => string = (u) => u,
): string {
  const audio = ev.block(media).type === 'audio';
  const uri = ev.raw<string>(media, audio ? 'audio/fileURI' : 'fill/video/fileURI');
  return uri ? trackSrc(resolve(uri), audio ? ev.raw<number>(media, 'audio/trackIndex') : -1) : '';
}
/** Opens files as before, and any one soundtrack of a file. */
export function withTracks(open: AudioSourceFactory): AudioSourceFactory {
  return async (id, src) => {
    const { uri, index } = typeof src === 'string' ? splitTrack(src) : { uri: '', index: -1 };
    if (index < 0 && !uri.startsWith('data:')) {
      return open(id, typeof src === 'string' ? await reach(absolute(src)) : src);
    }
    const input = new Input({
      formats: ALL_FORMATS,
      source: sourceOf(await reach(absolute(uri)), 8 * 1024 * 1024),
    });
    try {
      const track = index < 0 ? await input.getPrimaryAudioTrack() : (await input.getAudioTracks())[index];
      if (!track || !(await track.canDecode())) {
        input.dispose();
        return null;
      }
      const sink = new AudioBufferSink(track);
      return {
        async *chunksFrom(us: number) {
          for await (const b of sink.buffers(us / 1e6)) {
            yield {
              timestampUs: Math.round(b.timestamp * 1e6),
              durationUs: Math.round(b.duration * 1e6),
              native: b.buffer,
            };
          }
        },
        dispose: () => input.dispose(),
      } as unknown as AudioTrackSource;
    } catch (e) {
      input.dispose();
      throw e;
    }
  };
}
/** Compressed sound needs a run-up, 80 ms for Opus, or its first moments differ. Reads from a little earlier and drops what is over by then. */
export function withRunUp(open: AudioSourceFactory): AudioSourceFactory {
  return async (id, src) => {
    const s = await open(id, src);
    if (!s) {
      return null;
    }
    return {
      dispose: () => s.dispose(),
      async *chunksFrom(us: number) {
        for await (const c of s.chunksFrom(Math.max(0, us - 80000))) {
          if (c.timestampUs + c.durationUs > us) {
            yield c;
          }
        }
      },
    } as AudioTrackSource;
  };
}
