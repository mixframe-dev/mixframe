/** Keeps the player's sound going on a busy computer. Sound that arrives after its moment is worth nothing, and reading on from there would stay late for good, so the reader jumps ahead to where the film is. */
import type { AudioSourceFactory } from '@miraiclip/renderer';

interface Reader {
  /** Seconds of the file that went by after the last piece had its moment. */
  behind: number;
}
const readers = new WeakMap<object, Reader>();
/** Told by the speakers that a piece came too late to be heard at all. */
export function missed(piece: unknown, seconds: number): void {
  const r = readers.get(piece as object);
  if (r) {
    r.behind = Math.max(r.behind, seconds);
  }
}

export function keepUp(open: AudioSourceFactory): AudioSourceFactory {
  return async (id, src) => {
    const source = await open(id, src);
    if (!source) {
      return null;
    }
    return {
      dispose: () => source.dispose(),
      async *chunksFrom(start: number) {
        const reader: Reader = { behind: 0 };
        // Finding a new place takes time as well: aim further ahead each time that wasn't enough.
        for (let from = start, lead = 0.25; ;) {
          let next: number | null = null;
          for await (const chunk of source.chunksFrom(from)) {
            readers.set(chunk.native as object, reader);
            reader.behind = 0;
            yield chunk;
            if (reader.behind > 0.04) {
              next = chunk.timestampUs + chunk.durationUs + (reader.behind + lead) * 1e6;
              break;
            }
          }
          if (next === null) {
            return;
          }
          from = next;
          lead = Math.min(2, lead * 1.6);
        }
      },
    } as typeof source;
  };
}
