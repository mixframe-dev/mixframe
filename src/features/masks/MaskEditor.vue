<script setup lang="ts">
/** Draw and adjust one mask on the picture: points, curve handles, move, size and turn. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { invert, type Matrix, multiply } from '../../scene/document/evaluator';
import { center, maskMatrix, pathData, pointsOf } from '../../scene/masks/mask';
import type { Point } from '../../scene/document/types';
import type { Mixframe } from '../../editor/sdk';
const { sdk, clip, mask, zoom } = defineProps<{ sdk: Mixframe; clip: number; mask: number; zoom: number }>();
const { engine, edits: E } = sdk;
const ev = engine.runtime.evaluator;
const root = ref<SVGSVGElement>();
const chosen = ref<number | null>(null);
const hover = ref<{ x: number; y: number } | null>(null);
const P = 'modifier/mask/path';
const k = (n: string): string => `modifier/mask/${n}`;
const live = computed(() => {
  sdk.watchDocument();
  const now = Math.min(ev.end(clip) - 1e-3, Math.max(ev.start(clip), sdk.clock.value));
  const t = now - ev.start(clip);
  const { width, height } = ev.size(clip, now);
  const points = pointsOf(ev, mask, t);
  const m = multiply(
    [zoom, 0, 0, zoom, 0, 0],
    multiply(ev.worldMatrix(clip, now), maskMatrix(ev, mask, t, width, height, points)),
  );
  return { t, width, height, points, m };
});
const drawing = computed(() => sdk.ui.getGlobalStateValue<boolean>('nle.mask.drawing', false));
const at = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
const screen = (p: Point, dx = 0, dy = 0): [number, number] =>
  at(live.value.m, (p.x + dx) * live.value.width, (p.y + dy) * live.value.height);
/** Pointer to path space, 0 to 1. */
const local = (e: { clientX: number; clientY: number }): Point => {
  const r = root.value!.getBoundingClientRect();
  const [x, y] = at(invert(live.value.m), e.clientX - r.left, e.clientY - r.top);
  return { x: x / live.value.width, y: y / live.value.height };
};
const shape = computed(() => {
  const { points, width, height, m } = live.value;
  const d = pathData(points, width, height, drawing.value);
  return { d, transform: `matrix(${m.join(',')})` };
});
const spots = computed(() =>
  live.value.points.map((p, i) => ({
    i,
    at: screen(p),
    a: p.ix || p.iy ? screen(p, p.ix, p.iy) : null,
    b: p.ox || p.oy ? screen(p, p.ox, p.oy) : null,
  })),
);
/** Changing points moves their middle, which the mask turns around. Shift the mask so nothing else jumps. */
function put(points: Point[]): void {
  const { width, height, t } = live.value;
  const before = pointsOf(ev, mask, t);
  const m0 = maskMatrix(ev, mask, t, width, height, before);
  const m1 = maskMatrix(ev, mask, t, width, height, points);
  E.set(mask, P, points as never);
  const dx = (m0[4] - m1[4]) / width;
  const dy = (m0[5] - m1[5]) / height;
  if (Math.abs(dx) + Math.abs(dy) > 1e-9) {
    E.set(mask, k('x'), E.get<number>(mask, k('x')) + dx);
    E.set(mask, k('y'), E.get<number>(mask, k('y')) + dy);
  }
}
function track(e: PointerEvent, move: (e: PointerEvent) => void, done?: () => void): void {
  e.stopPropagation();
  e.preventDefault();
  const el = root.value!;
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      done?.();
      engine.editor.addUndoStep();
    },
    { once: true },
  );
}
let tapped = { i: -1, at: 0 };
function grab(e: PointerEvent, i: number, part: 'p' | 'a' | 'b'): void {
  if (e.button !== 0) {
    return;
  }
  if (drawing.value) {
    if (i === 0 && live.value.points.length > 2) {
      finish();
    }
    e.stopPropagation();
    return;
  }
  chosen.value = i;
  // Dragging holds the pointer, which hides double-clicks from the point, so they are told apart here.
  const again = part === 'p' && tapped.i === i && e.timeStamp - tapped.at < 350;
  tapped = { i, at: again ? 0 : e.timeStamp };
  if (again) {
    e.stopPropagation();
    e.preventDefault();
    corner(i);
    return;
  }
  const list = live.value.points;
  const p = list[i]!;
  const from = local(e);
  // Holding Alt pulls handles out of a corner, or moves one side alone.
  const pull = part === 'p' && e.altKey;
  track(e, (n) => {
    const q = local(n);
    const dx = q.x - from.x;
    const dy = q.y - from.y;
    let next: Point;
    if (pull) {
      next = { ...p, ox: q.x - p.x, oy: q.y - p.y, ix: p.x - q.x, iy: p.y - q.y };
    } else if (part === 'p') {
      next = { ...p, x: p.x + dx, y: p.y + dy };
    } else {
      const h = { x: q.x - p.x, y: q.y - p.y };
      const twin = !n.altKey;
      next =
        part === 'a'
          ? { ...p, ix: h.x, iy: h.y, ...(twin && (p.ox || p.oy) ? mirror(h, p.ox!, p.oy!) : {}) }
          : { ...p, ox: h.x, oy: h.y, ...(twin && (p.ix || p.iy) ? rename(mirror(h, p.ix!, p.iy!)) : {}) };
    }
    put(list.map((x, j) => (j === i ? next : x)));
  });
}
/** The other handle keeps its length and turns to stay in line. */
const mirror = (h: Point, x: number, y: number): { ox: number; oy: number } => {
  const l = Math.hypot(h.x, h.y) || 1;
  const s = Math.hypot(x, y);
  return { ox: (-h.x / l) * s, oy: (-h.y / l) * s };
};
const rename = (v: { ox: number; oy: number }): { ix: number; iy: number } => ({ ix: v.ox, iy: v.oy });
function corner(i: number): void {
  const l = live.value.points;
  const p = l[i]!;
  const a = l[(i - 1 + l.length) % l.length]!;
  const b = l[(i + 1) % l.length]!;
  const curved = p.ix || p.iy || p.ox || p.oy;
  const dx = (b.x - a.x) / 6;
  const dy = (b.y - a.y) / 6;
  put(
    l.map((x, j) =>
      j === i ? (curved ? { x: p.x, y: p.y } : { x: p.x, y: p.y, ix: -dx, iy: -dy, ox: dx, oy: dy }) : x,
    ),
  );
  engine.editor.addUndoStep();
}
function draw(e: PointerEvent): void {
  if (e.button !== 0 || !drawing.value) {
    return;
  }
  const p = local(e);
  const list = live.value.points;
  const first = list[0];
  if (first && list.length > 2) {
    const [x, y] = screen(first);
    const r = root.value!.getBoundingClientRect();
    if (Math.hypot(e.clientX - r.left - x, e.clientY - r.top - y) < 10) {
      e.stopPropagation();
      finish();
      return;
    }
  }
  put([...list, p]);
  track(e, (n) => {
    const q = local(n);
    if (Math.hypot(q.x - p.x, q.y - p.y) * live.value.width * zoom < 4) {
      return;
    }
    put([...list, { ...p, ox: q.x - p.x, oy: q.y - p.y, ix: p.x - q.x, iy: p.y - q.y }]);
  });
}
function finish(): void {
  sdk.ui.setGlobalStateValue('nle.mask.drawing', false);
  if (live.value.points.length < 3) {
    E.masks.remove(clip, mask);
    sdk.ui.setGlobalStateValue('nle.mask', null);
  }
  engine.editor.addUndoStep();
}
/** Click the outline to add a point, drag inside to move the mask. */
function body(e: PointerEvent): void {
  if (e.button !== 0 || drawing.value) {
    return;
  }
  const from = { x: E.get<number>(mask, k('x')), y: E.get<number>(mask, k('y')) };
  const world = multiply([zoom, 0, 0, zoom, 0, 0], ev.worldMatrix(clip, sdk.clock.value));
  const inv = invert([world[0], world[1], world[2], world[3], 0, 0]);
  chosen.value = null;
  track(e, (n) => {
    const [dx, dy] = at(inv, n.clientX - e.clientX, n.clientY - e.clientY);
    E.set(mask, k('x'), from.x + dx / live.value.width);
    E.set(mask, k('y'), from.y + dy / live.value.height);
  });
}
function split(e: PointerEvent): void {
  if (e.button !== 0 || drawing.value) {
    return;
  }
  const l = live.value.points;
  const q = local(e);
  const { width: w, height: h } = live.value;
  let best = { d: Infinity, i: 0, t: 0 };
  l.forEach((_, i) => {
    for (let s = 1; s < 40; s++) {
      const p = curve(l, i, s / 40);
      const d = Math.hypot((p.x - q.x) * w, (p.y - q.y) * h);
      if (d < best.d) {
        best = { d, i, t: s / 40 };
      }
    }
  });
  const { i, t } = best;
  const a = l[i]!;
  const b = l[(i + 1) % l.length]!;
  const mid = curve(l, i, t);
  if (a.ox || a.oy || b.ix || b.iy) {
    // Cutting a curve in two without changing its shape.
    const p0 = a;
    const p1 = { x: a.x + (a.ox ?? 0), y: a.y + (a.oy ?? 0) };
    const p2 = { x: b.x + (b.ix ?? 0), y: b.y + (b.iy ?? 0) };
    const p3 = b;
    const mix = (u: Point, v: Point): Point => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
    const q0 = mix(p0, p1);
    const q1 = mix(p1, p2);
    const q2 = mix(p2, p3);
    const r0 = mix(q0, q1);
    const r1 = mix(q1, q2);
    const out = l.map((x) => ({ ...x }));
    out[i] = { ...a, ox: q0.x - a.x, oy: q0.y - a.y };
    out[(i + 1) % l.length] = { ...b, ix: q2.x - b.x, iy: q2.y - b.y };
    out.splice(i + 1, 0, { ...mid, ix: r0.x - mid.x, iy: r0.y - mid.y, ox: r1.x - mid.x, oy: r1.y - mid.y });
    put(out);
  } else {
    put([...l.slice(0, i + 1), mid, ...l.slice(i + 1)]);
  }
  chosen.value = i + 1;
  e.stopPropagation();
  engine.editor.addUndoStep();
}
function curve(l: Point[], i: number, t: number): Point {
  const a = l[i]!;
  const b = l[(i + 1) % l.length]!;
  const s = 1 - t;
  const f = (p: number, q: number, r: number, u: number): number =>
    s * s * s * p + 3 * s * s * t * q + 3 * s * t * t * r + t * t * t * u;
  return {
    x: f(a.x, a.x + (a.ox ?? 0), b.x + (b.ix ?? 0), b.x),
    y: f(a.y, a.y + (a.oy ?? 0), b.y + (b.iy ?? 0), b.y),
  };
}
const frame = computed(() => {
  const { points: l, width: w, height: h, m } = live.value;
  if (drawing.value || l.length < 3) {
    return null;
  }
  const xs = l.map((p) => p.x * w);
  const ys = l.map((p) => p.y * h);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const c = center(l);
  const mid = at(m, c.x * w, c.y * h);
  const size = at(m, x1, Math.max(...ys));
  const top = at(m, (x0 + x1) / 2, y0);
  const d = Math.hypot(top[0] - mid[0], top[1] - mid[1]) || 1;
  return {
    mid,
    size,
    turn: [top[0] + ((top[0] - mid[0]) / d) * 26, top[1] + ((top[1] - mid[1]) / d) * 26] as [number, number],
    top,
  };
});
function scale(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  const r = root.value!.getBoundingClientRect();
  const mid = frame.value!.mid;
  const far = (n: PointerEvent): number =>
    Math.hypot(n.clientX - r.left - mid[0], n.clientY - r.top - mid[1]);
  const d = far(e);
  const x = E.get<number>(mask, k('scaleX'));
  const y = E.get<number>(mask, k('scaleY'));
  track(e, (n) => {
    const s = Math.max(0.02, far(n) / d);
    E.set(mask, k('scaleX'), x * s);
    E.set(mask, k('scaleY'), y * s);
  });
}
function turn(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  const r = root.value!.getBoundingClientRect();
  const mid = frame.value!.mid;
  const angle = (n: PointerEvent): number =>
    Math.atan2(n.clientY - r.top - mid[1], n.clientX - r.left - mid[0]);
  let last = angle(e);
  let total = E.get<number>(mask, k('rotation'));
  track(e, (n) => {
    const a = angle(n);
    total += Math.atan2(Math.sin(a - last), Math.cos(a - last));
    last = a;
    E.set(mask, k('rotation'), n.shiftKey ? Math.round(total / (Math.PI / 12)) * (Math.PI / 12) : total);
  });
}
function key(e: KeyboardEvent): void {
  if (/^(input|textarea|select)$/i.test((e.composedPath()[0] as HTMLElement).tagName ?? '')) {
    return;
  }
  if (e.key === 'Escape' || (e.key === 'Enter' && drawing.value)) {
    e.stopPropagation();
    e.preventDefault();
    if (drawing.value) {
      finish();
    } else {
      sdk.ui.setGlobalStateValue('nle.mask', null);
    }
  } else if ((e.key === 'Backspace' || e.key === 'Delete') && (chosen.value !== null || drawing.value)) {
    e.stopPropagation();
    e.preventDefault();
    const l = live.value.points;
    const i = drawing.value ? l.length - 1 : chosen.value!;
    if (l.length > (drawing.value ? 0 : 3)) {
      put(l.filter((_, j) => j !== i));
    }
    chosen.value = null;
    engine.editor.addUndoStep();
  }
}
onMounted(() => window.addEventListener('keydown', key, true));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', key, true);
  sdk.ui.setGlobalStateValue('nle.mask.drawing', false);
});
</script>
<template>
  <svg
    ref="root"
    class="mask-editor"
    :class="{ drawing }"
    @pointerdown="draw"
    @pointermove="hover = drawing ? local($event) : null"
    @dblclick.stop
  >
    <rect v-if="drawing" class="pad" width="100%" height="100%" />
    <path v-if="!drawing" class="body" :d="shape.d" :transform="shape.transform" @pointerdown="body" />
    <path class="line under" :d="shape.d" :transform="shape.transform" />
    <path class="line" :d="shape.d" :transform="shape.transform" />
    <path v-if="!drawing" class="catch" :d="shape.d" :transform="shape.transform" @pointerdown="split" />
    <line
      v-if="drawing && hover && live.points.length"
      class="next"
      :x1="spots[spots.length - 1]!.at[0]"
      :y1="spots[spots.length - 1]!.at[1]"
      :x2="screen(hover)[0]"
      :y2="screen(hover)[1]"
    />
    <template v-if="frame">
      <line class="stalk" :x1="frame.top[0]" :y1="frame.top[1]" :x2="frame.turn[0]" :y2="frame.turn[1]" />
      <circle class="knob" :cx="frame.turn[0]" :cy="frame.turn[1]" r="6" data-id="turn" @pointerdown="turn" />
      <rect
        class="knob"
        :x="frame.size[0] + 6"
        :y="frame.size[1] + 6"
        width="11"
        height="11"
        rx="3"
        data-id="scale"
        @pointerdown="scale"
      />
    </template>
    <template v-for="s in spots" :key="s.i">
      <template v-if="chosen === s.i || drawing">
        <template
          v-for="[h, part] in [
            [s.a, 'a'],
            [s.b, 'b'],
          ] as const"
          :key="part"
        >
          <template v-if="h">
            <line class="stalk" :x1="s.at[0]" :y1="s.at[1]" :x2="h[0]" :y2="h[1]" />
            <circle class="grip" :cx="h[0]" :cy="h[1]" r="4.500" @pointerdown="grab($event, s.i, part)" />
          </template>
        </template>
      </template>
      <rect
        class="point"
        :class="{ on: chosen === s.i, first: drawing && s.i === 0 && live.points.length > 2 }"
        :x="s.at[0] - 5"
        :y="s.at[1] - 5"
        width="10"
        height="10"
        :rx="live.points[s.i]!.ox || live.points[s.i]!.ix ? 5 : 2"
        @pointerdown="grab($event, s.i, 'p')"
      />
    </template>
  </svg>
</template>
