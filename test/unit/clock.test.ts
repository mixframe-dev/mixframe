import { expect, test } from 'vitest';
import { SoundClock } from '../../src/media/audio/clock';
import { unpack } from '../../src/media/file';

function rig() {
  const s = { currentTime: 0, state: 'suspended' };
  let wall = 1000;
  let returns = 0;
  const c = new SoundClock(
    s,
    () => returns++,
    () => wall,
  );
  return {
    s,
    c,
    wait: (ms: number) => {
      wall += ms;
    },
    tick: (ms: number, sound = false) => {
      wall += ms;
      if (sound) {
        s.currentTime += ms / 1000;
      }
      return c.time;
    },
    returns: () => returns,
  };
}
test('time follows the speakers', () => {
  const r = rig();
  r.c.begin();
  for (let i = 0; i < 100; i++) {
    r.tick(16, true);
  }
  expect(r.c.time).toBeCloseTo(1.6);
  expect(r.c.ahead).toBe(0);
});
test('the film runs on when the speakers never start', () => {
  const r = rig();
  r.c.begin();
  for (let i = 0; i < 100; i++) {
    r.tick(16);
  }
  expect(r.c.time).toBeCloseTo(1.2, 1);
  expect(r.returns()).toBe(0);
});
test('sound joins in once the speakers move, and time never jumps back', async () => {
  const r = rig();
  r.c.begin();
  let last = 0;
  for (let i = 0; i < 100; i++) {
    const t = r.tick(16, i > 60);
    expect(t).toBeGreaterThanOrEqual(last);
    last = t;
  }
  await Promise.resolve();
  expect(r.returns()).toBe(1);
  const { ahead } = r.c;
  r.tick(500, true);
  expect(r.c.ahead).toBe(ahead);
});
test('time spent paused does not count', () => {
  const r = rig();
  r.c.begin();
  r.tick(16, true);
  const idle = r.c.time;
  r.wait(60000);
  r.c.begin();
  expect(r.tick(100)).toBeCloseTo(idle);
  expect(r.c.ahead).toBe(0);
});
test('a file inside its own address is unpacked without fetching it', async () => {
  expect([
    ...new Uint8Array(await unpack(`data:audio/wav;base64,${btoa('RIFF\xff')}`).arrayBuffer()),
  ]).toEqual([82, 73, 70, 70, 255]);
  const b = unpack('data:text/plain,a%20b');
  expect(b.type).toBe('text/plain');
  expect(await b.text()).toBe('a b');
});
