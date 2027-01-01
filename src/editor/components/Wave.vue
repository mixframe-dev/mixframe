<script setup lang="ts">
/** A waveform of any stretch of a file, from the whole of it down to single samples. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Wave } from '../../media/audio/waveform';
import type { Mixframe } from '../sdk';
const props = defineProps<{ sdk: Mixframe; uri: string; length: number; from: number; to: number }>();
const canvas = ref<HTMLCanvasElement>();
const state = ref<'reading' | 'ready' | 'silent'>('reading');
const { runtime } = props.sdk.engine;
const holder = props.sdk as unknown as { waves?: Map<string, Wave> };
const kept = (holder.waves ??= new Map());
let whole: Wave | null = null;
let close: Wave | null = null;
let frame = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let big = new AbortController();
let small = new AbortController();
let observer: ResizeObserver;
const queue = (): void => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(draw);
};
async function read(): Promise<void> {
  if (!props.length) {
    return;
  }
  big.abort();
  big = new AbortController();
  close = null;
  whole = kept.get(props.uri) ?? null;
  state.value = whole ? 'ready' : 'reading';
  if (whole) {
    queue();
    return;
  }
  const run = big;
  try {
    const w = await runtime.wave(props.uri, {
      to: props.length,
      perSecond: Math.max(20, Math.min(400, 240000 / props.length)),
      signal: run.signal,
      onPart: (p) => {
        if (run === big) {
          whole = p;
          state.value = 'ready';
          queue();
        }
      },
    });
    if (run !== big) {
      return;
    }
    whole = w;
    if (w.channels.length) {
      kept.set(props.uri, w);
    }
    state.value = w.channels.length ? 'ready' : 'silent';
    queue();
  } catch (e) {
    if (run === big && !run.signal.aborted) {
      state.value = 'silent';
      console.warn('The sound could not be read', e);
    }
  }
}
/** Closer than the overview can show: read just this part again, finely. */
function sharpen(): void {
  clearTimeout(timer);
  const el = canvas.value;
  if (!el || !whole || state.value !== 'ready') {
    return;
  }
  const span = props.to - props.from;
  const want = (el.clientWidth / span) * (devicePixelRatio || 1);
  if (want <= whole.perSecond * 1.2) {
    return;
  }
  if (
    close &&
    close.perSecond >= want * 0.6 &&
    close.perSecond <= want * 8 &&
    close.from <= props.from + 1e-9 &&
    close.from + close.channels[0]!.low.length / close.perSecond >= Math.min(props.length, props.to) - 1e-9
  ) {
    return;
  }
  timer = setTimeout(async () => {
    small.abort();
    small = new AbortController();
    const run = small;
    const from = Math.max(0, props.from - span);
    const to = Math.min(props.length, props.to + span);
    try {
      const w = await runtime.wave(props.uri, {
        from,
        to,
        perSecond: Math.min(48000, want * 1.5),
        signal: run.signal,
      });
      if (run === small && w.channels.length) {
        close = w;
        queue();
      }
    } catch (e) {
      if (!run.signal.aborted) {
        console.warn('The sound could not be read', e);
      }
    }
  }, 50);
}
function draw(): void {
  const el = canvas.value;
  if (!el) {
    return;
  }
  const w = el.clientWidth;
  const h = el.clientHeight;
  const ratio = devicePixelRatio || 1;
  if (!w || !h) {
    return;
  }
  const W = Math.round(w * ratio);
  const H = Math.round(h * ratio);
  if (el.width !== W || el.height !== H) {
    el.width = W;
    el.height = H;
  }
  const g = el.getContext('2d')!;
  const per = (props.to - props.from) / W;
  const style = getComputedStyle(el);
  g.clearRect(0, 0, W, H);
  if (!whole?.channels.length) {
    return;
  }
  const lanes = whole.channels.length;
  const tall = H / lanes;
  const amp = tall / 2 - 3 * ratio;
  const covers =
    close !== null &&
    close.from <= props.from + per &&
    close.from + close.channels[0]!.low.length / close.perSecond >= Math.min(props.length, props.to) - per &&
    close.perSecond > whole.perSecond;
  const use = covers ? close! : whole;
  for (let c = 0; c < lanes; c++) {
    const { low, high } = use.channels[c] ?? use.channels[0]!;
    const mid = tall * c + tall / 2;
    g.fillStyle = style.getPropertyValue('--line');
    for (const v of [0, 0.5, -0.5]) {
      g.fillRect(0, Math.round(mid - v * amp), W, 1);
    }
    if (c) {
      g.fillRect(0, Math.round(tall * c), W, ratio);
    }
    g.fillStyle = style.color;
    let top = NaN;
    let bottom = NaN;
    for (let x = 0; x < W; x++) {
      const a = (props.from + x * per - use.from) * use.perSecond;
      const i = Math.max(0, Math.floor(a));
      const j = Math.max(i + 1, Math.ceil(a + per * use.perSecond));
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = i; k < j && k < low.length; k++) {
        if (low[k]! < lo) {
          lo = low[k]!;
        }
        if (high[k]! > hi) {
          hi = high[k]!;
        }
      }
      if (lo > hi) {
        top = bottom = NaN;
        continue;
      }
      let y0 = mid - Math.min(1, hi) * amp;
      let y1 = mid - Math.max(-1, lo) * amp;
      // Joined to the column before, so a close-up reads as a line.
      const s = y0;
      const e = y1;
      if (y0 > bottom) {
        y0 = bottom;
      }
      if (y1 < top) {
        y1 = top;
      }
      top = s;
      bottom = e;
      g.fillRect(x, y0, 1, Math.max(ratio, y1 - y0));
    }
  }
}
onMounted(() => {
  observer = new ResizeObserver(() => {
    queue();
    sharpen();
  });
  observer.observe(canvas.value!);
  void read();
});
watch(
  () => [props.uri, props.length],
  () => void read(),
);
watch(
  () => [props.from, props.to, state.value],
  () => {
    queue();
    sharpen();
  },
);
onBeforeUnmount(() => {
  observer.disconnect();
  big.abort();
  small.abort();
  clearTimeout(timer);
  cancelAnimationFrame(frame);
});
defineExpose({ detail: () => (close ? close.perSecond : (whole?.perSecond ?? 0)) });
</script>
<template>
  <div class="wave">
    <canvas ref="canvas" aria-hidden="true" /><span v-if="state !== 'ready'">{{
      sdk.i18n.translate(state === 'reading' ? 'Reading the sound…' : 'No sound in this file')
    }}</span>
  </div>
</template>
