/**
 * An export waits for its footage. The media engine gives a frame two seconds and then draws without it, which is right for
 * playback and wrong for a file: on a busy computer whole layers would go missing without a word.
 */
interface Pipeline {
  waitForFrame(us: number, timeoutMs?: number): Promise<void>;
  covers(us: number): boolean;
  frameAt(us: number): { timestampUs: number } | undefined | null;
  readonly isDisposed: boolean;
}
interface Manager {
  acquire(...a: never[]): Promise<Pipeline>;
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function frameOf(
  p: Pipeline,
  wait: (us: number, timeoutMs: number) => Promise<void>,
  us: number,
  patience = 60000,
): Promise<void> {
  const until = Date.now() + patience;
  while (!p.isDisposed) {
    const began = Date.now();
    const slice = Math.min(2000, patience);
    await wait(us, slice);
    if (p.covers(us) || p.isDisposed) {
      return;
    }
    // The file ended, or has a gap here: later frames came, this one never will. The last one before it is right then.
    const ended = Date.now() - began < slice * 0.9;
    const later = p.frameAt(us + 1e6);
    if (ended || (later && later.timestampUs > us)) {
      for (let i = 0; i < 20 && !p.covers(us); i++) {
        await pause(ended && !p.frameAt(us) ? 50 : 15);
      }
      if (p.covers(us) || p.frameAt(us)) {
        return;
      }
    }
    if (Date.now() >= until) {
      throw new Error(
        `no picture came for ${(us / 1e6).toFixed(2)} s after waiting ${Math.round(patience / 1000)} s`,
      );
    }
  }
}
/** Make a media manager's pipelines wait. `fail` hears about footage that never came. */
export function patient(manager: unknown, fail: (e: Error) => void): void {
  const m = manager as Manager;
  const acquire = m.acquire.bind(m);
  const done = new WeakSet<Pipeline>();
  m.acquire = async (...a) => {
    const p = await acquire(...a);
    if (!done.has(p)) {
      done.add(p);
      const wait = p.waitForFrame.bind(p);
      p.waitForFrame = (us) =>
        frameOf(p, wait, us).catch((e: Error) => {
          fail(e);
        });
    }
    return p;
  };
}
