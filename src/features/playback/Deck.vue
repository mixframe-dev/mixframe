<script setup lang="ts">
/** A ruler to scrub, with marks, markers and zoom: the same under the source, the record side and in Effect Controls. */
import { computed, ref, watch } from 'vue';
import { colorOfMarker } from '../../scene/timeline/markers';
import { editMarker, markerDrag, markerMenu } from '../timeline/marks';
import type { Mixframe } from '../../editor/sdk';
import Timecode from '../../editor/components/Timecode.vue';
import Wave from '../../editor/components/Wave.vue';
import Zoomer from '../../editor/components/Zoomer.vue';
const {
  sdk,
  length,
  now,
  from = null,
  to = null,
  playing = false,
  uri = null,
  wave = false,
  tall = false,
  plain = false,
  fps,
  start = 0,
  whole,
} = defineProps<{
  sdk: Mixframe;
  length: number;
  now: number;
  from?: number | null;
  to?: number | null;
  playing?: boolean;
  /** The file whose sound and markers these are. Without one, the open sequence. */
  uri?: string | null;
  wave?: boolean;
  tall?: boolean;
  /** Only the ruler. */
  plain?: boolean;
  fps: number;
  start?: number;
  /** Shown at the right instead of the marked length. */
  whole?: number;
}>();
const emit = defineEmits<{ go: [number]; from: [number]; to: [number]; settled: [] }>();
const view = defineModel<{ from: number; to: number }>('view', { default: () => ({ from: 0, to: 1 }) });
const t = (s: string): string => sdk.i18n.translate(s);
const LEAST = 0.02;
const deck = ref<HTMLElement>();
const begin = computed(() => from ?? 0);
const end = computed(() => to ?? length);
const zoomed = computed(() => view.value.to - view.value.from < length * 0.999);
function look(a: number, span: number): void {
  const w = Math.min(length || 1, Math.max(LEAST, span));
  const b = Math.min(Math.max(0, a), (length || 1) - w);
  view.value = { from: b, to: b + w };
}
const spanOf = (): number => view.value.to - view.value.from;
/** Keeps the moment under `at` where it is. */
const zoom = (
  by: number,
  at = now >= view.value.from && now <= view.value.to ? now : (view.value.from + view.value.to) / 2,
): void => {
  const span = Math.min(length, Math.max(LEAST, spanOf() / by));
  look(at - ((at - view.value.from) / spanOf()) * span, span);
};
// Showing everything goes on showing everything when the length changes.
watch(
  () => length,
  (is, was) => {
    if (was === undefined || !was || spanOf() >= was * 0.999) {
      look(0, is);
    } else {
      look(view.value.from, spanOf());
    }
  },
  { immediate: true },
);
let holding = false;
// Playing and stepping turn the page, as on the timeline.
watch(
  () => now,
  (s) => {
    if (!holding && (s < view.value.from - 1e-6 || s > view.value.to + 1e-6)) {
      look(playing ? s : s - spanOf() / 2, spanOf());
    }
  },
);
const timeAt = (e: { clientX: number }): number => {
  const r = deck.value!.getBoundingClientRect();
  return Math.min(length, Math.max(0, view.value.from + ((e.clientX - r.left) / r.width) * spanOf()));
};
function wheel(e: WheelEvent): void {
  e.preventDefault();
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    look(view.value.from + ((e.deltaX || e.deltaY) / deck.value!.clientWidth) * spanOf(), spanOf());
  } else {
    zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.003)), timeAt(e));
  }
}
let pinch: { gap: number; span: number; time: number } | null = null;
function touch(e: TouchEvent): void {
  if (e.touches.length !== 2) {
    pinch = null;
    return;
  }
  e.preventDefault();
  const [a, b] = [e.touches[0]!, e.touches[1]!];
  const gap = Math.abs(a.clientX - b.clientX) || 1;
  const mid = { clientX: (a.clientX + b.clientX) / 2 };
  pinch ??= { gap, span: spanOf(), time: timeAt(mid) };
  const span = Math.min(length, Math.max(LEAST, (pinch.span * pinch.gap) / gap));
  const r = deck.value!.getBoundingClientRect();
  look(pinch.time - ((mid.clientX - r.left) / r.width) * span, span);
}
/** Follow the pointer until it lets go. At the edge of a close-up the view moves along. */
function hold(
  e: PointerEvent,
  move: (time: number, n: PointerEvent) => void,
  done?: (moved: boolean) => void,
): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  holding = true;
  let moved = false;
  const el = e.currentTarget as HTMLElement;
  const on = (n: PointerEvent): void => {
    if (pinch || (!moved && Math.abs(n.clientX - e.clientX) < 3)) {
      return;
    }
    moved = true;
    const r = deck.value!.getBoundingClientRect();
    const past = n.clientX > r.right ? n.clientX - r.right : n.clientX < r.left ? n.clientX - r.left : 0;
    if (past && zoomed.value) {
      look(view.value.from + (past / r.width) * spanOf() * 0.2, spanOf());
    }
    move(timeAt(n), n);
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', on);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', on);
      holding = false;
      done?.(moved);
    },
    { once: true },
  );
}
const go = (s: number): void => emit('go', s);
function scrub(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  go(timeAt(e));
  hold(e, go);
}
const pullIn = (e: PointerEvent): void =>
  hold(
    e,
    (s) => {
      const v = Math.min(s, end.value - 0.001);
      emit('from', v);
      go(v);
    },
    () => emit('settled'),
  );
