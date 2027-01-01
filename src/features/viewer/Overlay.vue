<script setup lang="ts">
/** Margins, grids, rulers and guides over the picture of a viewer. */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { GuideViewer } from '../../scene/canvas/guides';
import { overlay, overlaysOf, stepFor } from './overlays';
import type { Mixframe } from '../../editor/sdk';
const { sdk, viewer, target, width, height } = defineProps<{
  sdk: Mixframe;
  viewer: GuideViewer;
  /** The picture. */
  target?: HTMLElement;
  /** Its size in pixels of its own. */
  width: number;
  height: number;
}>();
const { ui, edits: E } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const at = ref({ x: 0, y: 0, w: 0, h: 0, W: 0, H: 0 });
const on = computed(() => overlaysOf(sdk, viewer));
const has = (id: string): boolean => (on.value as string[]).includes(id);
const locked = computed(() => ui.getGlobalStateValue('nle.guides.locked', false));
const lines = computed(() => {
  sdk.watchDocument();
  return E.guides.get(viewer);
});
const columns = computed(() => ui.getGlobalStateValue('nle.grid', 12));
function measure(): void {
  const a = root.value?.getBoundingClientRect();
  const b = target?.getBoundingClientRect();
  if (a && b && b.width) {
    at.value = { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height, W: a.width, H: a.height };
  }
}
let seen: ResizeObserver | undefined;
const follow = (): void => {
  seen?.disconnect();
  seen = new ResizeObserver(measure);
  if (root.value) {
    seen.observe(root.value);
  }
  if (target) {
    seen.observe(target);
  }
  measure();
};
onMounted(() => {
  follow();
  root.value!.parentElement!.addEventListener('scroll', measure, { capture: true, passive: true });
});
watch(() => target, follow, { flush: 'post' });
watch([() => width, () => height, on], () => requestAnimationFrame(measure), { flush: 'post' });
onBeforeUnmount(() => {
  seen?.disconnect();
  root.value?.parentElement?.removeEventListener('scroll', measure, { capture: true });
});
const k = computed(() => at.value.w / (width || 1));
/** Thin lines sit on whole pixels, or they blur. */
const px = (n: number): number => Math.round(n) + 0.5;
const path = computed(() => {
  const { x, y, w, h } = at.value;
  const v = (f: number): string => `M${px(x + f * w)} ${y}V${y + h}`;
  const a = (f: number): string => `M${x} ${px(y + f * h)}H${x + w}`;
  const box = (m: number): string =>
    `M${px(x + w * m)} ${px(y + h * m)}H${px(x + w * (1 - m))}V${px(y + h * (1 - m))}H${px(x + w * m)}Z`;
  const out: Record<string, string> = {};
  if (has('grid')) {
    const n = columns.value;
    const cell = width / n / height;
    const rows = Math.floor(1 / cell / 2 + 1e-6);
    let d = '';
    for (let i = 1; i < n; i++) {
      d += v(i / n);
    }
    d += n % 2 ? '' : '';
    for (let i = -rows; i <= rows; i++) {
      const f = 0.5 + i * cell;
      if (f > 0.001 && f < 0.999) {
        d += a(f);
      }
    }
    out.grid = d;
  }
  if (has('thirds')) {
    out.thirds = v(1 / 3) + v(2 / 3) + a(1 / 3) + a(2 / 3);
  }
  if (has('safe')) {
    out.safe = box(0.05) + box(0.1);
  }
  if (has('cross')) {
    const s = Math.min(w, h) * 0.06;
    const cx = px(x + w / 2);
    const cy = px(y + h / 2);
    out.cross = `M${cx - s} ${cy}H${cx + s}M${cx} ${cy - s}V${cy + s}`;
  }
  return out;
});
// --- rulers ---
const R = 18;
const ticks = computed(() => {
  if (!has('rulers') || !k.value) {
    return { x: [], y: [] };
  }
  const step = stepFor(k.value);
  const one = (from: number, room: number): { at: number; n: number }[] => {
    const l: { at: number; n: number }[] = [];
    for (let n = Math.ceil((R - from) / k.value / step) * step; from + n * k.value < room; n += step) {
      l.push({ at: Math.round(from + n * k.value), n });
    }
    return l;
  };
  return { x: one(at.value.x, at.value.W), y: one(at.value.y, at.value.H), step };
});
// --- guides ---
const held = ref<{ axis: 'x' | 'y'; index: number; f: number; off: boolean } | null>(null);
const fraction = (e: PointerEvent, axis: 'x' | 'y'): number => {
  const r = root.value!.getBoundingClientRect();
  const whole = axis === 'x' ? width : height;
  const f =
    axis === 'x'
      ? (e.clientX - r.left - at.value.x) / at.value.w
      : (e.clientY - r.top - at.value.y) / at.value.h;
  return Math.round(f * whole) / whole;
};
function grab(e: PointerEvent, axis: 'x' | 'y', index: number): void {
  if (e.button !== 0 || (index >= 0 && locked.value)) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  el.focus?.({ preventScroll: true });
  const move = (n: PointerEvent): void => {
    const f = fraction(n, axis);
    held.value = { axis, index, f: Math.min(1, Math.max(0, f)), off: f < 0 || f > 1 };
  };
  if (index >= 0) {
    move(e);
  }
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      const h = held.value;
      held.value = null;
      if (!h) {
        return;
      }
      const next = [...lines.value[axis]];
      if (h.index >= 0) {
        next.splice(h.index, 1, ...(h.off ? [] : [h.f]));
      } else if (!h.off) {
        next.push(h.f);
      }
      E.guides.set({ [axis]: next }, viewer);
      if (!h.off) {
        overlay(sdk, viewer, 'guides', true);
      }
      sdk.engine.editor.addUndoStep();
    },
    { once: true },
  );
}
function key(e: KeyboardEvent, axis: 'x' | 'y', index: number): void {
  if (locked.value) {
    return;
  }
  const next = [...lines.value[axis]];
  const whole = axis === 'x' ? width : height;
  const by = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[e.key];
  if (by) {
    next[index] = Math.min(1, Math.max(0, next[index]! + (by * (e.shiftKey ? 10 : 1)) / whole));
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    next.splice(index, 1);
  } else {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  E.guides.set({ [axis]: next }, viewer);
  sdk.engine.editor.addUndoStep();
}
const shown = computed(() =>
  has('guides') || held.value
    ? (['x', 'y'] as const).flatMap((axis) => {
        const l = has('guides') ? lines.value[axis].map((f, index) => ({ axis, index, f })) : [];
        const h = held.value;
        if (h?.axis !== axis) {
          return l;
        }
        return h.index < 0
          ? [...l, { axis, index: -1, f: h.f }]
          : l.map((g) => (g.index === h.index ? { ...g, f: h.f } : g));
      })
    : [],
);
const place = (g: { axis: 'x' | 'y'; f: number }): Record<string, string> =>
  g.axis === 'x'
    ? { left: `${Math.round(at.value.x + g.f * at.value.w)}px` }
    : { top: `${Math.round(at.value.y + g.f * at.value.h)}px` };
const where = (g: { axis: 'x' | 'y'; f: number }): number =>
  Math.round(g.f * (g.axis === 'x' ? width : height));
</script>
<template>
  <div ref="root" class="overlay" :data-viewer="viewer">
    <svg v-if="at.w" aria-hidden="true">
      <path v-for="(d, id) in path" :key="id" :d="d" :data-overlay="id" class="under" />
      <path v-for="(d, id) in path" :key="`${id}.`" :d="d" :class="`line ${id}`" />
    </svg>
    <span
      v-for="g in shown"
      :key="`${g.axis}${g.index}`"
      class="own-guide"
      :class="[
        g.axis,
        {
          locked,
          held: held?.index === g.index && held.axis === g.axis,
          off: held?.off && held.index === g.index && held.axis === g.axis,
        },
      ]"
      role="slider"
      :tabindex="locked ? -1 : 0"
      :aria-label="t(g.axis === 'x' ? 'Vertical guide' : 'Horizontal guide')"
      :aria-valuenow="where(g)"
      aria-valuemin="0"
      :aria-valuemax="g.axis === 'x' ? width : height"
      :style="place(g)"
      @pointerdown="grab($event, g.axis, g.index)"
      @click.stop
      @dblclick.stop
      @keydown="key($event, g.axis, g.index)"
      ><output v-if="held?.index === g.index && held.axis === g.axis">{{
        held.off ? t('Remove') : `${where(g)} px`
      }}</output></span
    >
    <template v-if="has('rulers')">
      <div
        class="ruled top"
        :title="t('Drag down for a guide')"
        @pointerdown="grab($event, 'y', -1)"
        @click.stop
      >
        <span v-for="x in ticks.x" :key="x.n" :style="{ left: `${x.at}px` }">{{ x.n }}</span>
      </div>
      <div
        class="ruled side"
        :title="t('Drag to the right for a guide')"
        @pointerdown="grab($event, 'x', -1)"
        @click.stop
      >
        <span v-for="y in ticks.y" :key="y.n" :style="{ top: `${y.at}px` }"
          ><i>{{ y.n }}</i></span
        >
      </div>
      <b class="ruled corner" />
    </template>
  </div>
</template>
