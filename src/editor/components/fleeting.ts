/** What lights up while something is dragged over it. */
import { customRef, type Ref } from 'vue';

/**
 * A value that goes back to `rest` by itself unless it keeps being set.
 *
 * Browsers don't always say that a drag has left: not when it leaves over a child element, in one quick move, or by Escape.
 * They do send `dragover` for as long as it is there, even when it is still: every 50 ms, or 350 ms in Firefox.
 */
export function fleeting<T>(rest: T, after = 600): Ref<T> {
  let value = rest;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return customRef((track, trigger) => {
    const put = (v: T): void => {
      if (v !== value) {
        value = v;
        trigger();
      }
    };
    return {
      get: () => {
        track();
        return value;
      },
      set: (v) => {
        clearTimeout(timer);
        if (v !== rest) {
          timer = setTimeout(() => put(rest), after);
        }
        put(v);
      },
    };
  });
}
