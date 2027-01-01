<script setup lang="ts">
/** Tone curves per channel, and hue curves. Click to add a point, double-click to remove it. */
import { computed, ref } from 'vue';
import { type CurvePoint, sampleCurve } from '../../scene/effects/color';
import type { Mixframe } from '../../editor/sdk';
const { sdk, id } = defineProps<{ sdk: Mixframe; id: number }>();
const TABS = [
  ['master', 'RGB', '#e8eaee'],
  ['red', 'R', '#ff6b6b'],
  ['green', 'G', '#5fd38a'],
  ['blue', 'B', '#6d9bff'],
  ['hueHue', 'Hue', ''],
  ['hueSaturation', 'Hue to saturation', ''],
  ['hueLuma', 'Hue to brightness', ''],
] as const;
const B = sdk.engine.block;
const tab = ref<(typeof TABS)[number][0]>('master');
const W = 240;
const H = 170;
const svg = ref<SVGElement>();
const hue = computed(() => tab.value.startsWith('hue'));
const prop = computed(() => `effect/color/curve/${tab.value}`);
const t = (s: string): string => sdk.i18n.translate(s);
const points = computed(() => {
  sdk.watchDocument();
  return B.getStruct(id, prop.value) as unknown as CurvePoint[];
});
const line = computed(() => {
  const s = sampleCurve(points.value, 97, hue.value);
  return [...s]
    .map((y, i) => `${i ? 'L' : 'M'}${((i / 96) * W).toFixed(1)} ${((1 - y) * H).toFixed(1)}`)
    .join('');
});
const put = (p: CurvePoint[]): void =>
  B.setStruct(
    id,
    prop.value,
    p.map((q) => ({ x: Math.min(1, Math.max(0, q.x)), y: Math.min(1, Math.max(0, q.y)) })) as never,
  );
const spot = (e: PointerEvent): CurvePoint => {
  const r = svg.value!.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height };
};
let tapped = { i: -1, at: 0 };
function down(e: PointerEvent, index?: number): void {
  if (e.button !== 0) {
    return;
  }
  const again = index !== undefined && tapped.i === index && e.timeStamp - tapped.at < 350;
  tapped = { i: index ?? -1, at: again ? 0 : e.timeStamp };
  if (again) {
    remove(index);
    return;
  }
  let list = points.value;
  let i = index ?? -1;
  if (i < 0) {
    const p = spot(e);
    if (list.length >= 16) {
      return;
    }
    if (hue.value) {
      p.y = list.length ? sampleCurve(list, 257, true)[Math.round(p.x * 256)]! : 0.5;
    }
    list = [...list, p].sort((a, b) => a.x - b.x);
    i = list.indexOf(p);
    put(list);
  }
  const el = svg.value!;
  const lo = i ? list[i - 1]!.x + 0.01 : 0;
  const hi = i < list.length - 1 ? list[i + 1]!.x - 0.01 : 1;
  const end = !hue.value && (i === 0 || i === list.length - 1);
  el.setPointerCapture(e.pointerId);
  const move = (n: PointerEvent): void => {
    const p = spot(n);
    put(
      list.map((q, j) =>
        j === i
          ? {
              x:
                end && list.length > 2 && (i === 0 ? p.x < 0.03 : p.x > 0.97)
                  ? i === 0
                    ? 0
                    : 1
                  : Math.min(hi, Math.max(lo, p.x)),
              y: p.y,
            }
          : q,
      ),
    );
  };
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      sdk.engine.editor.addUndoStep();
    },
    { once: true },
  );
}
function remove(i: number): void {
  if (!hue.value && points.value.length <= 2) {
    return;
  }
  put(points.value.filter((_, j) => j !== i));
  sdk.engine.editor.addUndoStep();
}
function reset(): void {
  put(
    hue.value
      ? []
      : [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
  );
  sdk.engine.editor.addUndoStep();
}
const SHORT: Record<string, string> = { hueHue: 'H', hueSaturation: 'S', hueLuma: 'L' };
</script>
<template>
  <div class="tone">
    <div class="picks" role="tablist">
      <button
        v-for="[k, label, color] in TABS"
        :key="k"
        type="button"
        role="tab"
        :data-id="k"
        :aria-selected="tab === k"
        :title="t(label)"
        :aria-label="t(label)"
        :class="{ rainbow: !color }"
        @click="tab = k"
      >
        <i :style="color ? { background: color } : {}" />{{ color ? label : SHORT[k] }}</button
      ><button type="button" @click="reset">{{ t('Reset') }}</button>
    </div>
    <div class="plot">
      <svg
        ref="svg"
        :viewBox="`0 0 ${W} ${H}`"
        preserveAspectRatio="none"
        :class="{ hues: hue }"
        @pointerdown="down($event)"
      >
        <path
          class="grid"
          :d="`M${W / 4} 0V${H}M${W / 2} 0V${H}M${(W * 3) / 4} 0V${H}M0 ${H / 4}H${W}M0 ${H / 2}H${W}M0 ${(H * 3) / 4}H${W}`"
        />
        <path class="trace" :d="line" :style="{ stroke: TABS.find((x) => x[0] === tab)![2] || '#fff' }" />
      </svg>
      <b
        v-for="(p, i) in points"
        :key="i"
        :style="{ left: `${p.x * 100}%`, top: `${(1 - p.y) * H}px` }"
        @pointerdown.stop="down($event, i)"
      />
    </div>
    <i v-if="hue" class="spectrum" />
  </div>
</template>
