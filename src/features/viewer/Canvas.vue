<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { invert, multiply, type Matrix } from '../../scene/document/evaluator';
import {
  CORNERS,
  inverse,
  lookOf,
  pinsOf,
  PLACES,
  project,
  tiltOf,
  type Point,
} from '../../scene/canvas/perspective';
import { Area, Built, cssColor } from '../../editor/components/builder';
import type { Picking } from '../../editor/components/color-picker';
import MaskEditor from '../masks/MaskEditor.vue';
import PathEditor from './PathEditor.vue';
import type { Mixframe } from '../../editor/sdk';

const { sdk, bare } = defineProps<{ sdk: Mixframe; bare?: boolean }>();
const { engine, edits: E } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
import Overlay from './Overlay.vue';
import OverlayMenu from './OverlayMenu.vue';
import { overlaysOf } from './overlays';
const wrap = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const stage = ref<HTMLElement>();
const room = ref({ width: 0, height: 0 });
const page = computed(() => {
  sdk.watchDocument();
  return engine.scene.getCurrentPage();
});
const frame = computed(() => {
  sdk.watchDocument();
  return page.value === null
    ? { width: 1920, height: 1080 }
    : { width: B.getWidth(page.value), height: B.getHeight(page.value) };
});
const pad = computed(() => (bare ? 0 : sdk.ui.model.phone ? 8 : 28));
const zoom = computed(() => {
  sdk.watchDocument();
  const fit = Math.max(
    0.02,
    Math.min(
      (room.value.width - pad.value * 2) / frame.value.width,
      (room.value.height - pad.value * 2) / frame.value.height,
    ),
  );
  // The engine turns this into the zoom level it gives back.
  // eslint-disable-next-line vue/no-side-effects-in-computed-properties
  engine.scene.fitted = fit;
  return engine.scene.getZoomLevel();
});
const size = computed(() => ({
  width: frame.value.width * zoom.value,
  height: frame.value.height * zoom.value,
}));
/** Drawn smaller for smoother playback, if asked. */
const quality = computed(() => sdk.ui.getGlobalStateValue<number>('nle.quality', 1));
const drawnAt = (): { width: number; height: number } => ({
  width: Math.max(2, size.value.width * quality.value),
  height: Math.max(2, size.value.height * quality.value),
});
let live = false;
let observer: ResizeObserver;
function sync(): void {
  if (page.value === null || !canvas.value || !room.value.width) {
    return;
  }
  if (!live) {
    live = true;
    engine.runtime.showPage(page.value);
    engine.runtime.attach(canvas.value, drawnAt());
  } else {
    const d = drawnAt();
    engine.runtime.resize(d.width, d.height);
  }
}
onMounted(() => {
  observer = new ResizeObserver(([e]) => {
    /* Folded away: keep the last size. */ if (e!.contentRect.height < 24) {
      return;
    }
    room.value = { width: e!.contentRect.width, height: e!.contentRect.height };
  });
  observer.observe(wrap.value!);
});
// The size it fits at shows in menus, too.
let said = 0;
watch(zoom, () => {
  clearTimeout(said);
  if (engine.scene.isFitted) {
    said = window.setTimeout(() => engine.store.emit('zoom'), 120);
  }
});
onBeforeUnmount(() => clearTimeout(said));
watch([size, page, room, quality], () => void nextTick(sync), { flush: 'post' });
onBeforeUnmount(() => {
  observer.disconnect();
  engine.runtime.detach();
});

