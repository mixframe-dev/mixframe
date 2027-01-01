import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watch } from 'vue';
import { fleeting } from '../../src/editor/components/fleeting';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('stays while it keeps being set, and goes by itself when that stops', () => {
  const over = fleeting(false);
  const seen: boolean[] = [];
  watch(over, (v) => seen.push(v), { flush: 'sync' });
  for (let n = 0; n < 20; n++) {
    over.value = true;
    vi.advanceTimersByTime(350);
    expect(over.value).toBe(true);
  }
  vi.advanceTimersByTime(600);
  expect(over.value).toBe(false);
  expect(seen).toEqual([true, false]);
});
it('goes at once when told to', () => {
  const target = fleeting<string | null>(null);
  target.value = 'here';
  target.value = null;
  expect(target.value).toBeNull();
  vi.advanceTimersByTime(1000);
  expect(target.value).toBeNull();
});
