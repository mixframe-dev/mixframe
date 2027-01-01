import { describe, expect, it } from 'vitest';
import { keepUp, missed } from '../../src/media/audio/read-ahead';

/** A file of 10 s in pieces of 20 ms. */
const file = (log: number[]) => async () =>
  ({
    dispose() {},
    async *chunksFrom(us: number) {
      log.push(us / 1e6);
      for (let i = Math.floor(us / 20000); i < 500; i++) {
        yield { timestampUs: i * 20000, durationUs: 20000, native: { i } };
      }
    },
  }) as any;
describe('sound on a busy computer', () => {
  it('reads straight through when every piece is in time', async () => {
    const log: number[] = [];
    const s = (await keepUp(file(log))('a', 'a'))!;
    let n = 0;
    for await (const c of s.chunksFrom(1e6)) {
      expect(c.timestampUs).toBe(1e6 + n * 20000);
      n++;
    }
    expect(n).toBe(450);
    expect(log).toEqual([1]);
  });
  it('catches up when reading is slower than the film', async () => {
    const log: number[] = [];
    const s = (await keepUp(file(log))('a', 'a'))!;
    let clock = 2;
    let heard = 0;
    let all = 0;
    // Each piece takes 35 ms to come, for 20 ms of sound, and a new place takes 300.
    let places = 0;
    for await (const c of s.chunksFrom(2e6)) {
      if (log.length > places) {
        places = log.length;
        clock += 0.3;
      }
      clock += 0.035;
      all++;
      const over = clock - (c.timestampUs + c.durationUs) / 1e6;
      if (over > 0) {
        missed(c.native, over);
      } else {
        heard++;
      }
      if (clock > 9.5) {
        break;
      }
    }
    expect(log.length).toBeGreaterThan(1);
    expect(log.length).toBeLessThan(20);
    expect(heard / all).toBeGreaterThan(0.8);
  });
  it('gives nothing for a file without sound', async () => {
    expect(await keepUp(async () => null)('a', 'a')).toBeNull();
  });
});