// --- geometry ---
const selection = computed(() => {
  sdk.watchDocument();
  return B.findAllSelected().filter((id) => {
    const t = B.getType(id);
    return /\/(graphic|text|group)$/.test(t) && ev.isActive(id, E.now()) && ev.page(id) === page.value;
  });
});
const css = (m: Matrix): string => {
  const z = zoom.value;
  return `matrix(${m[0]},${m[1]},${m[2]},${m[3]},${m[4] * z},${m[5] * z})`;
};
/** Placement and size of a block on screen; borders stay one pixel because the box is sized, not scaled. */
const box = (id: number) => {
  // The playhead or zoom can redraw this in the instant between a delete and the list of what is selected.
  if (!B.isValid(id)) {
    return { width: '0px', height: '0px', transform: 'none' };
  }
  const m = ev.worldMatrix(id, E.now());
  const s = ev.size(id, E.now());
  const sx = Math.hypot(m[0], m[1]) || 1e-6;
  const sy = Math.hypot(m[2], m[3]) || 1e-6;
  const look = lookOf(ev, id, E.now() - ev.start(id), s.width, s.height);
  const kx = sx * zoom.value;
  const ky = sy * zoom.value;
  const h = look.kind === 'seen' ? look.map : null;
  const seen = h
    ? ` matrix3d(${[h[0], (h[3] * ky) / kx, 0, h[6] / kx, (h[1] * kx) / ky, h[4], 0, h[7] / ky, 0, 0, 1, 0, h[2] * kx, h[5] * ky, 0, h[8]].join()})`
    : '';
  return {
    width: `${s.width * kx}px`,
    height: `${s.height * ky}px`,
    transform: css([m[0] / sx, m[1] / sx, m[2] / sy, m[3] / sy, m[4], m[5]]) + seen,
  };
};
/** Edge handles need room: on a small item they would cover the item itself. */
const handles = (id: number) => {
  const b = box(id);
  const roomy =
    Math.min(parseFloat(b.width), parseFloat(b.height)) >=
    (matchMedia('(pointer: coarse)').matches ? 72 : 30);
  return roomy ? HANDLES : HANDLES.filter(([x, y]) => x !== 0.5 && y !== 0.5);
};
const point = (e: { clientX: number; clientY: number }): [number, number] => {
  const r = stage.value!.getBoundingClientRect();
  return [(e.clientX - r.left) / zoom.value, (e.clientY - r.top) / zoom.value];
};
const apply = (m: Matrix, [x, y]: readonly [number, number]): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
/** A point of the frame on a clip's flat picture. Null where the clip can't be. */
function onClip(id: number, p: readonly [number, number]): readonly [number, number] | null {
  const q = apply(invert(ev.worldMatrix(id, E.now())), p);
  const s = ev.size(id, E.now());
  const look = lookOf(ev, id, E.now() - ev.start(id), s.width, s.height);
  if (look.kind === 'flat') {
    return q;
  }
  const back = look.kind === 'seen' ? inverse(look.map) : null;
  if (!back) {
    return null;
  }
  const w = back[6] * q[0] + back[7] * q[1] + back[8];
  return Math.abs(w) < 1e-9
    ? null
    : [(back[0] * q[0] + back[1] * q[1] + back[2]) / w, (back[3] * q[0] + back[4] * q[1] + back[5]) / w];
}
const linear = (m: Matrix): Matrix => [m[0], m[1], m[2], m[3], 0, 0];
const editable = (id: number, scope: string): boolean =>
  !B.isTransformLocked(id) && B.isAllowedByScope(id, scope);
function hit(p: [number, number], parent = page.value!): number | null {
  const mattes = new Set(engine.store.all().flatMap((b) => (b.matte ? [b.matte.source] : [])));
  for (const id of [...ev.paintOrder(parent)].reverse()) {
    if (!B.isVisible(id) || mattes.has(id)) {
      continue;
    }
    if (B.getType(id).endsWith('/track')) {
      const inner = hit(p, id);
      if (inner !== null) {
        return inner;
      }
      continue;
    }
    if (
      !ev.isActive(id, E.now()) ||
      /\/(audio|adjustment)$/.test(B.getType(id)) ||
      !engine.asset ||
      B.getBool(id, 'selectionEnabled') === false
    ) {
      continue;
    }
    const s = ev.size(id, E.now());
    const q = onClip(id, p);
    const slack = 4 / zoom.value;
    if (q && q[0] >= -slack && q[1] >= -slack && q[0] <= s.width + slack && q[1] <= s.height + slack) {
      return id;
    }
  }
  return null;
}
/** Delta in page space, in the space a block's position is written in. */
const parentDelta = (id: number, dx: number, dy: number): [number, number] => {
  const local = ev.localMatrix(id, E.now());
  const space = multiply(ev.worldMatrix(id, E.now()), invert(local));
  return apply(invert(linear(space)), [dx, dy]);
};
function shift(id: number, from: { x: number; y: number }, dx: number, dy: number): void {
  const [x, y] = parentDelta(id, dx, dy);
  E.set(id, 'position/x', from.x + x);
  E.set(id, 'position/y', from.y + y);
}
const place = (id: number) => ({ x: E.get<number>(id, 'position/x'), y: E.get<number>(id, 'position/y') });

