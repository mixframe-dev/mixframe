<script setup lang="ts">
/** The points of a shape, or of the line a text stands on, on the picture. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { invert, type Matrix, multiply } from '../../scene/document/evaluator';
import type { Point } from '../../scene/document/types';
import { addPoint, type Contour, dataOf, onPiece } from '../../scene/shapes/vector';
import { report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
const { sdk, clip, zoom } = defineProps<{ sdk: Mixframe; clip: number; zoom: number }>();
const { engine, edits: E } = sdk;
const ev = engine.runtime.evaluator;
const root = ref<SVGSVGElement>();
const chosen = ref<[number, number] | null>(null);
/** While dragging, the points as they are now; the block itself is only fitted around them at the end. */
const held = ref<Contour[] | null>(null);
const fixed = ref<Matrix | null>(null);
const now = computed(() => {
  sdk.watchDocument();
  return Math.min(ev.end(clip) - 1e-3, Math.max(ev.start(clip), sdk.clock.value));
});
const list = computed<Contour[]>(() => {
  sdk.watchDocument();
  return held.value ?? E.figures.points(clip);
});
const m = computed<Matrix>(() => {
  sdk.watchDocument();
  return fixed.value ?? multiply([zoom, 0, 0, zoom, 0, 0], ev.worldMatrix(clip, now.value));
});
const at = (q: Matrix, x: number, y: number): [number, number] => [
  q[0] * x + q[2] * y + q[4],
  q[1] * x + q[3] * y + q[5],
];
const screen = (p: Point, dx = 0, dy = 0): [number, number] => at(m.value, p.x + dx, p.y + dy);
const local = (e: { clientX: number; clientY: number }): Point => {
  const r = root.value!.getBoundingClientRect();
  const [x, y] = at(invert(m.value), e.clientX - r.left, e.clientY - r.top);
  return { x, y };
};
const d = computed(() => dataOf(list.value));
const transform = computed(() => `matrix(${m.value.join(',')})`);
const spots = computed(() =>
  list.value.flatMap((c, k) =>
    c.points.map((p, i) => ({
      k,
      i,
      round: !!(p.ox || p.oy || p.ix || p.iy),
      on: chosen.value?.[0] === k && chosen.value[1] === i,
      at: screen(p),
      a: p.ix || p.iy ? screen(p, p.ix, p.iy) : null,
      b: p.ox || p.oy ? screen(p, p.ox, p.oy) : null,
    })),
  ),
);
const put = (next: Contour[]): void => {
  try {
    E.figures.setPoints(clip, next);
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
};
const swap = (k: number, i: number, p: Point): Contour[] =>
  list.value.map((c, a) => (a === k ? { ...c, points: c.points.map((x, b) => (b === i ? p : x)) } : c));
const mirror = (h: Point, x: number, y: number): Point => {
  const l = Math.hypot(h.x, h.y) || 1;
  const s = Math.hypot(x, y);
  return { x: (-h.x / l) * s, y: (-h.y / l) * s };
};
let tapped = { k: -1, i: -1, at: 0 };
function grab(e: PointerEvent, k: number, i: number, part: 'p' | 'a' | 'b'): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  e.preventDefault();
  chosen.value = [k, i];
  const again = part === 'p' && tapped.k === k && tapped.i === i && e.timeStamp - tapped.at < 350;
  tapped = { k, i, at: again ? 0 : e.timeStamp };
  if (again) {
    corner(k, i);
    return;
  }
  const p = list.value[k]!.points[i]!;
  const from = local(e);
  const pull = part === 'p' && e.altKey;
  const el = root.value!;
  fixed.value = m.value;
  el.setPointerCapture(e.pointerId);
  const move = (n: PointerEvent): void => {
    const q = local(n);
    const dx = q.x - from.x;
    const dy = q.y - from.y;
    const h = { x: q.x - p.x, y: q.y - p.y };
    let next: Point;
    if (pull) {
      next = { ...p, ox: h.x, oy: h.y, ix: -h.x, iy: -h.y };
    } else if (part === 'p') {
      next = {
        ...p,
        x: p.x + (n.shiftKey && Math.abs(dy) > Math.abs(dx) ? 0 : dx),
        y: p.y + (n.shiftKey && Math.abs(dx) >= Math.abs(dy) ? 0 : dy),
      };
    } else if (part === 'a') {
      const o = !n.altKey && (p.ox || p.oy) ? mirror(h, p.ox ?? 0, p.oy ?? 0) : null;
      next = { ...p, ix: h.x, iy: h.y, ...(o ? { ox: o.x, oy: o.y } : {}) };
    } else {
      const o = !n.altKey && (p.ix || p.iy) ? mirror(h, p.ix ?? 0, p.iy ?? 0) : null;
      next = { ...p, ox: h.x, oy: h.y, ...(o ? { ix: o.x, iy: o.y } : {}) };
    }
    held.value = swap(k, i, next);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      const done = held.value;
      held.value = null;
      fixed.value = null;
      if (done) {
        put(done);
      }
    },
    { once: true },
  );
}
/** Double-click: a corner becomes round, a round point a corner. */
function corner(k: number, i: number): void {
  const { points: l, closed } = list.value[k]!;
  const p = l[i]!;
  const a = l[i - 1] ?? (closed ? l[l.length - 1]! : p);
  const b = l[i + 1] ?? (closed ? l[0]! : p);
  const dx = (b.x - a.x) / 6;
  const dy = (b.y - a.y) / 6;
  put(
    swap(
      k,
      i,
      p.ix || p.iy || p.ox || p.oy
        ? { x: p.x, y: p.y }
        : { x: p.x, y: p.y, ix: -dx, iy: -dy, ox: dx, oy: dy },
    ),
  );
}
function split(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  const q = local(e);
  let best = { d: Infinity, k: 0, i: 0, t: 0 };
  list.value.forEach((c, k) =>
    c.points.forEach((_, i) => {
      if (i === c.points.length - 1 && !c.closed) {
        return;
      }
      for (let s = 1; s < 40; s++) {
        const p = onPiece(c.points, i, s / 40);
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < best.d) {
          best = { d, k, i, t: s / 40 };
        }
      }
    }),
  );
  put(list.value.map((c, k) => (k === best.k ? addPoint(c, best.i, best.t) : c)));
  chosen.value = [best.k, best.i + 1];
}
const close = (): void => sdk.ui.setGlobalStateValue('nle.path', null);
function key(e: KeyboardEvent): void {
  if (/^(input|textarea|select)$/i.test((e.composedPath()[0] as HTMLElement).tagName ?? '')) {
    return;
  }
  if (e.key === 'Escape' || e.key === 'Enter') {
    e.stopPropagation();
    e.preventDefault();
    close();
  } else if ((e.key === 'Backspace' || e.key === 'Delete') && chosen.value) {
    e.stopPropagation();
    e.preventDefault();
    const [k, i] = chosen.value;
    const c = list.value[k];
    if (!c) {
      return;
    }
    const least = c.closed ? 3 : 2;
    const next =
      c.points.length > least
        ? list.value.map((x, a) => (a === k ? { ...x, points: x.points.filter((_, b) => b !== i) } : x))
        : list.value.filter((_, a) => a !== k);
    chosen.value = null;
    if (next.length) {
      put(next);
    }
  }
}
onMounted(() => window.addEventListener('keydown', key, true));
onBeforeUnmount(() => window.removeEventListener('keydown', key, true));
</script>
<template>
  <svg ref="root" class="mask-editor path-editor" @dblclick.stop>
    <path class="line under" :d="d" :transform="transform" />
    <path class="line" :d="d" :transform="transform" />
    <path class="catch" :d="d" :transform="transform" @pointerdown="split" />
    <template v-for="s in spots" :key="`${s.k}.${s.i}`">
      <template v-if="s.on">
        <template
          v-for="[h, part] in [
            [s.a, 'a'],
            [s.b, 'b'],
          ] as const"
          :key="part"
        >
          <template v-if="h">
            <line class="stalk" :x1="s.at[0]" :y1="s.at[1]" :x2="h[0]" :y2="h[1]" />
            <circle
              class="grip"
              :cx="h[0]"
              :cy="h[1]"
              r="4.500"
              @pointerdown="grab($event, s.k, s.i, part)"
            />
          </template>
        </template>
      </template>
      <rect
        class="point"
        :class="{ on: s.on }"
        :x="s.at[0] - 5"
        :y="s.at[1] - 5"
        width="10"
        height="10"
        :rx="s.round ? 5 : 2"
        @pointerdown="grab($event, s.k, s.i, 'p')"
      />
    </template>
  </svg>
</template>
