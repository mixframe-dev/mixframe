/** An export never draws a frame without its footage. */
import { describe, expect, it } from 'vitest';
import { frameOf, patient } from '../../src/media/video/patient-decoder';

/** A decoder that hands over frames after a while, behind a wait that gives up early, as the media engine's does. */
function slow(after: number, o: { frames?: number[]; ends?: boolean } = {}) {
  const began = Date.now();
  const here = (): number[] => (Date.now() - began >= after ? (o.frames ?? [0, 40000, 80000]) : []);
  const p = {
    isDisposed: false,
    frameAt: (us: number) => {
      const l = here().filter((t) => t <= us);
      return l.length ? { timestampUs: l[l.length - 1]! } : undefined;
    },
    covers: (us: number) => here().some((t) => t <= us && us < t + 40000),
    waitForFrame: async (us: number, ms = 60) => {
      if (o.ends && here().length) {
        return;
      }
      const until = Date.now() + Math.min(ms, 60);
      while (Date.now() < until && !p.covers(us)) {
        await new Promise((r) => setTimeout(r, 5));
      }
    },
  };
  return p;
}
const wait =
  (p: ReturnType<typeof slow>) =>
  (us: number, ms: number): Promise<void> =>
    p.waitForFrame(us, ms);
describe('waiting for footage', () => {
  it('waits past the point where the engine gives up', async () => {
    const p = slow(400);
    await frameOf(p, wait(p), 40000, 5000);
    expect(p.covers(40000)).toBe(true);
  });
  it('says so when the picture never comes', async () => {
    const p = slow(1e9);
    await expect(frameOf(p, wait(p), 40000, 300)).rejects.toThrow(/no picture came/);
  });
  it('takes the last frame at the end of a file, and the one before a gap', async () => {
    const end = slow(0, { ends: true });
    await frameOf(end, wait(end), 500000, 3000);
    const gap = slow(0, { frames: [0, 900000] });
    const began = Date.now();
    await frameOf(gap, wait(gap), 300000, 5000);
    expect(Date.now() - began).toBeLessThan(1500);
  });
  it('makes every pipeline of a manager wait, once', async () => {
    const p = slow(300);
    const fails: Error[] = [];
    const m = { acquire: async () => p };
    patient(m, (e) => fails.push(e));
    await m.acquire();
    const own = (await m.acquire()).waitForFrame;
    expect((await m.acquire()).waitForFrame).toBe(own);
    await own(40000);
    expect(p.covers(40000)).toBe(true);
    expect(fails).toEqual([]);
  });
});