const hovered = ref<number | null>(null);
const guides = ref<{ x: number[]; y: number[] }>({ x: [], y: [] });
const marquee = ref<Record<string, string> | null>(null);
const readout = ref('');
function track(e: PointerEvent, move: (e: PointerEvent) => void, done?: (moved: boolean) => void): void {
  const el = stage.value!;
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const on = (n: PointerEvent): void => {
    if (!moved && Math.hypot(n.clientX - e.clientX, n.clientY - e.clientY) < 3) {
      return;
    }
    moved = true;
    move(n);
  };
  el.addEventListener('pointermove', on);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', on);
      guides.value = { x: [], y: [] };
      readout.value = '';
      done?.(moved);
      if (moved) {
        engine.editor.addUndoStep();
      }
    },
    { once: true },
  );
}
/** Offsets that bring a moving box onto the frame's or a neighbour's edges and centre. */
function snapper(ids: number[]): (r: Rect) => [number, number] {
  const xs = [0, frame.value.width / 2, frame.value.width];
  const ys = [0, frame.value.height / 2, frame.value.height];
  const visit = (parent: number): void => {
    for (const c of B.getChildren(parent)) {
      if (ids.includes(c)) {
        continue;
      }
      if (B.getType(c).endsWith('/track')) {
        visit(c);
      } else if (ev.isActive(c, E.now()) && !B.getType(c).endsWith('/audio')) {
        const b = ev.bounds(c, E.now());
        xs.push(b.x, b.x + b.width / 2, b.x + b.width);
        ys.push(b.y, b.y + b.height / 2, b.y + b.height);
      }
    }
  };
  visit(page.value!);
  if (overlaysOf(sdk, 'record').includes('guides')) {
    const g = sdk.edits.guides.get();
    xs.push(...g.x.map((f) => f * frame.value.width));
    ys.push(...g.y.map((f) => f * frame.value.height));
  }
  return (r) => {
    if (!engine.editor.getSetting('canvas/snap')) {
      return [0, 0];
    }
    const near = (mine: number[], theirs: number[]): number => {
      let best = 6 / zoom.value;
      let d = 0;
      for (const a of mine) {
        for (const b of theirs) {
          if (Math.abs(b - a) < best) {
            best = Math.abs(b - a);
            d = b - a;
          }
        }
      }
      return d;
    };
    const mx = [r.x, r.x + r.width / 2, r.x + r.width];
    const my = [r.y, r.y + r.height / 2, r.y + r.height];
    const dx = near(mx, xs);
    const dy = near(my, ys);
    guides.value = {
      x: xs.filter((x) => mx.some((v) => Math.abs(v + dx - x) < 0.01)),
      y: ys.filter((y) => my.some((v) => Math.abs(v + dy - y) < 0.01)),
    };
    return [dx, dy];
  };
}
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
const union = (ids: number[]): Rect => {
  const r = ids.map((id) => ev.bounds(id, E.now()));
  const x = Math.min(...r.map((b) => b.x));
  const y = Math.min(...r.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...r.map((b) => b.x + b.width)) - x,
    height: Math.max(...r.map((b) => b.y + b.height)) - y,
  };
};

