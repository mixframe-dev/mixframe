<script setup lang="ts">
import { MAC } from '../../editor/state/keymap';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { CompleteAssetResult } from '../../scene/api/asset';
import { Area, Icon, report } from '../../editor/components/builder';
import CaptionLane from '../captions/CaptionLane.vue';
import ClipArt from './ClipArt.vue';
import Curve from '../../editor/components/Curve.vue';
import type { Peak } from '../../render/audio/peaks';
import { colorOfLabel, type ItemNotes } from '../../scene/media/bins';
import { labelOfType } from '../../scene/effects/custom-effects';
import { type ClipMarker, colorOfMarker } from '../../scene/timeline/markers';
import { type Carried, landings, type Spot } from './drag-to-timeline';
import { applyDropped } from '../media/project-items';
import { editMarker, markerDrag, markerMenu } from './marks';
import { openInSource } from '../source-monitor/open';
import { picked, type Side3 } from '../../editor/state/picked-cut';
import type { Mixframe } from '../../editor/sdk';
import { seen, type Span, under } from './visible-clips';
import Strip from './NarrowClips.vue';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, edits: E, ui } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
const t = (s: string): string => sdk.i18n.translate(s);
const scroller = ref<HTMLElement>();
const width = ref(800);
const left = ref(0);
const HEAD = computed(() =>
  ui.model.phone ? 64 : ui.level === 2 ? 172 : ui.hasFeature('trackControls') ? 132 : 104,
);
interface Clip {
  tone: string | null;
  marks: ClipMarker[];
  linked: boolean;
  grouped: boolean;
  reuse: 'original' | 'copy' | null;
  id: number;
  start: number;
  duration: number;
  kind: string;
  name: string;
  selected: boolean;
  hidden: boolean;
  join: boolean;
  transition: number | null;
  overlap: number;
  media: number | null;
  error: string | null;
  job: { progress?: number; text: string } | null;
  unfinished: boolean;
}
interface Row {
  /** V1, A1… */
  tag: string;
  id: number;
  track: boolean;
  auto: boolean;
  audio: boolean;
  name: string;
  /** Every clip, in order. */
  all: Span[];
  /** The ones that are on screen. */
  clips: Clip[];
  /** On screen, but too narrow for anything. */
  narrow: Span[];
  /** Sound or video whose own sound can be turned off. */
  media: number | null;
  muted: boolean;
  solo: boolean;
  /** The one video track that is shown. */
  alone: boolean;
  hidden: boolean;
  locked: boolean;
}
const NAMES: Record<string, string> = {
  video: 'Video',
  image: 'Image',
  audio: 'Audio',
  text: 'Text',
  shape: 'Shape',
  group: 'Group',
  nest: 'Nested',
  adjustment: 'Adjustment',
};
const page = computed(() => {
  sdk.watchDocument();
  return engine.scene.getCurrentPage();
});
const root = computed(() => {
  sdk.watchDocument();
  return E.root();
});
const total = computed(() => {
  sdk.watchDocument();
  return page.value === null ? 0 : B.getDuration(page.value);
});
function kindOf(id: number): string {
  const type = B.getType(id).split('/').pop()!;
  const fill = type === 'graphic' ? B.getFill(id) : null;
  if (type === 'group' && E.isNest(id)) {
    return 'nest';
  }
  if (type !== 'graphic') {
    return type;
  }
  const f = fill === null ? '' : B.getType(fill).split('/').pop()!;
  return f === 'video' || f === 'image' ? f : 'shape';
}
/** The label its footage was given in the project, if any. */
let labels: Record<string, ItemNotes> = {};
const toneOf = (id: number): string | null => {
  const uri = ui.hasFeature('bins') ? (E.markers.uriOf(id) ?? stillOf(id)) : null;
  const l = uri === null ? undefined : labels[uri]?.label;
  return l ? colorOfLabel(l) : null;
};
const stillOf = (id: number): string | null => {
  const f = kindOf(id) === 'image' ? B.getFill(id) : null;
  return f === null ? null : B.getString(f, 'fill/image/imageFileURI') || null;
};
// --- scale ---
const fitted = computed(() => Math.max(0.02, (width.value - HEAD.value - 60) / Math.max(5, total.value)));
const scale = computed(() => ui.getGlobalStateValue('nle.timeline.scale', 0) || fitted.value);
watch(fitted, (v) => ui.setGlobalStateValue('nle.timeline.fitted', v), { immediate: true });
const length = computed(() =>
  Math.max(total.value + 40 / scale.value, (width.value - HEAD.value) / scale.value),
);
const x = (time: number): number => time * scale.value;
/** The seconds worth drawing: what is on screen and half a screen on either side, in steps, so scrolling a little changes nothing. */
const reach = computed(() => {
  const step = Math.max(1, width.value - HEAD.value) / 2;
  const n = Math.floor(left.value / step);
  return { from: ((n - 1) * step) / scale.value, to: ((n + 4) * step) / scale.value };
});
const rows = computed<Row[]>(() => {
  const { from, to } = reach.value;
  const per = scale.value;
  const keep = new Set(
    sdk.tick.value === undefined ? [] : [...B.findAllSelected(), ...(drag.value?.ids ?? [])],
  );
  labels = E.bins.notes();
  const bands = engine.store.sharing('nle/group');
  if (page.value === null) {
    return [];
  }
  const make = (id: number): Row => {
    const track = B.getType(id).endsWith('/track');
    const all = (track ? ev.layout(id).order : [id]).map((c): Span => ({
      id: c,
      start: ev.start(c),
      duration: ev.duration(c),
    }));
    const shown = seen(all, from, to, per, keep);
    const first = all[0]?.id;
    const clips = shown.clips.map(({ id: c, start, duration }): Clip => {
      const next = track ? E.next(c) : null;
      const g = sdk.generator.active.get(c);
      const state = engine.runtime.mediaState(c);
      const kind = kindOf(c);
      return {
        id: c,
        tone: toneOf(c),
        marks: ui.hasFeature('markers') ? E.markers.onClip(c) : [],
        kind,
        start,
        duration,
        name: sdk.utils.generateBlockName(c),
        linked: B.hasMetadata(c, 'nle/link') && E.cuts.linked(c).length > 1,
        grouped: (bands.get(engine.store.get(c).meta['nle/group'] ?? '')?.length ?? 0) > 1,
        reuse: !ui.hasFeature('components')
          ? null
          : engine.components.isComponent(c)
            ? 'original'
            : engine.components.isInstance(c)
              ? 'copy'
              : null,
        selected: B.isSelected(c),
        hidden: !B.isVisible(c),
        join: next !== null && B.supportsTransition(c) && B.supportsTransition(next),
        transition: next === null ? null : B.getTransition(c),
        overlap: next === null ? 0 : ev.end(c) - ev.start(next),
        media: E.mediaOf(c),
        error: state.type === 'Error' ? state.error : null,
        job: g
          ? {
              progress: g.job.progress,
              text: g.job.message ?? t(g.job.status === 'waiting' ? 'Waiting' : 'Generating'),
            }
          : null,
        unfinished: !g && sdk.generator.pending(c) !== null,
      };
    });
    const media = track ? (all.map((s) => E.mediaOf(s.id)).find((m) => m !== null) ?? null) : E.mediaOf(id);
    const kind = first === undefined ? '' : kindOf(first);
    return {
      id,
      track,
      all,
      clips,
      narrow: shown.narrow,
      media,
      auto: ev.isAutoTrack(id),
      audio: track ? B.trackKind(id) === 'audio' : kind === 'audio',
      tag: '',
      name: B.getName(id) || (NAMES[kind] ?? 'Track'),
      muted: track ? B.isMuted(id) : media !== null && B.isMuted(media),
      solo: track && B.getBool(id, 'playback/solo'),
      alone:
        B.hasMetadata(id, 'nle/solo-picture') &&
        B.getMetadata(id, 'nle/solo-picture').startsWith('alone') &&
        B.isVisible(id),
      hidden: !B.isVisible(id),
      locked: !B.getBool(id, 'selectionEnabled'),
    };
  };
  const all = [...ev.paintOrder(root.value!)]
    .reverse()
    .filter((id) => !E.spoken.isLinked(id))
    .map(make);
  // Picture on top, counted up from the line; sound below it, counted down.
  const video = all.filter((r) => !r.audio);
  const audio = all.filter((r) => r.audio).reverse();
  video.forEach((r, i) => {
    r.tag = `V${video.length - i}`;
  });
  audio.forEach((r, i) => {
    r.tag = `A${i + 1}`;
  });
  return [...video, ...audio];
});

