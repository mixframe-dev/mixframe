<script setup lang="ts">
/** Everything that can be set on the selected clip, with its keyframes beside it on a timeline of their own. */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { CompleteAssetResult } from '../../scene/api/asset';
import { sortable } from '../../editor/components/reorder';
import { labelOfType } from '../../scene/effects/custom-effects';
import { BLEND_MODES, propertiesOf } from '../../scene/document/schema';
import type { Color, Keyframe, KeyframeEasing } from '../../scene/document/types';
import { cssColor, Icon, NumberField, report } from '../../editor/components/builder';
import Curve from '../../editor/components/Curve.vue';
import Deck from '../playback/Deck.vue';
import { fpsOf } from '../timeline/marks';
import type { Mixframe } from '../../editor/sdk';
import Timecode from '../../editor/components/Timecode.vue';
import Zoomer from '../../editor/components/Zoomer.vue';
type Id = number;
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, edits: E, ui } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
const t = (s: string): string => sdk.i18n.translate(s);
const DEG = 180 / Math.PI;
const words = (s: string): string =>
  s
    .split('/')
    .pop()!
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
/** One line. Several properties move together, such as X and Y, and share their keyframes. */
interface Part {
  property: string;
  /** Written to as well. */
  also?: string[];
  factor: number;
  unit?: string | undefined;
  min?: number | undefined;
  max?: number | undefined;
  step: number;
  prefix?: string;
}
interface Row {
  key: string;
  block: Id;
  label: string;
  kind: 'number' | 'color' | 'bool' | 'enum';
  parts: Part[];
  all: string[];
  keyed: boolean;
  values?: readonly string[] | undefined;
  set?: (v: number) => void;
}
interface Group {
  id: string;
  title: string;
  rows: Row[];
  block: Id;
  on?: { get: boolean; set: (v: boolean) => void } | undefined;
  effect?: number | undefined;
  mask?: number | undefined;
}
const typeOf = (id: Id): string => B.getType(id).slice(13);
const kind = (id: Id): string => B.getType(id).split('/').pop()!;
const clip = computed<{ picture: Id | null; sound: Id | null; main: Id } | null>(() => {
  sdk.watchDocument();
  const s = B.findAllSelected();
  if (!s.length) {
    return null;
  }
  const family = E.cuts.linked(s[0]!);
  if (s.some((x) => !family.includes(x))) {
    return null;
  }
  const sound = family.find((x) => kind(x) === 'audio') ?? null;
  const picture = family.find((x) => kind(x) !== 'audio') ?? null;
  return { picture, sound, main: picture ?? sound! };
});
const start = computed(() => {
  sdk.watchDocument();
  return clip.value ? ev.start(clip.value.main) : 0;
});
const length = computed(() => {
  sdk.watchDocument();
  return clip.value ? ev.duration(clip.value.main) : 0;
});
const now = computed(() => sdk.clock.value - start.value);
const fps = computed(() => {
  sdk.watchDocument();
  return fpsOf(sdk);
});
function row(
  block: Id,
  label: string,
  parts: (Partial<Part> & { property: string })[],
  more: Partial<Row> = {},
): Row | null {
  const table = propertiesOf(typeOf(block));
  const d = table[parts[0]!.property];
  if (!d || d.type === 'Struct' || d.type === 'String') {
    return null;
  }
  const list = parts.map((p): Part => {
    const k = p.factor ?? 1;
    const q = table[p.property]!;
    return {
      factor: k,
      min: q.min === undefined ? undefined : q.min * k,
      max: q.max === undefined ? undefined : q.max * k,
      step:
        q.type === 'Int'
          ? 1
          : q.min !== undefined && q.max !== undefined
            ? Math.max(0.01, ((q.max - q.min) * k) / 100)
            : 1,
      ...p,
    };
  });
  return {
    key: `${block}.${parts[0]!.property}`,
    block,
    label,
    kind: d.type === 'Color' ? 'color' : d.type === 'Bool' ? 'bool' : d.type === 'Enum' ? 'enum' : 'number',
    parts: list,
    all: list.flatMap((p) => [p.property, ...(p.also ?? [])]),
    keyed: d.animatable === true,
    values: d.values,
    ...more,
  };
}
const COLOR = [
  'temperature',
  'tint',
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'saturation',
  'vibrance',
  'hue',
  'amount',
  'lut/intensity',
];
const groups = computed<Group[]>(() => {
  sdk.watchDocument();
  const c = clip.value;
  if (!c) {
    return [];
  }
  const out: Group[] = [];
  const add = (
    id: string,
    title: string,
    block: Id,
    rows: (Row | null)[],
    more: Partial<Group> = {},
  ): void => {
    const l = rows.filter((x): x is Row => !!x);
    if (l.length || more.effect !== undefined) {
      out.push({ id, title, block, rows: l, ...more });
    }
  };
  const p = c.picture;
  if (p !== null) {
    const k = kind(p);
    const box = k === 'graphic';
    const visual = box || k === 'text' || k === 'group';
    if (visual) {
      const even =
        Math.abs(E.get<number>(p, 'transform/scale/x') - E.get<number>(p, 'transform/scale/y')) < 1e-6 &&
        !E.animated(p, 'transform/scale/y') === !E.animated(p, 'transform/scale/x');
      add('motion', 'Motion', p, [
        row(p, 'Position', [
          { property: 'position/x', prefix: 'X' },
          { property: 'position/y', prefix: 'Y' },
        ]),
        box
          ? row(p, 'Size', [
              { property: 'width', prefix: 'W' },
              { property: 'height', prefix: 'H' },
            ])
          : null,
        even
          ? row(p, 'Scale', [
              { property: 'transform/scale/x', also: ['transform/scale/y'], factor: 100, unit: '%' },
            ])
          : row(p, 'Scale', [
              { property: 'transform/scale/x', factor: 100, unit: '%', prefix: 'X' },
              { property: 'transform/scale/y', factor: 100, unit: '%', prefix: 'Y' },
            ]),
        row(p, 'Rotation', [{ property: 'rotation', factor: DEG, unit: '°' }]),
        row(p, 'Anchor', [
          { property: 'transform/anchor/x', factor: 100, unit: '%', prefix: 'X' },
          { property: 'transform/anchor/y', factor: 100, unit: '%', prefix: 'Y' },
        ]),
        row(p, 'Skew', [{ property: 'transform/skew', factor: DEG, unit: '°' }]),
      ]);
      if (
        B.getBool(p, 'pin/enabled') ||
        ['tilt/x', 'tilt/y'].some((q) => E.get<number>(p, q) !== 0 || E.animated(p, q))
      ) {
        const pins = B.getBool(p, 'pin/enabled')
          ? (
              [
                ['Top left', 'topLeft'],
                ['Top right', 'topRight'],
                ['Bottom right', 'bottomRight'],
                ['Bottom left', 'bottomLeft'],
              ] as const
            ).map(([l, c]) =>
              row(p, l, [
                { property: `pin/${c}/x`, factor: 100, unit: '%', prefix: 'X' },
                { property: `pin/${c}/y`, factor: 100, unit: '%', prefix: 'Y' },
              ]),
            )
          : [];
        add('perspective', '3D tilt and corner pin', p, [
          row(p, 'Tilt', [
            { property: 'tilt/x', factor: DEG, unit: '°', prefix: 'X' },
            { property: 'tilt/y', factor: DEG, unit: '°', prefix: 'Y' },
          ]),
          row(p, 'Camera distance', [{ property: 'tilt/distance', step: 0.1 }]),
          ...pins,
        ]);
      }
      add('opacity', 'Opacity', p, [
        row(p, 'Opacity', [{ property: 'opacity', factor: 100, unit: '%' }]),
        row(p, 'Blend mode', [{ property: 'blend/mode' }], {
          values: BLEND_MODES.filter((m) => m !== 'PassThrough'),
        }),
      ]);
      if (B.supportsModifiers(p)) {
        E.masks.list(p).forEach((m, i) => {
          const q = (n: string): string => `modifier/mask/${n}`;
          add(
            `mask${m}`,
            B.getName(m) || `${t('Mask')} ${i + 1}`,
            m,
            [
              row(m, 'Feather', [{ property: q('feather') }]),
              row(m, 'Opacity', [{ property: q('opacity'), factor: 100, unit: '%' }]),
              row(m, 'Position', [
                { property: q('x'), prefix: 'X' },
                { property: q('y'), prefix: 'Y' },
              ]),
              row(m, 'Scale', [
                { property: q('scaleX'), factor: 100, unit: '%', prefix: 'X' },
                { property: q('scaleY'), factor: 100, unit: '%', prefix: 'Y' },
              ]),
              row(m, 'Rotation', [{ property: q('rotation'), factor: DEG, unit: '°' }]),
              row(m, 'Inverted', [{ property: q('inverted') }]),
            ],
            { on: { get: B.getBool(m, q('enabled')), set: (v) => B.setBool(m, q('enabled'), v) } },
          );
        });
      }
    }
    const m = E.mediaOf(p);
    if (m !== null) {
      add('time', 'Time remapping', m, [
        row(m, 'Speed', [{ property: 'playback/speed', factor: 100, unit: '%', min: 1, step: 1 }], {
          set: (v) => {
            if (E.animated(m, 'playback/speed')) {
              E.set(m, 'playback/speed', v);
            } else {
              E.setSpeed(p, v);
            }
          },
        }),
      ]);
    }
    if (box && m !== null && B.getContentFillMode(p) === 'Crop') {
      add('crop', 'Crop', p, [
        row(p, 'Zoom', [{ property: 'crop/scaleRatio', factor: 100, unit: '%' }]),
        row(p, 'Move', [
          { property: 'crop/translationX', factor: 100, unit: '%', prefix: 'X' },
          { property: 'crop/translationY', factor: 100, unit: '%', prefix: 'Y' },
        ]),
        row(p, 'Rotation', [{ property: 'crop/rotation', factor: DEG, unit: '°' }]),
      ]);
    }
    if (k === 'text') {
      const f = B.getFill(p);
      add('text', 'Text', p, [
        row(p, 'Size', [{ property: 'text/fontSize' }]),
        row(p, 'Tracking', [{ property: 'text/letterSpacing', factor: 1000, step: 5 }]),
        row(p, 'Leading', [{ property: 'text/lineHeight', factor: 100, unit: '%' }]),
        f !== null && typeOf(f) === 'fill/color' ? row(f, 'Color', [{ property: 'fill/color/value' }]) : null,
      ]);
    }
    if (box && m === null) {
      const f = B.getFill(p);
      if (f !== null && typeOf(f) === 'fill/color') {
        add('fill', 'Fill', p, [row(f, 'Color', [{ property: 'fill/color/value' }])]);
      }
    }
    for (const [id, title, on, rows] of [
      [
        'stroke',
        'Stroke',
        'stroke/enabled',
        [
          ['Color', 'stroke/color'],
          ['Width', 'stroke/width'],
        ],
      ],
      [
        'shadow',
        'Shadow',
        'dropShadow/enabled',
        [
          ['Color', 'dropShadow/color'],
          ['Offset X', 'dropShadow/offset/x'],
          ['Offset Y', 'dropShadow/offset/y'],
          ['Blur', 'dropShadow/blurRadius/x'],
        ],
      ],
    ] as const) {
      if ((box || k === 'text') && B.getBool(p, on)) {
        add(
          id,
          title,
          p,
          rows.map(([l, q]) =>
            row(p, l, [
              { property: q, ...(q.endsWith('blurRadius/x') ? { also: ['dropShadow/blurRadius/y'] } : {}) },
            ]),
          ),
          { on: { get: true, set: (v) => B.setBool(p, on, v) } },
        );
      }
    }
    if (B.supportsEffects(p)) {
      B.getEffects(p).forEach((e, i) => {
        const type = typeOf(e);
        const table = propertiesOf(type);
        const names =
          type === 'effect/color'
            ? COLOR.map((n) => `effect/color/${n}`).concat(
                Object.keys(table).filter(
                  (n) =>
                    table[n]!.animatable && !COLOR.some((x) => n === `effect/color/${x}`) && E.animated(e, n),
                ),
              )
            : Object.keys(table).filter((n) => n !== 'effect/enabled');
        add(
          `fx${e}`,
          type === 'effect/color' ? 'Color' : (labelOfType(type) ?? words(type.replace(/_filter$/, ''))),
          e,
          names.map((n) => {
            const d = table[n]!;
            const percent = d.min !== undefined && d.max === 1;
            return row(e, words(n), [
              { property: n, ...(percent && d.type !== 'Int' ? { factor: 100, unit: '%' } : {}) },
            ]);
          }),
          {
            effect: i,
            on: { get: B.getBool(e, 'effect/enabled'), set: (v) => B.setBool(e, 'effect/enabled', v) },
          },
        );
      });
    }
  }
  const s =
    c.sound ??
    (p === null
      ? null
      : (() => {
          const m = E.mediaOf(p);
          return m !== null && !B.isMuted(m) ? m : null;
        })());
  if (s !== null) {
    add('volume', 'Volume', s, [
      row(s, 'Level', [{ property: 'playback/volume', factor: 100, unit: '%' }]),
      row(s, 'Gain', [{ property: 'sound/gain', unit: 'dB', step: 0.5 }]),
      row(s, 'Pan', [{ property: 'sound/pan', factor: 100 }]),
      row(s, 'Fade in', [{ property: 'playback/fadeIn/duration', unit: 's', step: 0.1 }]),
      row(s, 'Fade out', [{ property: 'playback/fadeOut/duration', unit: 's', step: 0.1 }]),
    ]);
  }
  return out;
});
const act = (f: () => unknown): void => {
  try {
    f();
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
};
const commit = (): void => engine.editor.addUndoStep();
const read = (r: Row, p: Part): number => (E.get<number>(r.block, p.property) ?? 0) * p.factor;
const write = (r: Row, p: Part, v: number): void => {
  if (r.set) {
    r.set(v / p.factor);
    return;
  }
  for (const q of [p.property, ...(p.also ?? [])]) {
    E.set(
      r.block,
      q,
      propertiesOf(typeOf(r.block))[q]?.type === 'Int' ? Math.round(v / p.factor) : v / p.factor,
    );
  }
};
const put = (r: Row, v: string | boolean | Color): void =>
  act(() => {
    for (const q of r.all) {
      E.set(r.block, q, v);
    }
  });
// --- keyframes ---
const SAME = 1e-3;
const near = (a: number, b: number): boolean => Math.abs(a - b) < SAME;
const timesOf = (r: Row): number[] =>
  r.keyed
    ? r.all
        .flatMap((q) => B.getTimedKeyframes(r.block, q).map((k) => k.time))
        .sort((a, b) => a - b)
        .filter((x, i, l) => i === 0 || !near(x, l[i - 1]!))
    : [];
const keys = computed(() => {
  sdk.watchDocument();
  return new Map(groups.value.flatMap((g) => g.rows.map((r) => [r.key, timesOf(r)] as const)));
});
const moving = (r: Row): boolean => keys.value.get(r.key)!.length > 0;
const here = (r: Row): boolean => r.all.some((q) => E.animated(r.block, q) && E.keyAtPlayhead(r.block, q));
/** The stopwatch: starts animating with a keyframe here, or stops and keeps the value of this moment. */
const clockwork = (r: Row): void =>
  act(() => {
    if (!moving(r)) {
      for (const q of r.all) {
        E.key(r.block, q);
      }
      return;
    }
    for (const q of r.all) {
      const v = E.get(r.block, q) as never;
      B.removeKeyframes(r.block, q);
      engine.asset.setAny(r.block, q, v);
    }
  });
const diamond = (r: Row): void =>
  act(() => {
    const on = here(r);
    for (const q of r.all) {
      if (E.keyAtPlayhead(r.block, q) === on) {
        E.toggleKey(r.block, q);
      }
    }
  });
const go = (s: number): void => {
  const p = engine.scene.getCurrentPage();
  if (p === null) {
    return;
  }
  if (B.isPlaying(p)) {
    B.setPlaying(p, false);
  }
  B.setPlaybackTime(p, start.value + Math.min(Math.max(0, length.value - 0.001), Math.max(0, s)));
};
const beside = (r: Row, way: 1 | -1): number | undefined => {
  const l = keys.value.get(r.key)!.filter((s) => (s - now.value) * way > 0.002);
  return way > 0 ? l[0] : l[l.length - 1];
};
const reset = (r: Row): void =>
  act(() => {
    for (const q of r.all) {
      if (E.animated(r.block, q)) {
        B.removeKeyframes(r.block, q);
      }
      const d = propertiesOf(typeOf(r.block))[q]!;
      if (r.set) {
        r.set(1);
      } else {
        engine.asset.setAny(r.block, q, d.default);
      }
    }
  });
const resetGroup = (g: Group): void =>
  act(() => {
    for (const r of g.rows) {
      if (!(g.id === 'motion' && /^(Position|Size)$/.test(r.label)) && !r.set) {
        for (const q of r.all) {
          if (E.animated(r.block, q)) {
            B.removeKeyframes(r.block, q);
          }
          engine.asset.setAny(r.block, q, propertiesOf(typeOf(r.block))[q]!.default);
        }
      }
    }
  });
const chosen = ref<{ row: string; time: number }[]>([]);
const isOn = (r: Row, s: number): boolean => chosen.value.some((k) => k.row === r.key && near(k.time, s));
const rowsBy = (): Map<string, Row> =>
  new Map(groups.value.flatMap((g) => g.rows.map((r) => [r.key, r] as const)));
watch(
  () => clip.value?.main,
  () => {
    chosen.value = [];
    look(0, length.value);
  },
);
const view = ref({ from: 0, to: 1 });
const lane = ref<HTMLElement>();
const wide = ref(200);
const root = ref<HTMLElement>();
let observer: ResizeObserver;
function look(a: number, span: number): void {
  const w = Math.min(length.value || 1, span);
  view.value = { from: Math.max(0, a), to: Math.max(0, a) + w };
}
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (lane.value?.clientWidth) {
      wide.value = lane.value.clientWidth;
    }
  });
  if (lane.value) {
    observer.observe(lane.value);
  }
});
onBeforeUnmount(() => observer.disconnect());
watch(lane, (el, old) => {
  if (old) {
    observer?.unobserve(old);
  }
  if (el) {
    observer?.observe(el);
  }
});
const scale = computed(() => wide.value / Math.max(1e-6, view.value.to - view.value.from));
const X = (s: number): number => (s - view.value.from) * scale.value;
function shiftKeys(
  from: Map<string, { r: Row; q: string; keys: Keyframe[]; picked: boolean[] }>,
  d: number,
): void {
  for (const { r, q, keys: l, picked } of from.values()) {
    const moved = l
      .filter((_, i) => picked[i])
      .map((k) => ({ ...k, time: Math.min(length.value, Math.max(0, k.time + d)) }));
    const stay = l.filter((k, i) => !picked[i] && !moved.some((m) => near(m.time, k.time)));
    B.setTimedKeyframes(
      r.block,
      q,
      [...stay, ...moved].sort((a, b) => a.time - b.time),
    );
  }
}
function grab(e: PointerEvent, r: Row, s: number): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  root.value?.focus({ preventScroll: true });
  if (e.shiftKey || e.metaKey || e.ctrlKey) {
    chosen.value = isOn(r, s)
      ? chosen.value.filter((k) => !(k.row === r.key && near(k.time, s)))
      : [...chosen.value, { row: r.key, time: s }];
    return;
  }
  if (!isOn(r, s)) {
    chosen.value = [{ row: r.key, time: s }];
  }
  const was = chosen.value.map((k) => ({ ...k }));
  const rows = rowsBy();
  const from = new Map<string, { r: Row; q: string; keys: Keyframe[]; picked: boolean[] }>();
  const low = -Math.min(...was.map((k) => k.time));
  const high = length.value - Math.max(...was.map((k) => k.time));
  for (const { row: k } of was) {
    const x = rows.get(k)!;
    for (const q of x.all) {
      if (!from.has(`${k}|${q}`)) {
        const l = B.getTimedKeyframes(x.block, q);
        from.set(`${k}|${q}`, {
          r: x,
          q,
          keys: l,
          picked: l.map((y) => was.some((w) => w.row === k && near(w.time, y.time))),
        });
      }
    }
  }
  const el = e.currentTarget as HTMLElement;
  let moved = false;
  const on = (n: PointerEvent): void => {
    if (!moved && Math.abs(n.clientX - e.clientX) < 3) {
      return;
    }
    moved = true;
    let d = Math.min(high, Math.max(low, (n.clientX - e.clientX) / scale.value));
    const to = s + d;
    if (!n.altKey && Math.abs(to - now.value) * scale.value < 7) {
      d = now.value - s;
    } else {
      d = Math.round((start.value + to) * fps.value) / fps.value - start.value - s;
    }
    d = Math.min(high, Math.max(low, d));
    shiftKeys(from, d);
    chosen.value = was.map((k) => ({ row: k.row, time: k.time + d }));
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', on);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', on);
      if (moved) {
        commit();
      } else {
        go(s);
      }
    },
    { once: true },
  );
}
const drop = (): void =>
  act(() => {
    const rows = rowsBy();
    for (const k of new Set(chosen.value.map((x) => x.row))) {
      const r = rows.get(k);
      if (!r) {
        continue;
      }
      for (const q of r.all) {
        const v = E.get(r.block, q) as never;
        const l = B.getTimedKeyframes(r.block, q).filter(
          (y) => !chosen.value.some((w) => w.row === k && near(w.time, y.time)),
        );
        if (l.length) {
          B.setTimedKeyframes(r.block, q, l);
        } else {
          B.removeKeyframes(r.block, q);
          engine.asset.setAny(r.block, q, v);
        }
      }
    }
    chosen.value = [];
  });