const pullOut = (e: PointerEvent): void =>
  hold(
    e,
    (s) => {
      const v = Math.max(s, begin.value + 0.001);
      emit('to', v);
      go(v);
    },
    () => emit('settled'),
  );
const ticks = computed(() => {
  const span = spanOf();
  const room = Math.max(3, (deck.value?.clientWidth ?? 420) / 62);
  const step =
    [
      0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800,
      3600,
    ].find((s) => span / s <= room) ?? 7200;
  const first = Math.ceil(view.value.from / step - 1e-6);
  const n = Math.floor((view.value.to - first * step) / step + 1e-6) + 1;
  const d = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return Array.from({ length: Math.max(0, n) }, (_, i) => {
    const s = (first + i) * step;
    return { s, label: `${Math.floor(s / 60)}:${(s % 60).toFixed(d).padStart(d ? d + 3 : 2, '0')}` };
  });
});
const marks = computed(() => {
  sdk.watchDocument();
  return !plain && sdk.ui.hasFeature('markers') ? sdk.edits.markers.list(uri) : [];
});
function grab(e: PointerEvent, i: number): void {
  const s0 = marks.value[i]!.time;
  const move = markerDrag(sdk, i, uri);
  const slip = s0 - timeAt(e);
  hold(
    e,
    (s) => {
      const v = Math.min(length, Math.max(0, s + slip));
      move(v);
      go(v);
    },
    (moved) => {
      if (moved) {
        sdk.engine.editor.addUndoStep();
      } else {
        go(s0);
      }
    },
  );
}
const at = (s: number): string => `${(100 * (s - view.value.from)) / spanOf()}%`;
const wide = (s: number): string => `${(100 * s) / spanOf()}%`;
defineExpose({ zoom, all: () => look(0, length) });
</script>
<template>
  <div
    ref="deck"
    class="deck"
    :class="{ tall, waves: wave }"
    @pointerdown="scrub"
    @wheel="wheel"
    @touchstart="touch"
    @touchmove="touch"
    @touchend="pinch = null"
    @contextmenu="plain ? undefined : markerMenu(sdk, $event, { index: null, uri, time: timeAt($event) })"
  >
    <Wave v-if="wave && uri" :sdk :uri :length :from="view.from" :to="view.to" />
    <div
      class="seek"
      role="slider"
      tabindex="-1"
      :aria-label="t('Position')"
      :aria-valuenow="now"
      :aria-valuemax="length"
    >
      <span v-for="k in ticks" :key="k.s" :style="{ left: at(k.s) }">{{ k.label }}</span>
    </div>
    <i
      class="part"
      :class="{ all: from === null && to === null }"
      :style="{ left: at(begin), width: wide(end - begin) }"
    />
    <i
      v-if="from !== null"
      class="limit in"
      :style="{ left: at(begin) }"
      :title="t('Mark in')"
      @pointerdown="pullIn"
    /><i
      v-if="to !== null"
      class="limit out"
      :style="{ left: at(end) }"
      :title="t('Mark out')"
      @pointerdown="pullOut"
    />
    <b class="now" :style="{ left: at(now) }" />
    <template v-for="(m, i) in marks" :key="i"
      ><i
        v-if="m.duration"
        class="reach"
        :style="{ left: at(m.time), width: wide(m.duration), '--c': colorOfMarker(m) }" />
      <button
        type="button"
        class="marker"
        tabindex="-1"
        :style="{ left: at(m.time), '--c': colorOfMarker(m) }"
        :title="m.name"
        :data-about="m.note"
        :aria-label="m.name"
        :data-marker="i"
        @pointerdown="grab($event, i)"
        @dblclick.stop="editMarker(sdk, i, uri)"
        @contextmenu="markerMenu(sdk, $event, { index: i, uri, time: m.time })"
    /></template>
  </div>
  <div v-if="!plain" class="dial">
    <Timecode :value="now" :fps :start :label="t('Position. Click to type a time')" @set="go" />
    <Zoomer v-model:view="view" :sdk :length />
    <Timecode
      class="end"
      :value="whole ?? end - begin"
      :fps
      fixed
      :label="t(from === null && to === null ? 'Length' : 'Length between in and out')"
    />
  </div>
</template>