/** A click that picks a color instead of a clip. */
const picking = computed(() => {
  sdk.watchDocument();
  return sdk.ui.getGlobalStateValue<Picking | null>('nle.pick', null);
});
function down(e: PointerEvent): void {
  if (e.button !== 0 || page.value === null) {
    return;
  }
  if (picking.value) {
    e.preventDefault();
    e.stopPropagation();
    void picking.value.take(point(e));
    return;
  }
  finishText();
  const tool =
    e.pointerType === 'touch' ? 'select' : sdk.ui.getGlobalStateValue<string>('nle.tool', 'select');
  const p = point(e);
  if (tool === 'hand') {
    const el = wrap.value!;
    const x0 = el.scrollLeft;
    const y0 = el.scrollTop;
    track(e, (n) => {
      el.scrollLeft = x0 + e.clientX - n.clientX;
      el.scrollTop = y0 + e.clientY - n.clientY;
    });
    return;
  }
  if (tool === 'zoom') {
    engine.scene.setZoomLevel(zoom.value * (e.altKey ? 1 / 1.5 : 1.5));
    void nextTick(() => {
      const el = wrap.value!;
      const box = el.getBoundingClientRect();
      requestAnimationFrame(() => {
        const r = stage.value!.getBoundingClientRect();
        el.scrollLeft += r.left + p[0] * zoom.value - (box.left + box.width / 2);
        el.scrollTop += r.top + p[1] * zoom.value - (box.top + box.height / 2);
      });
    });
    return;
  }
  if (tool === 'type') {
    const on = hit(p);
    if (on !== null && B.getType(on).endsWith('/text')) {
      open(e);
      return;
    }
    track(
      e,
      () => {},
      () => void write(p),
    );
    return;
  }
  // A selected block keeps the pointer even when something covers it.
  const within = selection.value.find((id) => {
    const s = ev.size(id, E.now());
    const q = onClip(id, p);
    return !!q && q[0] >= 0 && q[1] >= 0 && q[0] <= s.width && q[1] <= s.height;
  });
  const target = e.shiftKey ? hit(p) : (within ?? hit(p));
  /** The picture everything else lies on: a second click lets go of it. */
  const again = target !== null && still.value && B.isTransformLocked(target) && B.isSelected(target);
  if (target === null) {
    if (!e.shiftKey) {
      engine.store.select([]);
    }
    return track(
      e,
      (n) => {
        const q = point(n);
        const r = {
          x: Math.min(p[0], q[0]),
          y: Math.min(p[1], q[1]),
          width: Math.abs(q[0] - p[0]),
          height: Math.abs(q[1] - p[1]),
        };
        const z = zoom.value;
        marquee.value = {
          left: `${r.x * z}px`,
          top: `${r.y * z}px`,
          width: `${r.width * z}px`,
          height: `${r.height * z}px`,
        };
        const found: number[] = [];
        const visit = (parent: number): void => {
          for (const c of B.getChildren(parent)) {
            if (B.getType(c).endsWith('/track')) {
              visit(c);
              continue;
            }
            if (B.getType(c).endsWith('/audio') || !ev.isActive(c, E.now())) {
              continue;
            }
            const b = ev.bounds(c, E.now());
            if (still.value && B.isTransformLocked(c)) {
              continue;
            }
            if (b.x < r.x + r.width && b.x + b.width > r.x && b.y < r.y + r.height && b.y + b.height > r.y) {
              found.push(c);
            }
          }
        };
        visit(page.value!);
        engine.store.select(found);
      },
      () => {
        marquee.value = null;
      },
    );
  }
  B.notifyClicked(target);
  if (e.shiftKey) {
    B.setSelected(target, !B.isSelected(target));
    return;
  }
  if (!B.isSelected(target)) {
    B.select(target);
  }
  const ids = selection.value.length
    ? E.withLinked(B.findAllSelected()).filter(
        (id) => !B.getType(id).endsWith('/audio') && editable(id, 'layer/move'),
      )
    : [];
  const from = ids.map((id) => ({ id, ...place(id) }));
  const start = ids.length ? union(ids) : null;
  const snap = snapper(ids);
  track(
    e,
    (n) => {
      if (!start) {
        return;
      }
      const q = point(n);
      let dx = q[0] - p[0];
      let dy = q[1] - p[1];
      if (n.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) {
          dy = 0;
        } else {
          dx = 0;
        }
      }
      const [sx, sy] = n.altKey ? [0, 0] : snap({ ...start, x: start.x + dx, y: start.y + dy });
      for (const f of from) {
        shift(f.id, f, dx + sx, dy + sy);
      }
      readout.value = `${Math.round(start.x + dx + sx)}, ${Math.round(start.y + dy + sy)}`;
    },
    (moved) => {
      if (!moved && within !== undefined) {
        const top = hit(p);
        if (again && top === target) {
          engine.store.select([]);
          return;
        }
        if (top !== null) {
          B.select(top);
        }
      }
    },
  );
}
const HANDLES = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [1, 0.5],
  [1, 1],
  [0.5, 1],
  [0, 1],
  [0, 0.5],
] as const;
function resize(e: PointerEvent, id: number, [hx, hy]: readonly [number, number]): void {
  if (e.button !== 0 || !editable(id, 'layer/resize')) {
    return;
  }
  e.stopPropagation();
  const now = E.now();
  const s0 = ev.size(id, now);
  const inv = invert(ev.worldMatrix(id, now));
  const type = B.getType(id).split('/').pop()!;
  const text = type === 'text';
  const group = type === 'group';
  const corner = hx !== 0.5 && hy !== 0.5;
  const fixed: [number, number] = [1 - hx, 1 - hy];
  const anchor = apply(ev.worldMatrix(id, now), [fixed[0] * s0.width, fixed[1] * s0.height]);
  const look = lookOf(ev, id, now - ev.start(id), s0.width, s0.height);
  const unbend = look.kind === 'seen' ? inverse(look.map) : null;
  const font = text ? E.get<number>(id, 'text/fontSize') : 0;
  const stroke = text ? E.get<number>(id, 'stroke/width') : 0;
  const auto = text && B.getWidthMode(id) === 'Auto';
  const scale = group
    ? [E.get<number>(id, 'transform/scale/x'), E.get<number>(id, 'transform/scale/y')]
    : null;
  track(e, (n) => {
    const p = apply(inv, point(n));
    const q = unbend ? (project(unbend, ...p) ?? p) : p;
    let w = hx === 0.5 ? s0.width : Math.max(4, hx ? q[0] : s0.width - q[0]);
    let h = hy === 0.5 ? s0.height : Math.max(4, hy ? q[1] : s0.height - q[1]);
    if (corner && (text || group || !n.shiftKey)) {
      const k = Math.max(
        0.01,
        Math.abs(w / s0.width - 1) > Math.abs(h / s0.height - 1) ? w / s0.width : h / s0.height,
      );
      w = s0.width * k;
      h = s0.height * k;
    }
    if (text) {
      if (corner) {
        E.set(id, 'text/fontSize', Math.max(4, font * (w / s0.width)));
        E.set(id, 'stroke/width', stroke * (w / s0.width));
        if (!auto) {
          E.set(id, 'width', w);
        }
      } else if (hx !== 0.5) {
        B.setWidthMode(id, 'Absolute');
        E.set(id, 'width', w);
      } else {
        B.setHeightMode(id, 'Absolute');
        E.set(id, 'height', h);
      }
    } else if (scale) {
      E.set(id, 'transform/scale/x', scale[0]! * (w / s0.width));
      E.set(id, 'transform/scale/y', scale[1]! * (h / s0.height));
    } else {
      E.set(id, 'width', w);
      E.set(id, 'height', h);
    }
    const s = ev.size(id, now);
    const at = apply(ev.worldMatrix(id, now), [fixed[0] * s.width, fixed[1] * s.height]);
    shift(id, place(id), anchor[0] - at[0], anchor[1] - at[1]);
    readout.value =
      text && corner
        ? `${Math.round(E.get<number>(id, 'text/fontSize'))} px`
        : `${Math.round(ev.size(id, now).width)} × ${Math.round(ev.size(id, now).height)}`;
  });
}
/** The four corners of a pinned clip on screen. */
const pins = computed(() => {
  sdk.watchDocument();
  void sdk.clock.value;
  const id = selection.value.length === 1 ? selection.value[0]! : null;
  if (id === null || !B.isValid(id) || !B.getBool(id, 'pin/enabled') || !editable(id, 'layer/move')) {
    return null;
  }
  const s = ev.size(id, E.now());
  const at = E.now() - ev.start(id);
  const tilt = tiltOf(ev, id, at, s.width, s.height);
  const m = ev.worldMatrix(id, E.now());
  return {
    id,
    at: pinsOf(ev, id, at, s.width, s.height).map((q) => apply(m, (tilt ? project(tilt, ...q) : q) ?? q)),
  };
});
function pin(e: PointerEvent, id: number, i: number): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  const now = E.now();
  const s = ev.size(id, now);
  const back = invert(ev.worldMatrix(id, now));
  const tilt = tiltOf(ev, id, now - ev.start(id), s.width, s.height);
  const flatten = tilt && inverse(tilt);
  const grab = point(e);
  const from = pins.value!.at[i]!;
  const c = CORNERS[i]!;
  track(e, (n) => {
    const q = point(n);
    const p = apply(back, [from[0] + q[0] - grab[0], from[1] + q[1] - grab[1]]);
    const r: Point = flatten ? (project(flatten, ...p) ?? p) : p;
    E.set(id, `pin/${c}/x`, r[0] / s.width - PLACES[i]![0]);
    E.set(id, `pin/${c}/y`, r[1] / s.height - PLACES[i]![1]);
    const w = point(n);
    readout.value = `${Math.round(w[0])}, ${Math.round(w[1])}`;
  });
}
function rotate(e: PointerEvent, id: number): void {
  if (e.button !== 0 || !editable(id, 'layer/rotate')) {
    return;
  }
  e.stopPropagation();
  const s = ev.size(id, E.now());
  const c = apply(ev.worldMatrix(id, E.now()), [
    s.width * E.get<number>(id, 'transform/anchor/x'),
    s.height * E.get<number>(id, 'transform/anchor/y'),
  ]);
  const angle = (n: PointerEvent): number => {
    const q = point(n);
    return Math.atan2(q[1] - c[1], q[0] - c[0]);
  };
  let last = angle(e);
  let total = E.get<number>(id, 'rotation');
  track(e, (n) => {
    const a = angle(n);
    let d = a - last;
    if (d > Math.PI) {
      d -= Math.PI * 2;
    }
    if (d < -Math.PI) {
      d += Math.PI * 2;
    }
    last = a;
    total += d;
    const step = Math.PI / 12;
    const near = Math.round(total / step) * step;
    const v = n.shiftKey || Math.abs(near - total) < 0.03 ? near : total;
    E.set(id, 'rotation', v);
    readout.value = `${Math.round((v * 180) / Math.PI)}°`;
  });
}
/** The mask being edited, while its clip is selected and on screen. */
const mask = computed(() => {
  sdk.watchDocument();
  const m = sdk.ui.getGlobalStateValue<{ clip: number; mask: number } | null>('nle.mask', null);
  return m &&
    B.isValid(m.mask) &&
    B.isValid(m.clip) &&
    B.isSelected(m.clip) &&
    ev.isActive(m.clip, sdk.clock.value)
    ? m
    : null;
});
/** The shape or text whose points are being moved. */
const path = computed(() => {
  sdk.watchDocument();
  const id = sdk.ui.getGlobalStateValue<number | null>('nle.path', null);
  return id !== null &&
    B.isValid(id) &&
    B.isSelected(id) &&
    ev.isActive(id, sdk.clock.value) &&
    sdk.edits.figures.points(id).length
    ? id
    : null;
});
// --- typing on the canvas ---
const editing = ref<number | null>(null);
const area = ref<HTMLTextAreaElement>();
function open(e: MouseEvent): void {
  const id = hit(point(e));
  if (id === null) {
    return;
  }
  const type = B.getType(id);
  // As on the timeline: a double click is for looking closer.
  if (!B.isSelected(id)) {
    B.select(id);
  }
  if (!sdk.ui.model.phone) {
    if (sdk.ui.hasFeature('inspector')) {
      sdk.ui.setGlobalStateValue('nle.side', 'design');
    } else if (!type.endsWith('/text')) {
      sdk.ui.settingsElsewhere?.('');
    }
  }
  if (type.endsWith('/text') && editable(id, 'text/edit')) {
    B.select(id);
    editing.value = id;
    void nextTick(() => {
      area.value?.focus();
      area.value?.select();
    });
  } else if (
    type.endsWith('/graphic') &&
    B.getShape(id) !== null &&
    B.getType(B.getShape(id)!).endsWith('/vector_path') &&
    sdk.ui.hasFeature('shapes') &&
    !B.isTransformLocked(id)
  ) {
    B.select(id);
    sdk.ui.setGlobalStateValue('nle.path', id);
  } else if (type.endsWith('/group')) {
    const inner = hit(point(e), id);
    if (inner !== null) {
      B.select(inner);
    }
  }
}
/** The type tool: words where you click, ready to be typed over. */
async function write(p: [number, number]): Promise<void> {
  const id = (await sdk.commands.run('clip.text', { text: 'Text', start: E.now() })) as number;
  B.setPosition(id, p[0], p[1] - B.getFrameHeight(id) / 2);
  B.select(id);
  sdk.ui.setGlobalStateValue('nle.tool', 'select');
  editing.value = id;
  await nextTick();
  area.value?.focus();
  area.value?.select();
}
/** Going to the inspector to style the selected letters doesn't end the typing; going anywhere else does. */
const styling = (n: EventTarget | null): boolean =>
  n instanceof Element && !!n.closest('.panel.right, .canvas-menu, .menu');
