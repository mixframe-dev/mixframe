<script setup lang="ts">
/** A property's value over time: drag keys in time and value, and the handles to shape the ease. */
import { computed } from 'vue';
import { PRESET_CURVES } from '../../scene/document/easing';
import { EASINGS, anyDefinition } from '../../scene/document/schema';
import type { AnimationEasing, Keyframe, KeyframeEasing } from '../../scene/document/types';
import type { Mixframe } from '../sdk';

type Four = [number, number, number, number];
const props = defineProps<{
  sdk: Mixframe;
  id: number;
  property: string;
  start: number;
  duration: number;
  scale: number;
}>();
const { engine, edits: E } = props.sdk;
const B = engine.block;
const H = 132;
const PAD = 20;
const keys = computed<Keyframe[]>(() => {
  props.sdk.watchDocument();
  return B.isValid(props.id) ? B.getTimedKeyframes(props.id, props.property) : [];
});
const num = (k: Keyframe): number => (k.value as { value: number }).value;
const sample = (t: number): number =>
  (B.getAnimatedValue(props.id, props.property, t) as { value: number }).value;
let frozen: [number, number] | null = null;
const range = computed<[number, number]>(() => {
  void keys.value;
  if (frozen) {
    return frozen;
  }
  const v = [
    ...keys.value.map(num),
    ...Array.from({ length: 60 }, (_, i) => sample((i / 59) * props.duration)),
  ];
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const m = hi - lo || Math.abs(hi) || 1;
  return [lo - (hi === lo ? m / 2 : 0), hi + (hi === lo ? m / 2 : 0)];
});
const X = (t: number): number => (props.start + t) * props.scale;
const Y = (v: number): number =>
  H - PAD - ((v - range.value[0]) / (range.value[1] - range.value[0])) * (H - PAD * 2);
const path = computed(() => {
  if (!keys.value.length) {
    return '';
  }
  const n = Math.min(400, Math.max(40, Math.round((props.duration * props.scale) / 3)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * props.duration;
    return `${i ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(sample(t)).toFixed(1)}`;
  }).join('');
});
const controls = (e: KeyframeEasing | undefined): Four | null =>
  !e
    ? [0, 0, 1, 1]
    : e.type === 'Bezier'
      ? [e.out.x, e.out.y, e.in.x, e.in.y]
      : e.type === 'Preset'
        ? ((PRESET_CURVES as unknown as Record<string, Four>)[e.preset] ?? null)
        : null;