const ticks = computed(() => {
  const step =
    [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * scale.value >= 70) ?? 1200;
  const from = Math.max(0, Math.floor(left.value / scale.value / step) - 1);
  const n = Math.ceil(width.value / scale.value / step) + 3;
  return Array.from({ length: n }, (_, i) => {
    const at = (from + i) * step;
    return {
      at,
      label: `${Math.floor(at / 60)}:${(at % 60).toFixed(step < 1 ? 2 : 0).padStart(step < 1 ? 5 : 2, '0')}`,
    };
  }).filter((k) => k.at <= length.value);
});
/** Small ticks between the numbers, where there is room for them. */
const minor = computed(() => {
  const l = ticks.value;
  const step = l.length > 1 ? l[1]!.at - l[0]!.at : 1;
  return x(step) / 5;
});
let observer: ResizeObserver;
onMounted(() => {
  observer = new ResizeObserver(() => {
    const now = scroller.value?.clientWidth;
    if (now) {
      width.value = now;
    }
  });
  observer.observe(scroller.value!);
});
onBeforeUnmount(() => observer.disconnect());
function wheel(e: WheelEvent): void {
  if (!e.ctrlKey && !e.metaKey) {
    return;
  }
  e.preventDefault();
  const el = scroller.value!;
  const at = e.clientX - el.getBoundingClientRect().left - HEAD.value;
  const time = (el.scrollLeft + at) / scale.value;
  const next = Math.min(600, Math.max(Math.min(2, fitted.value), scale.value * Math.exp(-e.deltaY * 0.004)));
  ui.setGlobalStateValue('nle.timeline.scale', next);
  requestAnimationFrame(() => {
    el.scrollLeft = time * next - at;
  });
}
let pinch: { gap: number; scale: number; time: number } | null = null;
const spread = (e: TouchEvent): [number, number] => {
  const [a, b] = [e.touches[0]!, e.touches[1]!];
  return [
    Math.abs(a.clientX - b.clientX) || 1,
    (a.clientX + b.clientX) / 2 - scroller.value!.getBoundingClientRect().left - HEAD.value,
  ];
};
function touch(e: TouchEvent): void {
  if (e.touches.length !== 2) {
    pinch = null;
    return;
  }
  e.preventDefault();
  const [gap, at] = spread(e);
  const el = scroller.value!;
  pinch ??= { gap, scale: scale.value, time: (el.scrollLeft + at) / scale.value };
  const next = Math.min(600, Math.max(Math.min(2, fitted.value), (pinch.scale * gap) / pinch.gap));
  const left = pinch.time * next - at;
  ui.setGlobalStateValue('nle.timeline.scale', next);
  requestAnimationFrame(() => {
    el.scrollLeft = left;
  });
}
watch(sdk.clock, (time) => {
  const el = scroller.value;
  if (!el || page.value === null || !B.isPlaying(page.value)) {
    return;
  }
  const at = x(time) - el.scrollLeft;
  if (at > width.value - HEAD.value - 40 || at < 0) {
    el.scrollLeft = x(time) - 40;
  }
});

// --- tools ---
const tool = computed(() => ui.getGlobalStateValue<string>('nle.tool', 'select'));
const hint = ref<{ x: number; y: number; text: string } | null>(null);
const fps = (): number => {
  const s = engine.scene.get();
  return s === null ? 30 : B.getFloat(s, 'scene/frameRate');
};
const signed = (d: number): string => {
  const f = Math.round(Math.abs(d) * fps());
  const n = Math.round(fps());
  return `${d < 0 ? '−' : '+'}${String(Math.floor(f / n)).padStart(2, '0')}:${String(f % n).padStart(2, '0')}`;
};
const range = computed(() => {
  sdk.watchDocument();
  return page.value === null ? null : E.cuts.range;
});
const gap = computed(() =>
  ui.getGlobalStateValue<{ track: number; start: number; end: number; at: number } | null>('nle.gap', null),
);
/** Selecting a clip selects its group and what it is linked to. Alt picks just the one. */
function pick(id: number, e: { altKey: boolean }): void {
  ui.setGlobalStateValue('nle.gap', null);
  ui.setGlobalStateValue('nle.cut', null);
  engine.store.select(e.altKey ? [id] : E.cuts.family(id));
}
/** A clip that is only a sliver of color can be picked, and is drawn in full from then on. */
function pickNarrow(e: PointerEvent | MouseEvent, row: Row): void {
  const s = under(row.narrow, timeAt(e), 1 / scale.value);
  if (!s || e.button === 1) {
    return;
  }
  e.stopPropagation();
  e.preventDefault();
  if (tool.value === 'razor' && e.type === 'pointerdown') {
    useTool(e as PointerEvent, { ...s, media: null } as unknown as Clip);
    return;
  }
  pick(s.id, e);
  if (e.type === 'contextmenu') {
    menu(e as MouseEvent, { ...s } as Clip);
  }
}
/** Run a tool's drag, snapping `edge` and showing how far it went. */
function work(
  e: PointerEvent,
  drag: { move(d: number): number },
  edge: number | null,
  except: number[],
  toSource = 1,
): void {
  const targets = edges(except);
  track(
    e,
    (n) => {
      let d = (n.clientX - e.clientX) / scale.value;
      if (edge !== null) {
        d += snap([edge + d], targets, n);
      }
      d = Math.round(d * fps()) / fps();
      const got = drag.move(d * toSource) * toSource;
      const box = scroller.value!.getBoundingClientRect();
      hint.value = {
        x: n.clientX - box.left + scroller.value!.scrollLeft,
        y: n.clientY - box.top + scroller.value!.scrollTop,
        text: signed(got),
      };
    },
    () => {
      hint.value = null;
    },
  );
}
const oneTrack = (e: { shiftKey: boolean }): boolean =>
  e.shiftKey !== ui.getGlobalStateValue('nle.tool.one', false);
function sweepFrom(e: PointerEvent, at: number, track?: number): void {
  if (tool.value === 'track') {
    engine.store.select(track === undefined ? [] : E.cuts.clips(track));
    return;
  }
  const on = oneTrack(e) ? track : undefined;
  engine.store.select(tool.value === 'forward' ? E.cuts.from(at, on) : E.cuts.until(at, on));
}
/** Hand and zoom work anywhere on the timeline, clips included. */
function view(e: PointerEvent): boolean {
  if (e.button !== 0 || e.pointerType === 'touch' || (tool.value !== 'hand' && tool.value !== 'zoom')) {
    return false;
  }
  if ((e.target as Element).closest('.head, .corner, .cap')) {
    return false;
  }
  e.stopPropagation();
  e.preventDefault();
  const el = scroller.value!;
  if (tool.value === 'hand') {
    const x0 = el.scrollLeft;
    const y0 = el.scrollTop;
    track(e, (n) => {
      el.scrollLeft = x0 + e.clientX - n.clientX;
      el.scrollTop = y0 + e.clientY - n.clientY;
    });
    return true;
  }
  const at = e.clientX - el.getBoundingClientRect().left - HEAD.value;
  const time = (el.scrollLeft + at) / scale.value;
  const next = Math.min(600, Math.max(Math.min(2, fitted.value), scale.value * (e.altKey ? 1 / 1.6 : 1.6)));
  ui.setGlobalStateValue('nle.timeline.scale', next);
  requestAnimationFrame(() => {
    el.scrollLeft = time * next - at;
  });
  return true;
}
/** Tools that act on the body of a clip. True when one took the pointer. */
function useTool(e: PointerEvent, clip: Clip): boolean {
  const at = timeAt(e);
  const side = at < clip.start + clip.duration / 2 ? 'start' : 'end';
  if (tool.value === 'razor') {
    const all = e.shiftKey;
    const d = snap([at], edges([clip.id]), e);
    snapLine.value = null;
    try {
      if (all) {
        E.cuts.cutAt(at + d);
      } else {
        for (const id of e.altKey ? [clip.id] : E.cuts.linked(clip.id)) {
          if (at + d > ev.start(id) + 0.01 && at + d < ev.end(id) - 0.01) {
            B.split(id, at + d - ev.start(id));
          }
        }
      }
      engine.editor.addUndoStep();
    } catch (x) {
      report(sdk, x);
    }
    return true;
  }
  if ((tool.value === 'slip' || tool.value === 'rate') && clip.media === null) {
    return true;
  }
  if (tool.value === 'slip') {
    pick(clip.id, e);
    const m = clip.media!;
    B.setPlaybackTime(
      page.value!,
      Math.min(clip.start + clip.duration - 0.01, Math.max(clip.start, sdk.clock.value)),
    );
    work(e, E.cuts.slip(clip.id, e.altKey), null, [], -(ev.remap(m).constant ?? 1));
    return true;
  }
  if (tool.value === 'slide') {
    pick(clip.id, e);
    work(e, E.cuts.slide(clip.id, e.altKey), clip.start, [clip.id]);
    return true;
  }
  if (tool.value === 'ripple' || tool.value === 'rate') {
    pick(clip.id, e);
    work(
      e,
      tool.value === 'ripple'
        ? E.cuts.ripple(clip.id, side, e.altKey)
        : E.cuts.stretch(clip.id, side, e.altKey),
      side === 'start' ? clip.start : clip.start + clip.duration,
      [clip.id],
    );
    return true;
  }
  if (tool.value === 'roll') {
    return rollAt(e, clip, side);
  }
  return false;
}
function rollAt(e: PointerEvent, clip: Clip, side: 'start' | 'end'): boolean {
  const before = E.previous(clip.id);
  const left: Span | null =
    side === 'end'
      ? clip
      : before === null
        ? null
        : { id: before, start: ev.start(before), duration: ev.duration(before) };
  const right = left ? E.next(left.id) : null;
  if (!left || right === null) {
    return true;
  }
  work(e, E.cuts.roll(left.id, right, e.altKey), left.start + left.duration, [left.id, right]);
  return true;
}
function findGap(e: PointerEvent, row: Row): void {
  const at = timeAt(e);
  const after = row.all.filter((c) => c.start > at);
  const before = row.all.filter((c) => c.start + c.duration <= at);
  ui.setGlobalStateValue(
    'nle.gap',
    row.track && !row.auto && after.length
      ? {
          track: row.id,
          at,
          start: Math.max(0, ...before.map((c) => c.start + c.duration)),
          end: Math.min(...after.map((c) => c.start)),
        }
      : null,
  );
}

