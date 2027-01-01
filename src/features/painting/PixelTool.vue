<script setup lang="ts">
/** What lies on the picture while an area is selected or a brush is in use. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import type { How } from './area';
import type { BrushTool } from './brush';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, ui, area, brush } = sdk;
const root = ref<HTMLElement>();
const zoom = computed(() => {
  sdk.watchDocument();
  return engine.scene.getZoomLevel();
});
const tool = computed(() => sdk.pointerTool);
const brushing = computed(() => !['box', 'oval', 'lasso', 'wand'].includes(tool.value));
const size = computed(() => brush.settings.size * zoom.value);
const pointer = ref<[number, number] | null>(null);
const drawing = ref('');
const from = computed(() => ui.getGlobalStateValue<[number, number] | null>('brush.source', null));
const point = (e: PointerEvent): [number, number] => {
  const r = root.value!.getBoundingClientRect();
  return [(e.clientX - r.left) / zoom.value, (e.clientY - r.top) / zoom.value];
};
const fail = (e: unknown): void => report(sdk, e);

function follow(e: PointerEvent, move: (e: PointerEvent) => void, done: () => void): void {
  const el = root.value!;
  el.setPointerCapture(e.pointerId);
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
function down(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  root.value!.focus({ preventScroll: true });
  if (brushing.value) {
    paint(e);
  } else {
    select(e);
  }
}
function paint(e: PointerEvent): void {
  if (tool.value === 'clone' && e.altKey) {
    brush.setSource(point(e));
    return;
  }
  const stroke = brush.stroke(tool.value as BrushTool);
  stroke.add(point(e));
  follow(
    e,
    (n) => {
      for (const c of n.getCoalescedEvents?.() ?? [n]) {
        stroke.add(point(c));
      }
    },
    () => void stroke.end().catch(fail),
  );
}
function select(e: PointerEvent): void {
  const how: How = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'new';
  const a = point(e);
  if (tool.value === 'wand') {
    const { tolerance, joined } = wand.value;
    area.like(...a, tolerance, joined, how).catch(fail);
    return;
  }
  const points = [a];
  let shape = '';
  const oval = tool.value === 'oval';
  follow(
    e,
    (n) => {
      const b = point(n);
      if (tool.value === 'lasso') {
        points.push(b);
        shape = `M${points.map((p) => p.join(' ')).join('L')}Z`;
      } else {
        let [w, h] = [b[0] - a[0], b[1] - a[1]];
        // Shift makes it even, unless it was held from the start, to add.
        if (n.shiftKey && how === 'new') {
          const side = Math.max(Math.abs(w), Math.abs(h));
          [w, h] = [Math.sign(w || 1) * side, Math.sign(h || 1) * side];
        }
        const [x, y] = [Math.min(a[0], a[0] + w), Math.min(a[1], a[1] + h)];
        [w, h] = [Math.abs(w), Math.abs(h)];
        shape = oval
          ? `M${x} ${y + h / 2}a${w / 2} ${h / 2} 0 1 0 ${w} 0a${w / 2} ${h / 2} 0 1 0 ${-w} 0Z`
          : `M${x} ${y}h${w}v${h}h${-w}Z`;
      }
      drawing.value = shape;
    },
    () => {
      drawing.value = '';
      const box = shape && Math.max(...extent(shape, points, a)) * zoom.value > 3;
      if (box) {
        area.draw((g) => g.fill(new Path2D(shape)), how);
      } else if (how === 'new') {
        area.clear();
      }
    },
  );
}
/** How far a shape reaches, to tell a drag from a click. */
function extent(shape: string, points: [number, number][], a: [number, number]): [number, number] {
  if (points.length > 1) {
    return [
      Math.max(...points.map((p) => Math.abs(p[0] - a[0]))),
      Math.max(...points.map((p) => Math.abs(p[1] - a[1]))),
    ];
  }
  const [, w, h] = /[ha](-?[\d.]+)[ v](-?[\d.]+)/.exec(shape) ?? [];
  return [Math.abs(Number(w)), Math.abs(Number(h))];
}
const wand = computed(() => ui.getGlobalStateValue('wand', { tolerance: 32, joined: true }));
const host = computed(() => sdk.root!.shadowRoot!.querySelector<HTMLElement>('.canvas')!);

// A lasso may well begin outside of the picture.
const outside = (e: PointerEvent): void => {
  if (e.target === viewport) {
    down(e);
  }
};
let viewport: HTMLElement | null = null;
onMounted(() => {
  viewport = host.value.querySelector('.viewport');
  viewport?.addEventListener('pointerdown', outside);
});
onBeforeUnmount(() => viewport?.removeEventListener('pointerdown', outside));
</script>

<template>
  <div
    ref="root"
    class="pixel-tool"
    :class="{ brushing }"
    tabindex="-1"
    @pointerdown="down"
    @dblclick.stop
    @pointermove="pointer = point($event)"
    @pointerleave="pointer = null"
  >
    <svg v-if="drawing" class="ants">
      <g :transform="`scale(${zoom})`">
        <path :d="drawing" />
        <path :d="drawing" />
      </g>
    </svg>
    <span
      v-if="brushing && pointer"
      class="brush-tip"
      :style="{
        width: `${size}px`,
        height: `${size}px`,
        left: `${pointer[0] * zoom - size / 2}px`,
        top: `${pointer[1] * zoom - size / 2}px`,
      }"
    />
    <span
      v-if="tool === 'clone' && from"
      class="brush-source"
      :style="{ left: `${from[0] * zoom}px`, top: `${from[1] * zoom}px` }"
    />
  </div>
</template>