const segments = computed(() =>
  keys.value.slice(0, -1).flatMap((k, i) => {
    const n = keys.value[i + 1]!;
    const c = controls(k.easing);
    const dt = n.time - k.time;
    const dv = num(n) - num(k);
    return c && dv !== 0
      ? [
          {
            i,
            ax: X(k.time),
            ay: Y(num(k)),
            bx: X(n.time),
            by: Y(num(n)),
            px: X(k.time + c[0] * dt),
            py: Y(num(k) + c[1] * dv),
            qx: X(k.time + c[2] * dt),
            qy: Y(num(k) + c[3] * dv),
          },
        ]
      : [];
  }),
);
function track(e: PointerEvent, move: (dx: number, dy: number) => void): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  const el = e.currentTarget as SVGElement;
  el.setPointerCapture(e.pointerId);
  // Hold the vertical scale still while dragging, or the curve would run from the pointer.
  frozen = range.value;
  const on = (n: PointerEvent): void => move(n.clientX - e.clientX, n.clientY - e.clientY);
  el.addEventListener('pointermove', on);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', on);
      frozen = null;
      engine.editor.addUndoStep();
      props.sdk.invalidate();
    },
    { once: true },
  );
}
const perPixel = (): number => (range.value[1] - range.value[0]) / (H - PAD * 2);
function moveKey(e: PointerEvent, i: number): void {
  const all = keys.value;
  const k = all[i]!;
  const unit = perPixel();
  const lo = all[i - 1] ? all[i - 1]!.time + 0.005 : 0;
  const hi = all[i + 1] ? all[i + 1]!.time - 0.005 : props.duration;
  const d = anyDefinition(props.property);
  track(e, (dx, dy) =>
    B.setTimedKeyframes(
      props.id,
      props.property,
      all.map((x, j) =>
        j === i
          ? {
              ...x,
              time: Math.min(hi, Math.max(lo, k.time + dx / props.scale)),
              value: {
                type: 'Float',
                value: Math.min(d?.max ?? Infinity, Math.max(d?.min ?? -Infinity, num(k) - dy * unit)),
              },
            }
          : x,
      ),
    ),
  );
}
function moveHandle(e: PointerEvent, i: number, o: 0 | 2): void {
  const a = keys.value[i]!;
  const b = keys.value[i + 1]!;
  const c = controls(a.easing)!;
  const unit = perPixel();
  const dv = num(b) - num(a);
  const dt = b.time - a.time;
  track(e, (dx, dy) => {
    const n = [...c] as Four;
    n[o] = Math.min(1, Math.max(0, c[o] + dx / props.scale / dt));
    n[o + 1] = c[(o + 1) as 1] - (dy * unit) / dv;
    E.setEasing(props.id, props.property, i, {
      type: 'Bezier',
      out: { x: n[0], y: n[1] },
      in: { x: n[2], y: n[3] },
    });
  });
}
function ease(i: number, v: string): void {
  E.setEasing(
    props.id,
    props.property,
    i,
    v === 'Hold' ? { type: 'Hold' } : { type: 'Preset', preset: v as AnimationEasing },
  );
  engine.editor.addUndoStep();
}
const nameOf = (e: KeyframeEasing | undefined): string =>
  !e ? 'Linear' : e.type === 'Preset' ? e.preset : e.type === 'Hold' ? 'Hold' : 'Custom';
const words = (s: string): string =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
</script>
<template>
  <div class="curve" :style="{ height: `${H}px` }">
    <svg :height="H" width="100%">
      <rect :x="X(0)" y="0" :width="duration * scale" :height="H" class="field" />
      <path :d="path" class="line" />
      <g v-for="s in segments" :key="s.i">
        <line :x1="s.ax" :y1="s.ay" :x2="s.px" :y2="s.py" />
        <line :x1="s.bx" :y1="s.by" :x2="s.qx" :y2="s.qy" />
        <circle
          :cx="s.px"
          :cy="s.py"
          r="4.5"
          class="grab"
          data-handle="out"
          @pointerdown="moveHandle($event, s.i, 0)"
        />
        <circle
          :cx="s.qx"
          :cy="s.qy"
          r="4.5"
          class="grab"
          data-handle="in"
          @pointerdown="moveHandle($event, s.i, 2)"
        />
      </g>
      <rect
        v-for="(k, i) in keys"
        :key="i"
        :x="X(k.time) - 5"
        :y="Y(num(k)) - 5"
        width="10"
        height="10"
        :transform="`rotate(45 ${X(k.time)} ${Y(num(k))})`"
        class="point"
        @pointerdown="moveKey($event, i)"
      />
    </svg>
    <select
      v-for="(k, i) in keys.slice(0, -1)"
      v-show="(keys[i + 1]!.time - k.time) * scale > 90"
      :key="`e${i}`"
      :value="nameOf(k.easing)"
      :aria-label="sdk.i18n.translate('Easing')"
      :style="{ left: `${X((k.time + keys[i + 1]!.time) / 2)}px` }"
      @pointerdown.stop
      @keydown.stop
      @change="ease(i, ($event.target as HTMLSelectElement).value)"
    >
      <option v-if="nameOf(k.easing) === 'Custom'" value="Custom">{{ sdk.i18n.translate('Custom') }}</option>
      <option v-for="o in [...EASINGS, 'Hold']" :key="o" :value="o">
        {{ sdk.i18n.translate(words(o)) }}
      </option>
    </select>
  </div>
</template>