const ease = (easing: KeyframeEasing): void =>
  act(() => {
    const rows = rowsBy();
    for (const c of chosen.value) {
      const r = rows.get(c.row);
      if (r) {
        for (const q of r.all) {
          const i = B.getTimedKeyframes(r.block, q).findIndex((k) => near(k.time, c.time));
          if (i >= 0) {
            E.setEasing(r.block, q, i, easing);
          }
        }
      }
    }
  });
let copied: { type: string; property: string; at: number; key: Keyframe }[] = [];
function copy(): void {
  const rows = rowsBy();
  const first = Math.min(...chosen.value.map((c) => c.time));
  copied = chosen.value.flatMap((c) => {
    const r = rows.get(c.row);
    return r
      ? r.all.flatMap((q) => {
          const k = B.getTimedKeyframes(r.block, q).find((x) => near(x.time, c.time));
          return k ? [{ type: typeOf(r.block), property: q, at: c.time - first, key: k }] : [];
        })
      : [];
  });
}
const paste = (): void =>
  act(() => {
    const parts = groups.value.flatMap((g) => g.rows.map((r) => r.block));
    for (const c of copied) {
      const b = parts.find((x) => typeOf(x) === c.type);
      const s = Math.max(0, E.now() - start.value) + c.at;
      if (b === undefined || s > length.value + SAME) {
        continue;
      }
      B.setTimedKeyframes(
        b,
        c.property,
        [...B.getTimedKeyframes(b, c.property).filter((k) => !near(k.time, s)), { ...c.key, time: s }].sort(
          (x, y) => x.time - y.time,
        ),
      );
    }
  });