// --- pointer work ---
const timeAt = (e: { clientX: number }): number => {
  const el = scroller.value!;
  return Math.max(
    0,
    (e.clientX - el.getBoundingClientRect().left - HEAD.value + el.scrollLeft) / scale.value,
  );
};
const snapLine = ref<number | null>(null);
const edges = (except: number[]): number[] => [
  0,
  sdk.clock.value,
  ...engine.scene.getMarkers().map((m) => m.time),
  ...rows.value.flatMap((r) =>
    r.all.filter((c) => !except.includes(c.id)).flatMap((c) => [c.start, c.start + c.duration]),
  ),
];
/** How far to move so one of `times` lands on a target. Alt turns it off for a moment. */
function snap(times: number[], targets: number[], e: { altKey: boolean }): number {
  snapLine.value = null;
  if (!engine.editor.getSetting('timeline/snap') || e.altKey) {
    return 0;
  }
  let best = engine.editor.getSetting<number>('timeline/snapDistance') / scale.value;
  let d = 0;
  for (const a of times) {
    for (const b of targets) {
      if (Math.abs(b - a) < best) {
        best = Math.abs(b - a);
        d = b - a;
        snapLine.value = b;
      }
    }
  }
  return d;
}
function track(e: PointerEvent, move: (e: PointerEvent) => void, done?: (moved: boolean) => void): void {
  const el = e.currentTarget as HTMLElement;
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
      snapLine.value = null;
      done?.(moved);
      if (moved) {
        engine.editor.addUndoStep();
      }
    },
    { once: true },
  );
}
function scrub(e: PointerEvent): void {
  if (e.button !== 0 || page.value === null) {
    return;
  }
  const p = page.value;
  const now = sdk.clock.value;
  const targets = edges([]).filter((v) => v !== now);
  if (B.isPlaying(p)) {
    B.setPlaying(p, false);
  }
  const go = (n: PointerEvent): void => {
    const at = Math.min(total.value, timeAt(n));
    B.setPlaybackTime(p, n.shiftKey ? at + snap([at], targets, n) : at);
  };
  go(e);
  track(e, go);
}
const drag = ref<{
  ids: number[];
  lead: number;
  dx: number;
  dy: number;
  /** How far down each clip goes when several change tracks. */
  down?: Map<number, number>;
  row: number | 'new' | null;
} | null>(null);
/** Several clips are picked one by one: with Shift or Command, or after “Select several” on a phone. */
const several = computed(() => ui.getGlobalStateValue('nle.several', false));
watch(
  () => {
    sdk.watchDocument();
    return B.findAllSelected().length;
  },
  (n) => {
    if (!n && several.value) {
      ui.setGlobalStateValue('nle.several', false);
    }
  },
);
function toggleClip(id: number, alone: boolean): void {
  const own = alone ? [id] : E.cuts.family(id);
  const now = B.findAllSelected();
  ui.setGlobalStateValue('nle.cut', null);
  engine.store.select(
    now.includes(id) ? now.filter((x) => !own.includes(x)) : [...now, ...own.filter((x) => !now.includes(x))],
  );
}
// --- a box around clips ---
const lasso = ref<{ left: number; top: number; width: number; height: number } | null>(null);
/** Drag over an empty part of the timeline to pick what the box touches. A click moves the playhead there. */
function box(e: PointerEvent): void {
  const el = scroller.value!;
  const spot = (n: { clientX: number; clientY: number }): [number, number] => {
    const r = el.getBoundingClientRect();
    return [n.clientX - r.left + el.scrollLeft, n.clientY - r.top + el.scrollTop];
  };
  const from = spot(e);
  const before = e.shiftKey || e.metaKey || e.ctrlKey ? B.findAllSelected() : [];
  let last: PointerEvent = e;
  let frame = 0;
  const draw = (): void => {
    const r = el.getBoundingClientRect();
    const [bx, by] = spot(last);
    const to: [number, number] = [Math.max(HEAD.value, bx), Math.max(24, by)];
    const left = Math.min(from[0], to[0]);
    const top = Math.min(from[1], to[1]);
    const right = Math.max(from[0], to[0]);
    const bottom = Math.max(from[1], to[1]);
    lasso.value = { left, top, width: right - left, height: bottom - top };
    const hit = new Set<number>();
    for (const row of rows.value) {
      if (row.locked) {
        continue;
      }
      const line = el.querySelector(`[data-row='${row.id}']`)?.getBoundingClientRect();
      if (!line) {
        continue;
      }
      const y = line.top - r.top + el.scrollTop;
      if (y + line.height - 3 <= top || y + 3 >= bottom) {
        continue;
      }
      for (const c of row.all) {
        if (HEAD.value + x(c.start) < right && HEAD.value + x(c.start + c.duration) > left) {
          hit.add(c.id);
        }
      }
    }
    const all = [...new Set([...before, ...(last.altKey ? hit : E.cuts.families([...hit]))])];
    const now = B.findAllSelected();
    if (all.length !== now.length || all.some((id) => !now.includes(id))) {
      engine.store.select(all);
    }
  };
  // Keep going past the edge of the window.
  const push = (): void => {
    const r = el.getBoundingClientRect();
    const over = (v: number, low: number, high: number): number =>
      v < low ? v - low : v > high ? v - high : 0;
    const dx = over(last.clientX, r.left + HEAD.value, r.right - 12);
    const dy = over(last.clientY, r.top + 24, r.bottom - 8);
    if (dx || dy) {
      el.scrollLeft += Math.sign(dx) * Math.min(18, Math.abs(dx) / 3 + 2);
      el.scrollTop += Math.sign(dy) * Math.min(12, Math.abs(dy) / 3 + 2);
      draw();
    }
    frame = requestAnimationFrame(push);
  };
  track(
    e,
    (n) => {
      last = n;
      if (!frame) {
        frame = requestAnimationFrame(push);
      }
      ui.setGlobalStateValue('nle.gap', null);
      draw();
    },
    (moved) => {
      cancelAnimationFrame(frame);
      lasso.value = null;
      if (!moved && !before.length && page.value !== null) {
        if (B.isPlaying(page.value)) {
          B.setPlaying(page.value, false);
        }
        B.setPlaybackTime(page.value, Math.min(total.value, timeAt(e)));
      }
    },
  );
}
function grab(e: PointerEvent, row: Row, clip: Clip): void {
  if (e.button !== 0 || row.locked) {
    return;
  }
  // The track select tools take everything on one side; the same press can then drag it all.
  const sweep = e.pointerType !== 'touch' && ['forward', 'backward', 'track'].includes(tool.value);
  if (sweep) {
    sweepFrom(e, timeAt(e), row.id);
    clip = { ...clip, selected: true };
  } else if (e.pointerType !== 'touch' && useTool(e, clip)) {
    return;
  }
  if ((!sweep && e.shiftKey) || e.metaKey || e.ctrlKey) {
    toggleClip(clip.id, e.altKey);
    return;
  }
  if (several.value && (!clip.selected || e.pointerType !== 'touch')) {
    (e.currentTarget as HTMLElement).addEventListener('pointerup', () => toggleClip(clip.id, false), {
      once: true,
    });
    return;
  }
  if (e.pointerType === 'touch' && !clip.selected) {
    // A first touch selects or scrolls; a selected clip can then be dragged.
    (e.currentTarget as HTMLElement).addEventListener('pointerup', (u) => pick(clip.id, u), { once: true });
    return;
  }
  if (!clip.selected) {
    pick(clip.id, e);
  }
  if (!B.isAllowedByScope(clip.id, 'timeline/change')) {
    return;
  }
  const ids = B.findAllSelected().filter((id) =>
    rows.value.some((r) => !r.locked && r.all.some((c) => c.id === id)),
  );
  const family = E.cuts.linked(clip.id);
  const single = ids.every((id) => family.includes(id));
  const mine = scroller.value!.querySelector(`[data-clip='${clip.id}']`)!.getBoundingClientRect();
  // A clip stays on its side of the line between picture and sound.
  const zone = [
    ...scroller.value!.querySelectorAll(`.row${clip.kind === 'audio' ? '.audio' : '.picture'}`),
  ].map((el) => el.getBoundingClientRect());
  const up = Math.min(...zone.map((z) => z.top)) - mine.top - (clip.kind === 'audio' ? 0 : 26);
  const down = Math.max(...zone.map((z) => z.bottom)) - mine.bottom + (clip.kind === 'audio' ? 40 : 0);
  // Several clips change tracks together, picture and sound each on their side.
  const lines = rows.value.filter(
    (r) => r.track && !r.locked && !r.auto && r.audio === (clip.kind === 'audio'),
  );
  const lineOf = (id: number): number => lines.findIndex((r) => r.all.some((c) => c.id === id));
  const going = ids.filter((id) => lineOf(id) >= 0);
  const at = going.map(lineOf);
  const topOf = (i: number): number =>
    scroller.value!.querySelector(`[data-row='${lines[i]!.id}']`)!.getBoundingClientRect().top;
  let climb = 0;
  const starts = ids.map((id) => ev.start(id));
  const ends = ids.map((id) => ev.end(id));
  const first = Math.min(...starts);
  const targets = edges(ids);
  track(
    e,
    (n) => {
      let d = Math.max(-first, (n.clientX - e.clientX) / scale.value);
      if (!row.auto) {
        d = Math.max(
          -first,
          d +
            snap(
              [...starts, ...ends].map((v) => v + d),
              targets,
              n,
            ),
        );
      }
      const over = (scroller.value!.getRootNode() as ShadowRoot)
        .elementsFromPoint(n.clientX, n.clientY)
        .find((el) => (el as HTMLElement).dataset?.row) as HTMLElement | undefined;
      const target = rows.value.find((r) => r.id === Number(over?.dataset.row));
      const fits = target?.track && target.audio === (clip.kind === 'audio') && !target.locked;
      const dy = single ? Math.min(down, Math.max(up, n.clientY - e.clientY)) : 0;
      const across = !!target && target.audio !== (clip.kind === 'audio');
      let falls: Map<number, number> | undefined;
      if (!single && going.includes(clip.id)) {
        const mid = mine.top + mine.height / 2 + n.clientY - e.clientY;
        const own = lineOf(clip.id);
        const near = lines.map((_, i) => Math.abs(topOf(i) + mine.height / 2 - mid));
        const want = near.indexOf(Math.min(...near)) - own;
        climb = Math.max(-Math.min(...at), Math.min(lines.length - 1 - Math.max(...at), want));
        falls = new Map(going.map((id, i) => [id, topOf(at[i]! + climb) - topOf(at[i]!)]));
      }
      drag.value = {
        ids,
        lead: clip.id,
        dx: d * scale.value,
        dy,
        ...(falls ? { down: falls } : {}),
        row: !single || target?.id === row.id || across ? null : fits ? target.id : 'new',
      };
    },
    (moved) => {
      const g = drag.value;
      drag.value = null;
      if (!moved || !g) {
        if (several.value) {
          toggleClip(clip.id, false);
        } else if (clip.selected && !single && !sweep) {
          pick(clip.id, e);
        }
        return;
      }
      const d = g.dx / scale.value;
      if (single) {
        place(
          clip.id,
          clip.start + d,
          g.row === null ? row : (rows.value.find((r) => r.id === g.row) ?? null),
          d,
        );
        // Linked clips keep their distance. On a magnetic track they follow by themselves.
        if (!ev.isAutoTrack(B.getParent(clip.id))) {
          ids.forEach((id, i) => {
            const own = rows.value.find((r) => r.all.some((c) => c.id === id));
            if (id !== clip.id && !ev.isAutoTrack(B.getParent(id))) {
              place(id, Math.max(0, starts[i]! + d), own ?? null, d);
            }
          });
        }
      }
      // Tracks count from the bottom up for picture, and downwards for sound.
      else {
        E.cuts.shift(ids, d, clip.kind === 'audio' ? { sound: climb } : { picture: -climb });
      }
      E.tidy();
    },
  );
}
/** Drop a clip at a time on a row, or on a new track when there is no row or no room. */
function place(id: number, at: number, row: Row | null, moved: number): void {
  const span = ev.duration(id);
  if (row?.auto) {
    const others = B.getChildren(row.id).filter((c) => c !== id);
    const middle = (c: number): number => ev.start(c) + ev.duration(c) / 2;
    const line = B.getParent(id) !== row.id ? at + span / 2 : moved > 0 ? at + span : at;
    B.insertChild(row.id, id, others.filter((c) => middle(c) < line).length);
    return;
  }
  if (row && !row.track) {
    E.startAt(id, at);
    return;
  }
  if (!row || !E.free(row.id, at, at + span, id)) {
    B.appendChild(E.newTrack(row ? B.getChildren(root.value!).indexOf(row.id) + 1 : undefined), id);
  } else if (B.getParent(id) !== row.id) {
    B.appendChild(row.id, id);
  }
  E.startAt(id, at);
}
function trim(e: PointerEvent, row: Row, clip: Clip, edge: 'start' | 'end'): void {
  if (e.button !== 0 || row.locked || !B.isAllowedByScope(clip.id, 'timeline/change')) {
    return;
  }
  e.stopPropagation();
  if (e.pointerType !== 'touch' && !['select', 'ripple', 'roll', 'rate'].includes(tool.value)) {
    useTool(e, clip);
    return;
  }
  if (!clip.selected) {
    B.select(clip.id);
  }
  const out = edge === 'start' ? clip.start : clip.start + clip.duration;
  if (tool.value === 'ripple' || (tool.value === 'select' && (e.metaKey || e.ctrlKey))) {
    work(e, E.cuts.ripple(clip.id, edge, e.altKey), out, [clip.id]);
    return;
  }
  if (tool.value === 'rate') {
    if (clip.media !== null) {
      work(e, E.cuts.stretch(clip.id, edge, e.altKey), out, [clip.id]);
    }
    return;
  }
  if (tool.value === 'roll') {
    rollAt(e, clip, edge);
    return;
  }
  const from = E.capture(clip.id);
  const at = edge === 'start' ? clip.start : clip.start + clip.duration;
  const targets = edges([clip.id]);
  const others = row.track && !row.auto ? row.all.filter((c) => c.id !== clip.id) : [];
  const wall =
    edge === 'start'
      ? Math.max(0, ...others.map((c) => c.start + c.duration).filter((v) => v <= at + 0.001))
      : Math.min(Infinity, ...others.map((c) => c.start).filter((v) => v >= at - 0.001));
  const with_ = E.cuts.partners(clip.id, edge, e.altKey).map((id) => E.capture(id));
  const reach = with_.map((p) => (edge === 'start' ? E.headRange(p, row.auto) : E.tailRange(p)));
  track(e, (n) => {
    let d = (n.clientX - e.clientX) / scale.value;
    d += snap([at + d], targets, n);
    if (!row.auto) {
      d = edge === 'start' ? Math.max(d, wall - at) : Math.min(d, wall - at);
    }
    for (const [low, high] of reach) {
      d = Math.min(high, Math.max(low, d));
    }
    const got = edge === 'start' ? E.trimStart(from, d) : E.trimEnd(from, d);
    for (const p of with_) {
      if (edge === 'start') {
        E.trimStart(p, got, row.auto);
      } else {
        E.trimEnd(p, got);
      }
    }
  });
}
function background(e: PointerEvent, row?: Row): void {
  if (chosen.value) {
    ui.setGlobalStateValue('nle.cut', null);
  }
  if (row && e.target === e.currentTarget && e.button === 0) {
    findGap(e, row);
  }
  if (e.pointerType === 'touch') {
    const el = e.currentTarget as HTMLElement;
    if (e.target === el) {
      el.addEventListener(
        'pointerup',
        (u) => {
          if (u.pointerId !== e.pointerId || page.value === null) {
            return;
          }
          engine.store.select([]);
          B.setPlaybackTime(page.value, Math.min(total.value, timeAt(u)));
        },
        { once: true },
      );
    }
    return;
  }
  if (e.target === e.currentTarget && e.button === 0) {
    if (!(e.shiftKey || e.metaKey || e.ctrlKey)) {
      engine.store.select([]);
    }
    if (['forward', 'backward', 'track'].includes(tool.value)) {
      sweepFrom(e, timeAt(e), row?.id);
      return;
    }
    box(e);
  }
}
// --- transitions ---
interface Cut {
  clip: number;
  side: Side3;
  start: number;
  length: number;
  label: string;
  sound: boolean;
  on: boolean;
}
const chosen = computed(() => {
  sdk.watchDocument();
  return picked(sdk);
});
const labelOf = (x: number | null): string => {
  if (x === null || !B.isValid(x)) {
    return '';
  }
  const type = B.getType(x).split('/').pop()!;
  return labelOfType(`transition/${type}`) ?? type.replace(/-/g, ' ').replace(/^./, (l) => l.toUpperCase());
};
function cutsOf(row: Row): Cut[] {
  return row.clips.flatMap((c) => {
    if (!B.isValid(c.id)) {
      return [];
    }
    const out: Cut[] = [];
    const { head, tail } = E.edges(c.id);
    const add = (side: Side3, start: number, length: number, label: string): void =>
      void out.push({
        clip: c.id,
        side,
        start,
        length,
        label,
        sound: row.audio,
        on: chosen.value?.clip === c.id && chosen.value.side === side,
      });
    if (head > 0) {
      add('head', c.start, head, row.audio ? 'Fade in' : labelOf(B.getEdgeTransition(c.id, 'head')));
    }
    if (tail > 0) {
      add(
        'tail',
        c.start + c.duration - tail,
        tail,
        row.audio ? 'Fade out' : labelOf(B.getEdgeTransition(c.id, 'tail')),
      );
    }
    if (c.transition !== null && c.overlap > 0) {
      add('join', c.start + c.duration - c.overlap, c.overlap, labelOf(c.transition));
    }
    return out;
  });
}
function takeCut(e: PointerEvent, k: Cut): void {
  e.stopPropagation();
  if (e.button > 0 && e.button !== 2) {
    return;
  }
  engine.store.select([]);
  ui.setGlobalStateValue('nle.gap', null);
  ui.setGlobalStateValue('nle.cut', { clip: k.clip, side: k.side });
  (scroller.value!.closest('.editor') as HTMLElement).focus({ preventScroll: true });
}
function cutMenu(e: MouseEvent, k: Cut): void {
  takeCut({ ...e, button: 2, stopPropagation: () => {} } as unknown as PointerEvent, k);
  e.preventDefault();
  e.stopPropagation();
  if (!ui.hasFeature('contextMenu')) {
    return;
  }
  const box = scroller.value!.closest('.editor')!.getBoundingClientRect();
  ui.setGlobalStateValue('nle.menu', { x: e.clientX - box.left, y: e.clientY - box.top, clip: null });
}
/** The outer end of a clip's own transition is still the end of the clip. */
function outer(e: PointerEvent, row: Row, k: Cut): void {
  const c = row.clips.find((x) => x.id === k.clip);
  if (c) {
    trim(e, row, c, k.side === 'head' ? 'start' : 'end');
  }
}
/** Drag an end of a transition to make it longer or shorter. */
function stretch(e: PointerEvent, k: Cut, end: 'left' | 'right'): void {
  if (e.button !== 0) {
    return;
  }
  takeCut(e, k);
  track(
    e,
    (n) => {
      const d = ((n.clientX - e.clientX) / scale.value) * (end === 'left' ? -1 : 1);
      const want = Math.max(0.05, k.length + d);
      if (k.side === 'join') {
        E.setTransitionDuration(k.clip, want);
      } else {
        E.setEdgeDuration(k.clip, k.side, want);
      }
      const now = k.side === 'join' ? B.getDuration(B.getTransition(k.clip)!) : E.edges(k.clip)[k.side];
      const r = scroller.value!.getBoundingClientRect();
      hint.value = {
        x: n.clientX - r.left + scroller.value!.scrollLeft + 12,
        y: n.clientY - r.top + scroller.value!.scrollTop - 26,
        text: `${now.toFixed(2)} s`,
      };
    },
    () => {
      hint.value = null;
    },
  );
}
// --- footage on its way in ---
interface Ghost {
  start: number;
  length: number;
  insert: boolean;
  name: string;
  /** A track, or a new one. */
  picture: number | 'new' | null;
  sound: number | 'new' | null;
}
const ghost = ref<Ghost | null>(null);
const ghostly = computed(() =>
  ghost.value
    ? { left: `${x(ghost.value.start)}px`, width: `${Math.max(3, x(ghost.value.length) - 1.5)}px` }
    : {},
);
function hover(item: Carried, e: Spot): boolean {
  const el = scroller.value!;
  const box = el.getBoundingClientRect();
  if (
    e.clientX < box.left ||
    e.clientX > box.right ||
    e.clientY < box.top ||
    e.clientY > box.bottom ||
    page.value === null
  ) {
    leave();
    return false;
  }
  if (box.right - e.clientX < 28) {
    el.scrollLeft += 14;
  } else if (e.clientX - box.left - HEAD.value < 28) {
    el.scrollLeft -= 14;
  }
  let start = timeAt(e);
  start = Math.max(0, start + snap([start, start + item.duration], edges([]), e));
  if (snapLine.value === null) {
    start = Math.round(start * fps()) / fps();
  }
  const end = start + item.duration;
  const hit = (el.getRootNode() as ShadowRoot)
    .elementsFromPoint(e.clientX, e.clientY)
    .map((n) => n.closest<HTMLElement>('[data-row]'))
    .find(Boolean);
  const under = rows.value.find((r) => String(r.id) === hit?.dataset.row) ?? null;
  const ruler = e.clientY < box.top + 24;
  const takes = (r: Row | null | undefined, audio: boolean): r is Row =>
    !!r && r.track && r.audio === audio && !r.locked;
  const room = (r: Row): boolean => r.auto || E.free(r.id, start, end, -1);
  const looks = item.kind !== 'audio' && item.take !== 'sound';
  const hears =
    item.kind === 'audio' ||
    (item.kind === 'video' &&
      item.take !== 'picture' &&
      item.sound &&
      (item.take === 'sound' || !!engine.editor.getSetting('timeline/separateAudio')));
  let insert = e.ctrlKey || e.metaKey;
  let picture: Ghost['picture'] = null;
  let sound: Ghost['sound'] = null;
  if (looks) {
    // Over a picture track: that one. Over sound, the main one. Over the ruler, or below everything without sound: a new one.
    const main = rows.value.find((r) => r.id === E.cuts.target('video'));
    const r = under ? (under.audio ? main : under) : ruler || !hears ? null : main;
    picture = takes(r, false) && (!item.safe || insert || room(r)) ? r.id : 'new';
    if (item.safe && takes(r, false) && r.auto) {
      insert = true;
    }
  }
  if (hears) {
    const r = under?.audio
      ? under
      : under || ruler
        ? rows.value.find((v) => takes(v, true) && !v.auto && room(v))
        : null;
    sound = takes(r, true) && (!item.safe || insert || room(r)) ? r.id : 'new';
  }
  ghost.value = { start, length: item.duration, insert, name: item.name, picture, sound };
  return true;
}
const leave = (): void => {
  ghost.value = null;
  snapLine.value = null;
};
const onto = (v: Ghost['picture']): number | undefined => (v === 'new' ? 0 : (v ?? undefined));
async function land(item: Carried): Promise<void> {
  const g = ghost.value;
  leave();
  if (!g) {
    return;
  }
  await sdk.commands.run('timeline.edit', {
    uri: item.uri,
    kind: item.kind,
    name: item.name,
    sourceIn: item.from,
    sourceOut: item.from + item.duration,
    ...(item.length ? { length: item.length } : {}),
    ...(item.width && item.height ? { width: item.width, height: item.height } : {}),
    recordIn: g.start,
    mode: g.insert ? 'insert' : 'overwrite',
    take: item.kind === 'audio' || !item.sound ? 'both' : item.take,
    ...(g.picture !== null ? { track: onto(g.picture) } : {}),
    ...(g.sound !== null ? { soundTrack: onto(g.sound) } : {}),
  });
}
onMounted(() => landings.set(sdk, { hover, leave, drop: land }));
onBeforeUnmount(() => landings.delete(sdk));