let heading: EventTarget | null = null;
const heed = (e: Event): void => {
  heading = e.composedPath()[0] ?? null;
  if (
    editing.value !== null &&
    heading instanceof Element &&
    !styling(heading) &&
    !heading.closest('.typing')
  ) {
    finishText();
  }
};
function left(e: FocusEvent): void {
  if (!styling(e.relatedTarget) && !styling(heading)) {
    finishText();
  }
}
onMounted(() => sdk.root?.shadowRoot?.addEventListener('pointerdown', heed, true));
onBeforeUnmount(() => sdk.root?.shadowRoot?.removeEventListener('pointerdown', heed, true));
/** The letters selected while typing, so styles go to them alone. */
function picked(): void {
  const a = area.value;
  const id = editing.value;
  if (!a || id === null) {
    return;
  }
  const r =
    a.selectionEnd > a.selectionStart && !(a.selectionStart === 0 && a.selectionEnd === a.value.length)
      ? { id, from: a.selectionStart, to: a.selectionEnd }
      : null;
  const old = sdk.ui.getGlobalStateValue<typeof r>('nle.text.range', null);
  if (JSON.stringify(old) !== JSON.stringify(r)) {
    sdk.ui.setGlobalStateValue('nle.text.range', r);
  }
  B.setTextCursorRange({ from: a.selectionStart, to: a.selectionEnd }, id);
}
function finishText(): void {
  if (editing.value === null) {
    return;
  }
  const id = editing.value;
  editing.value = null;
  sdk.ui.setGlobalStateValue('nle.text.range', null);
  B.setTextCursorRange(null);
  if (sdk.edits.captions.is(id)) {
    sdk.edits.captions.lay(id);
  }
  if (B.isValid(id) && !B.getString(id, 'text/text').trim()) {
    B.destroy(id);
  }
  engine.editor.addUndoStep();
}
const typeStyle = computed(() => {
  sdk.watchDocument();
  const id = editing.value;
  if (id === null || !B.isValid(id)) {
    return {};
  }
  const m = ev.worldMatrix(id, E.now());
  const s = ev.size(id, E.now());
  const size = E.get<number>(id, 'text/fontSize');
  const z = zoom.value;
  const weights: Record<string, number> = {
    thin: 100,
    extraLight: 200,
    light: 300,
    normal: 400,
    medium: 500,
    semiBold: 600,
    bold: 700,
    extraBold: 800,
    heavy: 900,
  };
  return {
    transform: css(m).replace('matrix(', 'matrix(') + ` scale(${z})`,
    width: `${s.width + (B.getWidthMode(id) === 'Auto' ? size : 0)}px`,
    height: `${s.height}px`,
    fontFamily: B.getTypeface(id).name,
    fontSize: `${size}px`,
    fontWeight: weights[B.getTextFontWeights(id)[0]!],
    fontStyle: B.getTextFontStyles(id)[0],
    letterSpacing: `${E.get<number>(id, 'text/letterSpacing') * size}px`,
    lineHeight: String(E.get<number>(id, 'text/lineHeight')),
    textAlign: B.getEnum(id, 'text/horizontalAlignment').toLowerCase() as 'left',
    whiteSpace: B.getWidthMode(id) === 'Auto' ? ('pre' as const) : ('pre-wrap' as const),
    caretColor: cssColor({ r: 1, g: 1, b: 1, a: 1 }),
  };
});
watch(selection, (s) => {
  if (editing.value !== null && !s.includes(editing.value)) {
    finishText();
  }
});
function wheel(e: WheelEvent): void {
  if (!e.ctrlKey && !e.metaKey) {
    return;
  }
  e.preventDefault();
  engine.scene.setZoomLevel(zoom.value * Math.exp(-e.deltaY * 0.004));
}
const playing = computed(() => {
  sdk.watchDocument();
  return page.value !== null && B.isPlaying(page.value);
});
const menuAt = computed(() => {
  if (!selection.value.length || !selection.value.every((id) => B.isValid(id))) {
    return null;
  }
  const r = union(selection.value);
  const z = zoom.value;
  const lift = sdk.ui.model.phone ? 60 : 46;
  const above = r.y * z > lift;
  return {
    left: `${Math.min(size.value.width - 100, Math.max(100, (r.x + r.width / 2) * z))}px`,
    top: `${above ? r.y * z - lift : Math.min(size.value.height + (room.value.height - size.value.height) / 2 - lift, (r.y + r.height) * z + 12, (room.value.height - size.value.height) / 2 < lift + 4 ? Math.min((r.y + r.height) * z, size.value.height) - lift - 14 : Infinity)}px`,
  };
});
const dragging = computed(() => readout.value !== '' || marquee.value !== null);
/** A tool that takes over the picture. */
const tool = computed(() => sdk.pointerTools.find(({ id }) => id === sdk.pointerTool)?.stage);
const still = computed(() => {
  sdk.watchDocument();
  return engine.runtime.evaluator.still;
});
const order = (area: string, at = '') => {
  void sdk.ui.model.orders;
  return sdk.ui.getComponentOrder({ in: area as never, at });
};
const empty = computed(() => {
  sdk.watchDocument();
  return page.value !== null && !B.getChildren(page.value).length;
});
</script>