const marquee = ref<{ x: number; w: number; row: string } | null>(null);
/** Drag over an empty stretch of a line to pick its keyframes. */
function sweep(e: PointerEvent, r: Row): void {
  if (e.button !== 0) {
    return;
  }
  const el = e.currentTarget as HTMLElement;
  const box = el.getBoundingClientRect();
  const a = e.clientX - box.left;
  let b = a;
  const on = (n: PointerEvent): void => {
    b = Math.min(box.width, Math.max(0, n.clientX - box.left));
    marquee.value = { x: Math.min(a, b), w: Math.abs(b - a), row: r.key };
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', on);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', on);
      marquee.value = null;
      const [lo, hi] = [Math.min(a, b) - 4, Math.max(a, b) + 4];
      chosen.value =
        Math.abs(b - a) < 3
          ? []
          : keys.value
              .get(r.key)!
              .filter((s) => X(s) >= lo && X(s) <= hi)
              .map((time) => ({ row: r.key, time }));
    },
    { once: true },
  );
}
const frame = (): DOMRect => sdk.root!.shadowRoot!.querySelector('.editor')!.getBoundingClientRect();
const menu = (e: MouseEvent, items: unknown[]): void => {
  e.preventDefault();
  e.stopPropagation();
  const box = frame();
  ui.setGlobalStateValue('nle.menu', { x: e.clientX - box.left, y: e.clientY - box.top, clip: null, items });
};
const keyMenu = (e: MouseEvent, r: Row, s: number): void => {
  if (!isOn(r, s)) {
    chosen.value = [{ row: r.key, time: s }];
  }
  menu(e, [
    { label: 'Linear', run: () => ease({ type: 'Preset', preset: 'Linear' }) },
    { label: 'Ease in', run: () => ease({ type: 'Preset', preset: 'EaseIn' }) },
    { label: 'Ease out', run: () => ease({ type: 'Preset', preset: 'EaseOut' }) },
    { label: 'Ease in and out', run: () => ease({ type: 'Preset', preset: 'EaseInOut' }) },
    { label: 'Hold', run: () => ease({ type: 'Hold' }) },
    null,
    { label: 'Copy', run: copy },
    { label: 'Paste at the playhead', off: !copied.length, run: paste },
    null,
    { label: 'Delete', run: drop },
  ]);
};
/** Effects change places by dragging their row. */
const sorting = (g: Group): Record<string, unknown> => {
  const p = clip.value?.picture;
  return g.effect === undefined || p == null
    ? {}
    : sortable({
        list: `controls.${p}`,
        index: g.effect,
        move: (from, to) => act(() => B.moveEffect(p, from, to)),
      });
};
const groupMenu = (e: MouseEvent, g: Group): void => {
  const p = clip.value?.picture;
  const i = g.effect;
  const n = p != null ? B.getEffects(p).length : 0;
  const move = (by: number): void => {
    B.moveEffect(p!, i!, i! + by);
  };
  menu(e, [
    { label: 'Reset', run: () => resetGroup(g) },
    ...(i !== undefined && p != null
      ? [
          { label: 'Move up', off: i === 0, run: () => move(-1) },
          { label: 'Move down', off: i === n - 1, run: () => move(1) },
          null,
          { label: 'Remove', run: () => B.removeEffect(p, i) },
        ]
      : []),
  ]);
};
function key(e: KeyboardEvent): void {
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  const f =
    (e.key === 'Delete' || e.key === 'Backspace') && chosen.value.length
      ? drop
      : mod && k === 'c' && chosen.value.length
        ? copy
        : mod && k === 'v' && copied.length
          ? paste
          : mod && k === 'a'
            ? () => {
                chosen.value = [...keys.value].flatMap(([r, l]) => l.map((time) => ({ row: r, time })));
              }
            : null;
  if (!f || (e.target as HTMLElement).tagName === 'INPUT') {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  f();
}
// --- effects dropped here ---
async function land(e: DragEvent): Promise<void> {
  const data = e.dataTransfer?.getData('application/x-nle-asset');
  if (!data || !clip.value) {
    return;
  }
  const a = JSON.parse(data) as CompleteAssetResult;
  if (!/\.(effect|animation)$/.test(a.context.sourceId)) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  try {
    if (clip.value.picture !== null) {
      B.select(clip.value.picture);
    }
    await engine.asset.apply(a.context.sourceId, a);
    commit();
  } catch (x) {
    report(sdk, x);
  }
}
// --- folding ---
const shut = computed({
  get: () => ui.getGlobalStateValue<string[]>('nle.effects.shut', []),
  set: (v) => ui.setGlobalStateValue('nle.effects.shut', v),
});
const graphs = ref<string[]>([]);
const flip = (l: string[], k: string): string[] => (l.includes(k) ? l.filter((x) => x !== k) : [...l, k]);
const foldOf = (g: Group): string => (g.effect !== undefined ? g.title : g.id);
const hex = (c: Color): string =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const unhex = (v: string, a: number): Color => ({
  r: parseInt(v.slice(1, 3), 16) / 255,
  g: parseInt(v.slice(3, 5), 16) / 255,
  b: parseInt(v.slice(5, 7), 16) / 255,
  a,
});
const easingAt = (r: Row, s: number): string => {
  const k = B.getTimedKeyframes(r.block, r.all[0]!).find((x) => near(x.time, s))?.easing;
  return !k
    ? 'linear'
    : k.type === 'Hold'
      ? 'hold'
      : k.type === 'Preset' && k.preset === 'Linear'
        ? 'linear'
        : 'eased';
};
const name = computed(() => {
  sdk.watchDocument();
  return clip.value ? sdk.utils.generateBlockName(clip.value.main) : '';
});
</script>
<template>
  <section
    ref="root"
    class="controls-pane"
    tabindex="0"
    :aria-label="t('Effect Controls')"
    @keydown="key"
    @dragover="
      $event.dataTransfer?.types.includes('application/x-nle-asset') &&
      ($event.preventDefault(), $event.stopPropagation())
    "
    @drop="land"
  >
    <p v-if="!clip" class="note">{{ t('Select a clip on the timeline to see its settings here') }}</p>
    <template v-else>
      <div class="fx-row fx-top">
        <div class="fx-side">
          <b :title="name">{{ name }}</b>
        </div>
        <div ref="lane" class="fx-lane">
          <Deck v-model:view="view" plain :sdk :length :now :fps @go="go" />
        </div>
      </div>
      <div class="fx-scroll">
        <div class="fx-line">
          <i v-show="now >= view.from && now <= view.to" :style="{ left: `${X(now)}px` }" />
        </div>
        <template v-for="g in groups" :key="g.id">
          <div
            v-bind="sorting(g)"
            class="fx-row fx-group"
            :class="{ off: g.on && !g.on.get }"
            :data-group="g.id"
            @contextmenu="groupMenu($event, g)"
          >
            <div class="fx-side">
              <button
                type="button"
                class="twist"
                :class="{ open: !shut.includes(foldOf(g)) }"
                :aria-label="t(shut.includes(foldOf(g)) ? 'Open' : 'Close')"
                @click="shut = flip(shut, foldOf(g))"
              >
                <Icon name="chevron" :sdk="sdk" />
              </button>
              <button
                v-if="g.on"
                type="button"
                class="button plain bare"
                :aria-pressed="g.on.get"
                :title="t(g.on.get ? 'Turn off' : 'Turn on')"
                data-id="on"
                @click="act(() => g.on!.set(!g.on!.get))"
              >
                <Icon :name="g.on.get ? 'eye' : 'eyeOff'" :sdk="sdk" /></button
              ><b @dblclick="shut = flip(shut, foldOf(g))">{{ t(g.title) }}</b
              ><span class="spacer" />
              <button
                type="button"
                class="button plain bare"
                :title="t('Reset')"
                :aria-label="t('Reset')"
                data-id="reset"
                @click="resetGroup(g)"
              >
                <Icon name="reset" :sdk="sdk" /></button
              ><button
                v-if="g.effect !== undefined"
                type="button"
                class="button plain bare"
                :title="t('Remove')"
                :aria-label="t('Remove')"
                data-id="remove"
                @click="act(() => B.removeEffect(clip!.picture!, g.effect!))"
              >
                <Icon name="trash" :sdk="sdk" />
              </button>
            </div>
            <div class="fx-lane">
              <template v-if="shut.includes(foldOf(g))"
                ><i
                  v-for="s in g.rows.flatMap((r) => keys.get(r.key) ?? [])"
                  :key="s"
                  class="speck"
                  :style="{ left: `${X(s)}px` }"
              /></template>
            </div>
          </div>
          <template v-for="r in shut.includes(foldOf(g)) ? [] : g.rows" :key="r.key">
            <div class="fx-row" :data-row="`${g.id}.${r.label}`">
              <div class="fx-side">
                <button
                  v-if="r.keyed && r.kind === 'number' && moving(r)"
                  type="button"
                  class="twist"
                  :class="{ open: graphs.includes(r.key) }"
                  :title="t('Show curve')"
                  :aria-label="t('Show curve')"
                  @click="graphs = flip(graphs, r.key)"
                >
                  <Icon name="chevron" :sdk="sdk" /></button
                ><i v-else class="twist" />
                <button
                  v-if="r.keyed"
                  type="button"
                  class="watch"
                  :class="{ on: moving(r) }"
                  :aria-pressed="moving(r)"
                  :title="t(moving(r) ? 'Stop animating' : 'Animate')"
                  :data-about="
                    t(
                      moving(r)
                        ? 'Removes its keyframes and keeps the value of this moment'
                        : 'Puts a keyframe at the playhead. From then on, changes make more',
                    )
                  "
                  :aria-label="t(moving(r) ? 'Stop animating' : 'Animate')"
                  @click="clockwork(r)"
                >
                  <Icon name="watch" :sdk="sdk" /></button
                ><i v-else class="watch" />
                <span class="fx-name" :title="t(r.label)">{{ t(r.label) }}</span>
                <span class="fx-value">
                  <template v-if="r.kind === 'number'"
                    ><label v-for="p in r.parts" :key="p.property" :title="p.prefix"
                      ><NumberField
                        :o="{
                          value: read(r, p),
                          min: p.min,
                          max: p.max,
                          step: p.step,
                          unit: p.unit,
                          setValue: (v: number) => write(r, p, v),
                        }"
                        :commit
                        :label="`${t(r.label)}${p.prefix ? ` ${p.prefix}` : ''}`" /></label
                  ></template>
                  <span v-else-if="r.kind === 'color'" class="swatch"
                    ><span :style="{ background: cssColor(E.get(r.block, r.all[0]!)) }" /><input
                      type="color"
                      :value="hex(E.get(r.block, r.all[0]!))"
                      :aria-label="t(r.label)"
                      @change="
                        put(
                          r,
                          unhex(
                            ($event.target as HTMLInputElement).value,
                            E.get<Color>(r.block, r.all[0]!).a,
                          ),
                        )
                      "
                  /></span>
                  <input
                    v-else-if="r.kind === 'bool'"
                    type="checkbox"
                    :checked="E.get<boolean>(r.block, r.all[0]!)"
                    :aria-label="t(r.label)"
                    @change="put(r, ($event.target as HTMLInputElement).checked)"
                  />
                  <select
                    v-else
                    :value="E.get<string>(r.block, r.all[0]!)"
                    :aria-label="t(r.label)"
                    @keydown.stop
                    @change="put(r, ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="v in r.values" :key="v" :value="v">{{ t(words(v)) }}</option>
                  </select>
                </span>
                <span class="fx-keys"
                  ><template v-if="r.keyed && moving(r)"
                    ><button
                      type="button"
                      :disabled="beside(r, -1) === undefined"
                      :title="t('Previous keyframe')"
                      :aria-label="t('Previous keyframe')"
                      @click="go(beside(r, -1)!)"
                    >
                      <Icon name="prev" :sdk="sdk" /></button
                    ><button
                      type="button"
                      data-id="key"
                      :class="{ on: here(r) }"
                      :title="t(here(r) ? 'Remove keyframe' : 'Add keyframe')"
                      :aria-label="t(here(r) ? 'Remove keyframe' : 'Add keyframe')"
                      @click="diamond(r)"
                    >
                      <Icon :name="here(r) ? 'keyOn' : 'key'" :sdk="sdk" /></button
                    ><button
                      type="button"
                      :disabled="beside(r, 1) === undefined"
                      :title="t('Next keyframe')"
                      :aria-label="t('Next keyframe')"
                      @click="go(beside(r, 1)!)"
                    >
                      <Icon name="next" :sdk="sdk" /></button></template
                ></span>
                <button
                  type="button"
                  class="fx-reset"
                  :title="t('Reset')"
                  :aria-label="`${t('Reset')} ${t(r.label)}`"
                  @click="reset(r)"
                >
                  <Icon name="reset" :sdk="sdk" />
                </button>
              </div>
              <div class="fx-lane" @pointerdown="sweep($event, r)">
                <i
                  v-if="marquee?.row === r.key"
                  class="sweep"
                  :style="{ left: `${marquee.x}px`, width: `${marquee.w}px` }"
                /><button
                  v-for="(s, i) in keys.get(r.key)"
                  :key="i"
                  type="button"
                  class="fx-key"
                  :class="[easingAt(r, s), { on: isOn(r, s) }]"
                  :style="{ left: `${X(s)}px` }"
                  :aria-label="`${t(r.label)} ${s.toFixed(2)} s`"
                  @pointerdown="grab($event, r, s)"
                  @contextmenu="keyMenu($event, r, s)"
                />
              </div>
            </div>
            <div v-if="graphs.includes(r.key) && moving(r)" class="fx-row fx-graph">
              <div class="fx-side" />
              <div class="fx-lane">
                <Curve
                  v-for="q in r.parts.slice(0, 1)"
                  :id="r.block"
                  :key="q.property"
                  :sdk
                  :property="q.property"
                  :start="-view.from"
                  :duration="length"
                  :scale
                />
              </div>
            </div>
          </template>
        </template>
      </div>
      <div class="fx-row fx-foot">
        <div class="fx-side">
          <Timecode
            :value="sdk.clock.value"
            :fps
            :label="t('Position. Click to type a time')"
            @set="go($event - start)"
          />
        </div>
        <div class="fx-lane"><Zoomer v-model:view="view" :sdk :length /></div>
      </div>
    </template>
  </section>
</template>