// --- markers ---
const marks = computed(() => {
  sdk.watchDocument();
  return engine.scene.getMarkers();
});
function grabMarker(e: PointerEvent, i: number): void {
  e.stopPropagation();
  if (e.button !== 0) {
    return;
  }
  const at = marks.value[i]!.time;
  const move = markerDrag(sdk, i, null);
  const targets = edges([]).filter((v) => Math.abs(v - at) > 1e-6);
  track(
    e,
    (n) => {
      const d = (n.clientX - e.clientX) / scale.value;
      const to = at + d + snap([at + d], targets, n);
      move(snapLine.value === null ? Math.round(to * fps()) / fps() : to);
    },
    (moved) => {
      if (!moved) {
        seekTo(at);
      }
    },
  );
}
/** Where a transition dragged in from the library would land: the nearest end of the clip under it. */
const aim = ref<{ clip: number; side: 'head' | 'tail'; start: number; length: number; row: number } | null>(
  null,
);
function over(e: DragEvent): void {
  if (!e.dataTransfer?.types.includes('application/x-nle-asset')) {
    return;
  }
  e.preventDefault();
  if (!e.dataTransfer.types.includes('application/x-nle-cut')) {
    const item = ui.getGlobalStateValue<Carried | null>('nle.lifted', null);
    if (item?.duration) {
      hover(item, e);
    }
    e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed === 'all' ? 'move' : 'copy';
    return;
  }
  e.stopPropagation();
  const at = timeAt(e);
  const y = e.clientY;
  const near = 10 / scale.value;
  const line = (scroller.value!.getRootNode() as ShadowRoot)
    .elementsFromPoint(e.clientX, y)
    .map((x) => x.closest<HTMLElement>('[data-row]'))
    .find(Boolean);
  const row = rows.value.find((r) => String(r.id) === line?.dataset.row);
  const c = row?.all
    .filter((x) => at >= x.start - near && at <= x.start + x.duration + near)
    .sort(
      (a, b) =>
        Math.abs(at - a.start - a.duration / 2) / a.duration -
        Math.abs(at - b.start - b.duration / 2) / b.duration,
    )[0];
  if (!row || !c) {
    aim.value = null;
    return;
  }
  const side = at < c.start + c.duration / 2 ? 'head' : 'tail';
  const length = Math.min(1, c.duration / 2);
  const touches = !row.audio && (side === 'tail' ? E.next(c.id) : E.previous(c.id)) !== null;
  const edge = side === 'head' ? c.start : c.start + c.duration;
  aim.value = {
    clip: c.id,
    side,
    row: row.id,
    length,
    start: touches ? edge - length / 2 : side === 'head' ? edge : edge - length,
  };
}
const outside = (e: DragEvent): void => {
  if (!scroller.value!.contains(e.relatedTarget as Node | null)) {
    aim.value = null;
    leave();
  }
};
function openClip(c: Clip): void {
  if (tool.value !== 'select') {
    return;
  }
  // Footage opens in the clip viewer, as in every editing program; the rest has only settings to show.
  if (!ui.model.phone && openInSource(sdk, c.id, sdk.clock.value - c.start)) {
    return;
  }
  if (!ui.hasFeature('inspector')) {
    return;
  }
  B.select(c.id);
  if (ui.model.phone) {
    ui.setGlobalStateValue('nle.side', 'design');
    ui.setGlobalStateValue('nle.sheet', 'design');
  } else {
    ui.setGlobalStateValue('nle.side', 'design');
  }
}
/** Places that are too loud, on their track and, for the mix, on the ruler. */
const peaks = computed(() => ui.getGlobalStateValue<readonly Peak[]>('nle.peaks', []));
const loudAt = (id: number | null): Peak[] => peaks.value.filter((p) => p.id === id);
const seekTo = (time: number): void => {
  if (page.value !== null) {
    B.setPlaybackTime(page.value, time);
  }
};
function join(clip: Clip): void {
  B.select(clip.id);
  if (clip.transition === null) {
    try {
      E.transition(clip.id, 'cross-fade');
      engine.editor.addUndoStep();
    } catch (e) {
      report(sdk, e);
      return;
    }
  }
  ui.setGlobalStateValue('nle.side', 'design');
  ui.setGlobalStateValue('nle.inspector.tab', 'motion');
  if (ui.model.phone) {
    ui.setGlobalStateValue('nle.sheet', 'design');
  }
}

