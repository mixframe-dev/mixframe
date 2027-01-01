<script setup lang="ts">
/** A color wheel: drag the dot toward a color, the bar for brightness, double-click to reset. */
import { computed } from 'vue';
import type { Mixframe } from '../sdk';
const { sdk, id, name, label } = defineProps<{ sdk: Mixframe; id: number; name: string; label: string }>();
const E = sdk.edits;
const at = (k: string): string => `effect/color/${name}/${k}`;
const v = computed(() => {
  sdk.watchDocument();
  void sdk.clock.value;
  return {
    x: E.get<number>(id, at('x')),
    y: E.get<number>(id, at('y')),
    level: E.get<number>(id, at('level')),
  };
});
// Values keep red on the +x axis. On screen red sits where a vectorscope puts it, so wheel and scope agree.
const C = Math.cos((105 * Math.PI) / 180);
const S = Math.sin((105 * Math.PI) / 180);
const dot = computed(() => ({ x: v.value.x * C - v.value.y * S, y: v.value.x * S + v.value.y * C }));
const done = (): void => sdk.engine.editor.addUndoStep();
function drag(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect().width / 2;
  const from = v.value;
  el.setPointerCapture(e.pointerId);
  // Relative and geared down, so a small move stays small.
  const move = (n: PointerEvent): void => {
    const gear = n.shiftKey ? 1 : 0.4;
    const dx = ((n.clientX - e.clientX) / r) * gear;
    const dy = (-(n.clientY - e.clientY) / r) * gear;
    let x = from.x + dx * C + dy * S;
    let y = from.y - dx * S + dy * C;
    const d = Math.hypot(x, y);
    if (d > 1) {
      x /= d;
      y /= d;
    }
    E.set(id, at('x'), x);
    E.set(id, at('y'), y);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      done();
    },
    { once: true },
  );
}
const reset = (): void => {
  for (const k of ['x', 'y', 'level']) {
    E.set(id, at(k), 0);
  }
  done();
};
const keyed = computed(() => {
  sdk.watchDocument();
  void sdk.clock.value;
  return E.keyAtPlayhead(id, at('x'));
});
const key = (): void => {
  for (const k of ['x', 'y', 'level']) {
    E.toggleKey(id, at(k));
  }
  done();
};
</script>
<template>
  <div class="wheel" :data-id="name">
    <span>{{ sdk.i18n.translate(label) }}</span>
    <div
      class="disc"
      role="img"
      :aria-label="`${label} ${v.x.toFixed(2)}, ${v.y.toFixed(2)}`"
      @pointerdown="drag"
      @dblclick="reset"
    >
      <i :style="{ left: `${50 + dot.x * 50}%`, top: `${50 - dot.y * 50}%` }" />
    </div>
    <input
      type="range"
      min="-1"
      max="1"
      step="0.01"
      :value="v.level"
      :aria-label="`${label} level`"
      :style="{ '--at': `${(v.level + 1) * 50}%`, '--zero': '50%' }"
      @input="E.set(id, at('level'), Number(($event.target as HTMLInputElement).value))"
      @change="done"
      @dblclick="reset"
    />
    <button
      type="button"
      class="button plain bare"
      :class="{ active: E.animated(id, at('x')) }"
      :aria-label="sdk.i18n.translate(keyed ? 'Remove keyframe' : 'Add keyframe')"
      @click="key"
    >
      <svg
        class="icon"
        viewBox="0 0 24 24"
        :fill="keyed ? 'currentColor' : 'none'"
        stroke="currentColor"
        stroke-width="1.6"
      >
        <path d="M12 5l7 7-7 7-7-7z" />
      </svg>
    </button>
  </div>
</template>
