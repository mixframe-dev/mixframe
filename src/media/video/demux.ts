/** Reads video files for the player and for exports. */
import { openMediabunnyDemuxer } from '@miraiclip/renderer';
import { reach } from '../file';
import { pictureOf } from './light-copies';

/** Files round time: WebM and Matroska to whole milliseconds, others to their own small steps. So a frame can claim to start just after it is due, and the one before it would show. This much earlier (in seconds) is always enough, and never near the frame before. */
export const EARLY = 0.0006;
type Open = typeof openMediabunnyDemuxer;
export const onTime = (us: number): number => (us > 0 ? us - EARLY * 1e6 : us);
/** The very first frame can't start earlier, so it ends earlier. */
const lasts = (us: number, long: number | null): { duration?: number } =>
  long ? { duration: us === 0 ? long - EARLY * 1e6 : long } : {};
export const openVideo: Open = async (id, src) => {
  const file = await openMediabunnyDemuxer(
    id,
    typeof src === 'string' ? await reach(new URL(pictureOf(src), globalThis.location?.href).href) : src,
  );
  const read = file.chunksFrom.bind(file);
  file.chunksFrom = async function* (us: number) {
    for await (const c of read(us)) {
      const at = onTime(c.timestampUs);
      const old = c.native as EncodedVideoChunk;
      if (at === c.timestampUs && lasts(at, old.duration).duration === (old.duration || undefined)) {
        yield c;
        continue;
      }
      const data = new Uint8Array(old.byteLength);
      old.copyTo(data);
      yield {
        ...c,
        timestampUs: at,
        native: new EncodedVideoChunk({
          type: old.type,
          timestamp: at,
          ...lasts(c.timestampUs, old.duration),
          data,
        }),
      };
    }
  };
  return file;
};