/** Right-click: act on what is under the pointer, or on the selection when it is part of it. */
function menu(e: MouseEvent, clip: Clip | null): void {
  e.preventDefault();
  e.stopPropagation();
  if (!ui.hasFeature('contextMenu')) {
    return;
  }
  if (clip && !clip.selected) {
    pick(clip.id, e);
  }
  if (!clip) {
    engine.store.select([]);
  }
  const box = (scroller.value!.getRootNode() as ShadowRoot).querySelector('.editor')!.getBoundingClientRect();
  ui.setGlobalStateValue('nle.menu', {
    x: e.clientX - box.left,
    y: e.clientY - box.top,
    clip: clip?.id ?? null,
  });
}

// --- keyframes ---
const focus = computed(() => {
  sdk.watchDocument();
  const s = B.findAllSelected();
  return s.length === 1 &&
    ui.hasFeature('keyframes') &&
    ui.getGlobalStateValue('nle.timeline.lanes', ui.level === 2)
    ? s[0]!
    : null;
});
const lanes = computed(() => {
  sdk.watchDocument();
  return focus.value === null
    ? []
    : E.lanes(focus.value).map((l) => ({
        ...l,
        key: `${l.id}.${l.property}`,
        keys: B.getTimedKeyframes(l.id, l.property),
        name: laneName(l.property),
      }));
});
const graph = ref<string | null>(null);
const LANES: Record<string, string> = {
  'position/x': 'X',
  'position/y': 'Y',
  'transform/scale/x': 'Scale X',
  'transform/scale/y': 'Scale Y',
  'fill/color/value': 'Color',
};
function laneName(p: string): string {
  return (
    LANES[p] ??
    p
      .split('/')
      .pop()!
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/^./, (c) => c.toUpperCase())
  );
}
function moveKey(e: PointerEvent, id: number, property: string, index: number): void {
  e.stopPropagation();
  if (e.button !== 0) {
    return;
  }
  const keys = B.getTimedKeyframes(id, property);
  const start = ev.start(focus.value!);
  const limit = ev.duration(focus.value!);
  const key = keys[index]!;
  const targets = [
    sdk.clock.value,
    ...lanes.value.flatMap((l) =>
      l.keys
        .filter((_, i) => l.id !== id || l.property !== property || i !== index)
        .map((k) => start + k.time),
    ),
  ];
  track(
    e,
    (n) => {
      let time = key.time + (n.clientX - e.clientX) / scale.value;
      time = Math.min(limit, Math.max(0, time + snap([start + time], targets, n)));
      B.setTimedKeyframes(
        id,
        property,
        [...keys.filter((k, i) => i !== index && Math.abs(k.time - time) > 0.002), { ...key, time }].sort(
          (a, b) => a.time - b.time,
        ),
      );
    },
    (moved) => {
      if (!moved) {
        B.setPlaybackTime(page.value!, start + key.time);
      }
    },
  );
}
async function showCurve(key: string, e: MouseEvent): Promise<void> {
  const row = (e.currentTarget as HTMLElement).closest('.row');
  graph.value = graph.value === key ? null : key;
  await nextTick();
  row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function removeKey(id: number, property: string, index: number): void {
  const keys = B.getTimedKeyframes(id, property).filter((_, i) => i !== index);
  if (keys.length) {
    B.setTimedKeyframes(id, property, keys);
  } else {
    B.removeKeyframes(id, property);
  }
  engine.editor.addUndoStep();
}
function toggle(row: Row, what: 'mute' | 'solo' | 'hide' | 'lock', e?: MouseEvent): void {
  // With Ctrl or ⌘ it is this track alone, and again puts the others back.
  if (what !== 'lock' && (e?.ctrlKey || e?.metaKey) && (what === 'hide' || (row.audio && row.track))) {
    E.soloTrack(row.id);
  } else if (what === 'hide') {
    B.setVisible(row.id, row.hidden);
    if (B.hasMetadata(row.id, 'nle/solo-picture') && B.getMetadata(row.id, 'nle/solo-picture') === 'hidden') {
      B.removeMetadata(row.id, 'nle/solo-picture');
    }
  } else if (what === 'solo') {
    B.setBool(row.id, 'playback/solo', !row.solo);
  } else if (what === 'lock') {
    for (const id of new Set([row.id, ...row.all.map((c) => c.id)])) {
      B.setBool(id, 'selectionEnabled', row.locked);
    }
  } else {
    B.setMuted(row.track ? row.id : row.media!, !row.muted);
  }
  engine.editor.addUndoStep();
}
const tip = (what: string, alone: string): string =>
  alone && !ui.model.phone ? `${t(what)}. ${MAC ? '⌘' : 'Ctrl+'}${t('click')} ${t(alone)}` : t(what);
/** Audio tracks carry M and S, the way editors know them. */
const lettered = (row: Row): boolean => ui.level === 2 && !ui.model.phone && row.audio && row.track;
const soloed = computed(() => rows.value.some((r) => r.solo));
/** A name starts after the transition into its clip, where it can be read. */
const lead = (l: Clip[], n: number): number => {
  const c = l[n]!;
  const before = l[n - 1];
  const over = before ? before.start + before.duration - c.start : 0;
  return over > 0.01 && x(over) < x(c.duration) - 30 ? x(over) : 0;
};
async function drop(e: DragEvent): Promise<void> {
  const data = e.dataTransfer?.getData('application/x-nle-asset');
  const at = timeAt(e);
  const g = ghost.value;
  leave();
  if (!data) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const many = ui.getGlobalStateValue<Carried | null>('nle.lifted', null)?.many ?? null;
  try {
    const a = JSON.parse(data) as CompleteAssetResult;
    // Effects, transitions and animations belong to a clip: the one they are dropped on.
    if (/\.(effect|transition|animation)$/.test(a.context.sourceId)) {
      const cut = a.context.sourceId.endsWith('.transition') ? aim.value : null;
      const on =
        cut?.clip ?? Number((e.target as HTMLElement).closest<HTMLElement>('[data-clip]')?.dataset.clip);
      aim.value = null;
      if (!on) {
        ui.showNotification('Drop it on a clip');
        return;
      }
      B.select(on);
      await engine.asset.apply(a.context.sourceId, {
        ...a,
        payload: { ...a.payload, ...(cut ? { side: cut.side } : {}) },
      } as CompleteAssetResult);
      engine.editor.addUndoStep();
      return;
    }
    // Several go one after another. On insert each makes its own room.
    let from = g?.start ?? at;
    for (const one of many ?? [a]) {
      const id = await applyDropped(sdk, one);
      if (id === undefined) {
        continue;
      }
      if (g) {
        E.cuts.arrive(id, from, g.insert ? 'insert' : 'overwrite', {
          picture: onto(g.picture),
          sound: onto(g.sound),
        });
      } else {
        for (const c of E.cuts.linked(id)) {
          E.startAt(c, from);
        }
      }
      if (g?.picture === 'new' && B.getType(id).endsWith('/audio') === false) {
        g.picture = B.getParent(id);
      }
      from = ev.end(id);
    }
    engine.editor.addUndoStep();
  } catch (x) {
    report(sdk, x);
  }
}
</script>

<template>
  <div
    ref="scroller"
    class="tracks"
    :class="`tool-${tool}`"
    :style="{ '--head': `${HEAD}px` }"
    @pointerdown.capture="view"
    @wheel="wheel"
    @touchstart="touch"
    @touchmove="touch"
    @touchend="pinch = null"
    @scroll="left = scroller!.scrollLeft"
    @dragover="over"
    @dragleave="outside"
    @drop="drop"
  >
    <div class="lengths" :style="{ width: `${HEAD + x(length)}px` }">
      <div class="ruler">
        <div class="corner"><Area :sdk name="timeline-corner" single></Area></div>
        <Area :sdk name="timeline-ruler" single>
          <div
            class="scale"
            :style="{ '--minor': `${minor}px` }"
            @pointerdown="scrub"
            @contextmenu="markerMenu(sdk, $event, { index: null, uri: null, time: timeAt($event) })"
          >
            <i
              v-if="range"
              class="range"
              :style="{ left: `${x(range.start)}px`, width: `${x(range.end - range.start)}px` }"
            />
            <span v-for="k in ticks" :key="k.at" :style="{ left: `${x(k.at)}px` }"
              ><b>{{ k.label }}</b></span
            >
            <button
              v-for="p in loudAt(page)"
              :key="p.start"
              type="button"
              class="loud"
              :style="{ left: `${x(p.start)}px`, width: `${Math.max(4, x(p.end - p.start))}px` }"
              :title="`${t('The mix is too loud here')}: +${p.over.toFixed(1)} dB`"
              @pointerdown.stop
              @click="seekTo(p.start)"
            />
            <template v-for="(m, i) in marks" :key="i"
              ><i
                v-if="m.duration"
                class="reach"
                :style="{ left: `${x(m.time)}px`, width: `${x(m.duration)}px`, '--c': colorOfMarker(m) }" />
              <button
                type="button"
                class="marker"
                tabindex="-1"
                :style="{ left: `${x(m.time)}px`, '--c': colorOfMarker(m) }"
                :title="m.name"
                :data-about="m.note"
                :aria-label="m.name"
                :data-marker="i"
                @pointerdown="grabMarker($event, i)"
                @dblclick.stop="editMarker(sdk, i)"
                @contextmenu="markerMenu(sdk, $event, { index: i, uri: null, time: m.time })"
            /></template>
          </div>
        </Area>
        <b
          class="cap"
          :style="{ transform: `translateX(${HEAD + x(sdk.clock.value)}px)` }"
          @pointerdown="scrub"
        />
      </div>
      <CaptionLane v-if="ui.hasFeature('captions')" :sdk :scale :left :width :head="HEAD" />
      <div v-if="ghost?.picture === 'new'" class="row">
        <div class="head">
          <span class="name">{{ t('New track') }}</span>
        </div>
        <div class="lane">
          <div class="ghost" :class="{ insert: ghost.insert }" :style="ghostly">{{ ghost.name }}</div>
        </div>
      </div>
      <template v-for="(row, i) in rows" :key="row.id">
        <div
          v-if="row.audio && i > 0 && !rows[i - 1]!.audio"
          class="line"
          role="separator"
          :aria-label="t('Audio')"
        />
        <div
          class="row"
          :class="{
            audio: row.audio,
            picture: !row.audio,
            target: drag?.row === row.id,
            dim: row.hidden,
            silent: row.audio && ((lettered(row) && row.muted) || (soloed && !row.solo)),
            locked: row.locked,
          }"
          :data-row="row.id"
        >
          <div class="head">
            <Area
              :sdk
              name="timeline-track-header"
              :data="{
                id: row.id,
                name: row.name,
                muted: row.muted,
                solo: row.solo,
                hidden: row.hidden,
                locked: row.locked,
              }"
            >
              <span class="tag">{{ row.tag }}</span><span class="name" :title="row.name">{{
                t(row.name)
              }}</span>
              <template v-if="ui.hasFeature('trackControls')">
                <button
                  v-if="!ui.model.phone"
                  type="button"
                  :class="{ on: row.locked }"
                  :aria-label="t(row.locked ? 'Unlock track' : 'Lock track')"
                  :title="t(row.locked ? 'Unlock track' : 'Lock track')"
                  @click="toggle(row, 'lock')"
                >
                  <Icon :name="row.locked ? 'lock' : 'unlock'" :sdk="sdk" />
                </button>
                <template v-if="lettered(row)">
                  <button
                    type="button"
                    class="letter mute"
                    :class="{ on: row.muted }"
                    :aria-pressed="row.muted"
                    :aria-label="t(row.muted ? 'Unmute track' : 'Mute track')"
                    :title="
                      tip(
                        row.muted ? 'Unmute track' : 'Mute track',
                        row.audio && row.track ? 'to hear only this' : '',
                      )
                    "
                    @click="toggle(row, 'mute', $event)"
                  >
                    M
                  </button>
                  <button
                    type="button"
                    class="letter solo"
                    :class="{ on: row.solo }"
                    :aria-pressed="row.solo"
                    :aria-label="t('Solo track')"
                    :title="tip('Solo track', 'to hear only this')"
                    @click="toggle(row, 'solo', $event)"
                  >
                    S
                  </button>
                </template>
                <button
                  v-else-if="row.media !== null && (!ui.model.phone || row.audio)"
                  type="button"
                  :class="{ on: row.muted }"
                  :aria-label="t(row.muted ? 'Unmute track' : 'Mute track')"
                  :title="
                    tip(
                      row.muted ? 'Unmute track' : 'Mute track',
                      row.audio && row.track ? 'to hear only this' : '',
                    )
                  "
                  @click="toggle(row, 'mute', $event)"
                >
                  <Icon :name="row.muted ? 'mute' : 'volume'" :sdk="sdk" />
                </button>
                <button
                  v-if="!row.audio"
                  type="button"
                  class="eye"
                  :class="{ on: row.hidden || row.alone, alone: row.alone }"
                  :aria-label="t(row.hidden ? 'Show track' : 'Hide track')"
                  :title="tip(row.hidden ? 'Show track' : 'Hide track', 'to see only this')"
                  @click="toggle(row, 'hide', $event)"
                >
                  <Icon :name="row.hidden ? 'eyeOff' : 'eye'" :sdk="sdk" />
                </button>
              </template>
            </Area>
          </div>
          <div class="lane" @pointerdown="background($event, row)" @contextmenu="menu($event, null)">
            <i
              v-if="root !== page"
              class="span"
              :style="{ left: `${x(ev.start(root!))}px`, width: `${x(ev.duration(root!))}px` }"
            />
            <i
              v-if="gap?.track === row.id"
              class="gap"
              :style="{ left: `${x(gap.start)}px`, width: `${x(gap.end - gap.start)}px` }"
            />
            <Strip
              v-if="row.narrow.length"
              :spans="row.narrow"
              :kind-of="kindOf"
              :scale
              :from="Math.max(0, reach.from)"
              :to="Math.min(reach.to, length)"
              @pointerdown="pickNarrow($event, row)"
              @contextmenu="pickNarrow($event, row)"
            />
            <div
              v-for="(c, n) in row.clips"
              :key="c.id"
              class="clip"
              :class="[
                c.kind,
                {
                  fixed: !B.isAllowedByScope(c.id, 'timeline/change'),
                  open: B.isPlaceholderEnabled(c.id),
                  selected: c.selected,
                  grouped: c.grouped,
                  original: c.reuse === 'original',
                  copy: c.reuse === 'copy',
                  dim: c.hidden,
                  dragging: drag?.ids.includes(c.id),
                  labeled: c.tone,
                  broken: c.error,
                  working: c.job,
                  unfinished: c.unfinished,
                },
              ]"
              :data-clip="c.id"
              role="button"
              :aria-label="c.name"
              :aria-pressed="c.selected"
              :title="c.error ?? undefined"
              :style="{
                '--tone': c.tone ?? undefined,
                left: `${x(c.start)}px`,
                width: `${Math.max(3, x(c.duration) - 1.5)}px`,
                transform: drag?.ids.includes(c.id)
                  ? `translate(${drag.dx}px,${drag.down?.get(c.id) ?? (c.id === drag.lead ? drag.dy : 0)}px)`
                  : undefined,
              }"
              @pointerdown="grab($event, row, c)"
              @contextmenu="menu($event, c)"
              @dblclick="c.kind === 'nest' ? E.enter(c.id) : openClip(c)"
            >
              <Area
                :sdk
                name="timeline-clip"
                :data="{
                  id: c.id,
                  kind: c.kind,
                  name: c.name,
                  start: c.start,
                  duration: c.duration,
                  selected: c.selected,
                  width: x(c.duration),
                  job: c.job,
                }"
              >
                <ClipArt
                  v-if="c.media !== null || c.kind === 'image'"
                  :id="c.id"
                  :sdk
                  :kind="c.kind"
                  :scale
                  :left
                  :width
                />
                <i
                  v-if="c.job"
                  class="fillup"
                  :class="{ busy: c.job.progress === undefined }"
                  :style="c.job.progress === undefined ? {} : { width: `${c.job.progress * 100}%` }"
                />
                <span class="title" :style="{ paddingLeft: `${lead(row.clips, n) + 7}px` }"
                  ><Icon v-if="c.reuse" name="reuse" :sdk="sdk" :class="['reuse', c.reuse]" /><Icon
                    v-if="c.grouped"
                    name="group"
                    :sdk="sdk"
                  /><Icon v-if="c.linked" name="link" :sdk="sdk" /><Icon
                    v-if="c.error || c.unfinished"
                    name="warning"
                    :sdk="sdk"
                  />{{ c.name
                  }}<small v-if="c.job || c.unfinished">{{
                    c.job ? c.job.text : t('Didn’t finish')
                  }}</small></span
                >
              </Area>
              <i
                v-for="m in c.marks"
                :key="m.index"
                class="spot"
                :style="{ left: `${x(m.at)}px`, '--c': colorOfMarker(m.marker) }"
                :title="m.marker.name"
                :data-about="m.marker.note"
                :data-spot="m.index"
                @pointerdown.stop="$event.button === 0 && (pick(c.id, $event), seekTo(c.start + m.at))"
                @dblclick.stop="editMarker(sdk, m.index, E.markers.uriOf(c.id))"
                @contextmenu="
                  markerMenu(sdk, $event, { index: m.index, uri: E.markers.uriOf(c.id), time: m.marker.time })
                "
              />
              <span class="trim start" @pointerdown="trim($event, row, c, 'start')" /><span
                class="trim end"
                @pointerdown="trim($event, row, c, 'end')"
              />
            </div>
            <button
              v-for="p in loudAt(row.id)"
              :key="`loud${p.start}`"
              type="button"
              class="loud"
              :style="{ left: `${x(p.start)}px`, width: `${Math.max(4, x(p.end - p.start))}px` }"
              :title="`${t('Too loud here')}: +${p.over.toFixed(1)} dB`"
              @pointerdown.stop
              @click="seekTo(p.start)"
            />
            <div
              v-for="k in cutsOf(row)"
              :key="`cut${k.clip}${k.side}`"
              class="blend"
              :class="[k.side === 'join' ? 'both' : k.side, { on: k.on, sound: k.sound }]"
              :data-cut="k.side"
              role="button"
              :aria-label="t(k.label)"
              :aria-pressed="k.on"
              :title="`${t(k.label)}, ${k.length.toFixed(2)} s`"
              :data-about="t('Drag an end to change its length. Delete removes it')"
              :style="{ left: `${x(k.start)}px`, width: `${Math.max(8, x(k.length))}px` }"
              @pointerdown="takeCut($event, k)"
              @dblclick.stop="ui.setGlobalStateValue('nle.side', 'design')"
              @contextmenu="cutMenu($event, k)"
            >
              <span v-if="x(k.length) > 54">{{ t(k.label) }}</span>
              <i v-if="k.side === 'head'" class="pull left outer" @pointerdown="outer($event, row, k)" /><i
                v-if="k.side === 'tail'"
                class="pull right outer"
                @pointerdown="outer($event, row, k)"
              />
              <i v-if="k.side !== 'head'" class="pull left" @pointerdown="stretch($event, k, 'left')" /><i
                v-if="k.side !== 'tail'"
                class="pull right"
                @pointerdown="stretch($event, k, 'right')"
              />
            </div>
            <div
              v-if="ghost && (ghost.picture === row.id || ghost.sound === row.id)"
              class="ghost"
              :class="{ insert: ghost.insert }"
              :style="ghostly"
            >
              {{ ghost.name }}
            </div>
            <i
              v-if="aim?.row === row.id"
              class="aim"
              :style="{ left: `${x(aim.start)}px`, width: `${x(aim.length)}px` }"
            />
            <button
              v-for="c in row.audio || !ui.hasFeature('transitions')
                ? []
                : row.clips.filter((k) => k.join && k.transition === null && x(k.duration) > 50)"
              :key="`join${c.id}`"
              type="button"
              class="join"
              :class="{ set: c.transition !== null }"
              :aria-label="t(c.transition === null ? 'Add transition' : 'Edit transition')"
              :title="t(c.transition === null ? 'Add transition' : 'Edit transition')"
              :style="{ left: `${x(c.start + c.duration - c.overlap / 2)}px` }"
              @pointerdown.stop
              @click="join(c)"
            >
              <Icon :name="c.transition === null ? 'plus' : 'transition'" :sdk="sdk" />
            </button>
          </div>
        </div>
        <template v-if="focus !== null && row.all.some((c) => c.id === focus)">
          <div v-for="l in lanes" :key="l.key" class="row keys" :class="{ graph: graph === l.key }">
            <div class="head">
              <span class="name">{{ t(l.name) }}</span>
              <button
                v-if="l.keys[0]?.value.type === 'Float'"
                type="button"
                :class="{ on: graph === l.key }"
                :aria-label="t('Show curve')"
                :title="t('Show curve')"
                @click="showCurve(l.key, $event)"
              >
                <Icon name="curve" :sdk="sdk" />
              </button>
            </div>
            <div class="lane">
              <Curve
                v-if="graph === l.key"
                :id="l.id"
                :sdk
                :property="l.property"
                :start="ev.start(focus)"
                :duration="ev.duration(focus)"
                :scale
              />
              <template v-else>
                <i
                  class="span"
                  :style="{ left: `${x(ev.start(focus))}px`, width: `${x(ev.duration(focus))}px` }"
                />
                <button
                  v-for="(k, i) in l.keys"
                  :key="i"
                  type="button"
                  class="key"
                  :class="k.easing?.type"
                  :style="{ left: `${x(ev.start(focus) + k.time)}px` }"
                  :aria-label="`${l.name} ${k.time.toFixed(2)}s`"
                  :title="t('Drag to move, double-click to remove')"
                  @pointerdown="moveKey($event, l.id, l.property, i)"
                  @dblclick="removeKey(l.id, l.property, i)"
                />
              </template>
            </div>
          </div>
        </template>
      </template>
      <div v-if="ghost?.sound === 'new'" class="row audio">
        <div class="head">
          <span class="name">{{ t('New track') }}</span>
        </div>
        <div class="lane">
          <div class="ghost" :class="{ insert: ghost.insert }" :style="ghostly">{{ ghost.name }}</div>
        </div>
      </div>
      <div class="row rest">
        <div class="head" />
        <div class="lane" @pointerdown="background" @contextmenu="menu($event, null)">
          <span v-if="!rows.length">{{ t('Your timeline is empty') }}</span>
        </div>
      </div>
      <div v-if="drag?.row === 'new'" class="fresh">{{ t('Release for a new track') }}</div>
      <div
        v-if="lasso"
        class="marquee lasso"
        :style="{
          left: `${lasso.left}px`,
          top: `${lasso.top}px`,
          width: `${lasso.width}px`,
          height: `${lasso.height}px`,
        }"
      />
      <span v-if="hint" class="hint" :style="{ left: `${hint.x}px`, top: `${hint.y}px` }">{{
        hint.text
      }}</span>
      <i v-if="snapLine !== null" class="snapline" :style="{ left: `${HEAD + x(snapLine)}px` }" />
      <template v-for="p in sdk.project.state.people" :key="p.id"
        ><i
          v-if="p.time !== undefined"
          class="other"
          :title="p.name"
          :style="{ left: `${HEAD + x(p.time)}px`, background: p.color ?? '#6f8cff' }"
      /></template>
      <div class="playhead" :style="{ transform: `translateX(${HEAD + x(sdk.clock.value)}px)` }" />
    </div>
  </div>
</template>