<template>
  <div class="canvas" @wheel="wheel">
    <div ref="wrap" class="viewport" @pointerdown.self="tool || down($event)">
      <div
        ref="stage"
        class="stage"
        :style="{ width: `${size.width}px`, height: `${size.height}px` }"
        :class="[
          { free: hovered !== null, picking, 'see-through': still },
          `tool-${sdk.ui.getGlobalStateValue('nle.tool', 'select')}`,
        ]"
        @pointerdown="down"
        @dblclick="open"
        @pointermove="
          hovered =
            $event.pointerType !== 'mouse' || $event.buttons || page === null ? null : hit(point($event))
        "
        @pointerleave="hovered = null"
      >
        <canvas ref="canvas" />
        <component :is="tool" v-if="tool && !bare" :sdk />
        <template v-if="!bare && !playing && !picking && !tool">
          <div
            v-if="hovered !== null && !selection.includes(hovered) && B.isValid(hovered)"
            class="outline"
            :style="box(hovered)"
          />
          <PathEditor v-if="path !== null && !mask" :key="path" :sdk :clip="path" :zoom />
          <MaskEditor v-if="mask" :key="mask.mask" :sdk :clip="mask.clip" :mask="mask.mask" :zoom />
          <div
            v-for="id in mask || path !== null ? [] : selection"
            :key="id"
            class="box"
            :style="box(id)"
            :class="{ many: selection.length > 1 || editing === id }"
          >
            <template v-if="selection.length === 1 && editing !== id && !pins && !B.isTransformLocked(id)">
              <span
                v-for="p in handles(id)"
                :key="p.join()"
                class="handle"
                :class="{ swap: p[0] !== p[1], edge: p[0] === 0.5 || p[1] === 0.5, tall: p[1] === 0.5 }"
                :style="{ left: `${p[0] * 100}%`, top: `${p[1] * 100}%` }"
                @pointerdown="resize($event, id, p)"
              />
              <span class="spin" @pointerdown="rotate($event, id)" />
            </template>
          </div>
          <template v-if="pins && !mask && editing === null"
            ><svg class="pin-lines">
              <polygon :points="pins.at.map((p) => p.map((v) => v * zoom).join()).join(' ')" /></svg
            ><span
              v-for="(p, i) in pins.at"
              :key="`pin${i}`"
              class="handle pin"
              :data-corner="CORNERS[i]"
              :style="{ left: `${p[0] * zoom}px`, top: `${p[1] * zoom}px` }"
              @pointerdown="pin($event, pins.id, i)"
          /></template>
          <i v-for="x in guides.x" :key="`x${x}`" class="guide v" :style="{ left: `${x * zoom}px` }" /><i
            v-for="y in guides.y"
            :key="`y${y}`"
            class="guide h"
            :style="{ top: `${y * zoom}px` }"
          />
          <div v-if="marquee" class="marquee" :style="marquee" />
          <textarea
            v-if="editing !== null"
            ref="area"
            class="typing"
            :style="typeStyle"
            @select="picked"
            @keyup="picked"
            @pointerup="picked"
            :value="B.getString(editing, 'text/text')"
            spellcheck="false"
            @pointerdown.stop
            @dblclick.stop
            @input="B.replaceText(editing!, ($event.target as HTMLTextAreaElement).value)"
            @blur="left"
            @keydown.stop="$event.key === 'Escape' && finishText()"
          />
          <div
            v-if="
              menuAt &&
              !mask &&
              path === null &&
              !dragging &&
              editing === null &&
              sdk.feature.isEnabled('ly.img.canvas.menu') &&
              order('ly.img.canvas.menu').some((c) => sdk.ui.shows(c.id, c.key))
            "
            class="canvas-menu"
            :style="menuAt"
            @pointerdown.stop
            @dblclick.stop
          >
            <Area :sdk name="canvas-menu" single
              ><Built
                v-for="(c, i) in order('ly.img.canvas.menu')"
                :id="c.id"
                :key="c.key ?? c.id + i"
                :sdk
                :payload="c"
            /></Area>
          </div>
          <div v-if="empty" class="empty" :class="{ still }">
            <Area :sdk name="empty-state" single
              ><strong>{{ sdk.i18n.translate(still ? 'Open a picture' : 'Start with some footage') }}</strong
              ><span>{{
                sdk.i18n.translate(
                  still ? 'Drop one anywhere' : 'Drop files anywhere, or pick something from the left',
                )
              }}</span></Area
            >
          </div>
        </template>
        <Area :sdk name="canvas-overlay" single />
      </div>
    </div>
    <Overlay
      v-if="!bare && !sdk.ui.model.phone && overlaysOf(sdk, 'record').length"
      :sdk
      viewer="record"
      :target="stage"
      :width="frame.width"
      :height="frame.height"
    />
    <template v-if="!bare">
      <output v-if="readout" class="readout">{{ readout }}</output>
      <div v-if="order('ly.img.canvas.bar', 'top').length" class="canvas-bar top">
        <Built
          v-for="(c, i) in order('ly.img.canvas.bar', 'top')"
          :id="c.id"
          :key="c.key ?? c.id + i"
          :sdk
          :payload="c"
        />
      </div>
      <div v-if="order('ly.img.canvas.bar', 'bottom').length" class="canvas-bar bottom">
        <Built
          v-for="(c, i) in order('ly.img.canvas.bar', 'bottom')"
          :id="c.id"
          :key="c.key ?? c.id + i"
          :sdk
          :payload="c"
        />
      </div>
      <div
        v-if="
          !still &&
          sdk.ui.hasFeature('overlays') &&
          !sdk.ui.hasFeature('recordControls') &&
          !sdk.ui.model.phone
        "
        class="canvas-bar tucked"
      >
        <OverlayMenu :sdk viewer="record" />
      </div>
    </template>
  </div>
</template>
