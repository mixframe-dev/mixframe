<script setup lang="ts">
/** The project panel: bins, media and sequences, as a list with columns or as pictures. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { fleeting } from '../../editor/components/fleeting';
import type { CompleteAssetResult } from '../../scene/api/asset';
import { LABELS } from '../../scene/media/bins';
import { Icon, report } from '../../editor/components/builder';
import type { Carried } from '../timeline/drag-to-timeline';
import Library from '../library/Library.vue';
import ItemEditor from './ItemEditor.vue';
import Poster from './Poster.vue';
import {
  applyDropped,
  type Field,
  fieldsOf,
  importMedia,
  labelColor,
  labelOfItem,
  projectAssets,
  type ProjectItem,
  projectItems,
  showLength,
  writeField,
} from './project-items';
import { sequenceWindow } from '../sequences/frame-formats';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui, edits: E, engine } = sdk;
const X = E.bins;
const t = (s: string): string => sdk.i18n.translate(s);
const G = <T,>(key: string, or: T) =>
  computed<T>({
    get: () => ui.getGlobalStateValue<T>(`nle.bins.${key}`, or),
    set: (v) => ui.setGlobalStateValue(`nle.bins.${key}`, v),
  });
const tab = G<'project' | 'library'>('tab', 'project');
const view = G<'list' | 'pictures'>('view', 'list');
const spread = G<number[]>('open', []);
const inside = G<number | null>('at', null);
const order = G<{ by: string; down: boolean }>('order', { by: 'name', down: false });
const assets = ref<CompleteAssetResult[]>([]);
const query = ref('');
const picked = ref<string[]>([]);
const editing = ref<string | null>(null);
const target = fleeting<string | null>(null);
const root = ref<HTMLElement>();
let anchor: string | null = null;
const book = E.interchange.media;
let turn = 0;
const load = async (): Promise<void> => {
  const mine = ++turn;
  const l = await projectAssets(sdk);
  if (mine !== turn) {
    return;
  }
  assets.value = l;
  const now = Date.now();
  for (const a of l) {
    if (a.meta?.uri && !book.record(a.meta.uri).added) {
      book.note(a.meta.uri, { added: now });
    }
  }
};
const off = [
  engine.asset.onAssetSourceUpdated(() => void load()),
  engine.asset.onAssetSourceAdded(() => void load()),
  engine.asset.onAssetSourceRemoved(() => void load()),
];
onMounted(load);
onBeforeUnmount(() => {
  turn++;
  off.forEach((f) => f());
});
const items = computed(() => {
  sdk.watchDocument();
  return projectItems(sdk, assets.value);
});
const bins = computed(() => {
  sdk.watchDocument();
  return X.list();
});
const home = computed(() => {
  sdk.watchDocument();
  return X.home();
});
const at = computed(() =>
  inside.value !== null && bins.value.some((b) => b.id === inside.value) ? inside.value : null,
);
const making = computed(() => {
  sdk.watchDocument();
  return sdk.copies.now;
});
interface Line {
  key: string;
  bin?: number;
  item?: ProjectItem;
  name: string;
  depth: number;
  count: number;
}
const fields = computed(() => {
  sdk.watchDocument();
  return fieldsOf(sdk);
});
const compare = (a: ProjectItem, b: ProjectItem): number => {
  const { by, down } = order.value;
  const f = by === 'name' ? null : (fields.value.find((c) => c.id === by) ?? null);
  const x = f ? f.value(a) : a.name.toLowerCase();
  const y = f ? f.value(b) : b.name.toLowerCase();
  const d =
    typeof x === 'string' ? x.localeCompare(String(y), undefined, { numeric: true }) : x - (y as number);
  return (d || a.name.localeCompare(b.name, undefined, { numeric: true })) * (down ? -1 : 1);
};
const under = (id: number | null): ProjectItem[] =>
  items.value.filter((i) => (home.value.get(i.key) ?? null) === id).sort(compare);
const kids = (id: number | null) =>
  bins.value
    .filter((b) => b.parent === id)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
const lines = computed<Line[]>(() => {
  const line = (i: ProjectItem, depth: number): Line => ({
    key: i.key,
    item: i,
    name: i.name,
    depth,
    count: 0,
  });
  const bin = (b: { id: number; name: string }, depth: number): Line => ({
    key: `bin:${b.id}`,
    bin: b.id,
    name: b.name,
    depth,
    count: under(b.id).length + kids(b.id).length,
  });
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  // A search looks in every bin.
  if (words.length) {
    const hit = (s: string): boolean => words.every((w) => s.toLowerCase().includes(w));
    return [
      ...bins.value.filter((b) => hit(b.name)).map((b) => bin(b, 0)),
      ...items.value
        .filter((i) =>
          hit(
            `${i.name} ${i.reel ?? ''} ${labelOfItem(i)} ${fields.value
              .filter((f) => f.edit && f.edit !== 'label')
              .map((f) => f.text(i))
              .join(' ')}`,
          ),
        )
        .sort(compare)
        .map((i) => line(i, 0)),
    ];
  }
  if (view.value === 'pictures') {
    return [...kids(at.value).map((b) => bin(b, 0)), ...under(at.value).map((i) => line(i, 0))];
  }
  const walk = (id: number | null, depth: number): Line[] => [
    ...kids(id).flatMap((b) => [
      bin(b, depth),
      ...(spread.value.includes(b.id) ? walk(b.id, depth + 1) : []),
    ]),
    ...under(id).map((i) => line(i, depth)),
  ];
  return walk(null, 0);
});
const path = computed(() => {
  sdk.watchDocument();
  return X.path(at.value);
});
const sel = computed(() => new Set(picked.value));
const binOf = (key: string): number | null => (key.startsWith('bin:') ? Number(key.slice(4)) : null);
const run = async (id: string, params = {}): Promise<unknown> => {
  try {
    return await sdk.commands.run(id, params);
  } catch (e) {
    return report(sdk, e);
  }
};
const act = (f: () => unknown): void => {
  try {
    void f();
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
};
// --- picking ---
function pick(e: MouseEvent, l: Line): void {
  if (e.shiftKey && anchor) {
    const all = lines.value.map((x) => x.key);
    const [a, b] = [all.indexOf(anchor), all.indexOf(l.key)].sort((x, y) => x - y);
    if (a! >= 0) {
      picked.value = all.slice(a, b! + 1);
      return;
    }
  }
  if (e.metaKey || e.ctrlKey) {
    picked.value = sel.value.has(l.key) ? picked.value.filter((k) => k !== l.key) : [...picked.value, l.key];
  } else {
    picked.value = [l.key];
  }
  anchor = l.key;
}
const chosen = (): ProjectItem[] =>
  lines.value.filter((l) => l.item && sel.value.has(l.key)).map((l) => l.item!);
function open(l: Line): void {
  if (l.bin !== undefined) {
    if (view.value === 'pictures') {
      inside.value = l.bin;
      query.value = '';
      picked.value = [];
    } else {
      toggle(l.bin);
    }
    return;
  }
  const i = l.item!;
  if (i.kind === 'sequence') {
    void run('sequence.open', { sequence: i.sequence });
    ui.setGlobalStateValue(
      'nle.sequences.closed',
      ui.getGlobalStateValue<number[]>('nle.sequences.closed', []).filter((x) => x !== i.sequence),
    );
    return;
  }
  if (i.kind === 'image' || i.offline || !ui.hasFeature('sourceMonitor')) {
    void add([i]);
    return;
  }
  ui.setGlobalStateValue('nle.viewer', 'source');
  ui.setGlobalStateValue('nle.source', {
    uri: i.uri,
    kind: i.kind,
    name: i.name,
    width: i.width,
    height: i.height,
    duration: i.duration,
  });
}
const detail = ref<ProjectItem[] | null>(null);
const toggle = (id: number): void => {
  spread.value = spread.value.includes(id) ? spread.value.filter((x) => x !== id) : [...spread.value, id];
};
/** One after another from the playhead. */
async function add(list: ProjectItem[]): Promise<void> {
  try {
    let now = E.now();
    for (const i of list) {
      engine.block.setPlaybackTime(engine.scene.getCurrentPage()!, now);
      const id = await applyDropped(sdk, i.asset);
      if (id !== undefined) {
        now = engine.runtime.evaluator.end(id);
      }
    }
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
// --- bins ---
const spot = (): number | null => {
  if (view.value === 'pictures') {
    return at.value;
  }
  const only = picked.value.length === 1 ? picked.value[0]! : null;
  return only === null ? null : (binOf(only) ?? home.value.get(only) ?? null);
};
async function create(parent = spot(), inIt: string[] = []): Promise<void> {
  const id = await run('bin.create', { name: t('Bin'), ...(parent !== null ? { parent } : {}), items: inIt });
  if (typeof id !== 'number') {
    return;
  }
  query.value = '';
  if (parent !== null && !spread.value.includes(parent)) {
    spread.value = [...spread.value, parent];
  }
  picked.value = [`bin:${id}`];
  await rename(`bin:${id}`);
}
async function rename(key: string): Promise<void> {
  editing.value = key;
  await nextTick();
  const el = root.value?.querySelector<HTMLInputElement>('input.rename');
  el?.focus();
  el?.select();
}
function named(e: Event, l: Line): void {
  if (editing.value !== l.key) {
    return;
  }
  editing.value = null;
  const name = (e.target as HTMLInputElement).value.trim();
  root.value?.focus({ preventScroll: true });
  if (!name || name === l.name) {
    return;
  }
  void (l.bin !== undefined
    ? run('bin.rename', { bin: l.bin, name })
    : run('media.rename', { uri: l.key, name }));
}
function put(keys: string[], bin: number | null): void {
  act(() => {
    const media = keys.filter((k) => binOf(k) === null);
    if (media.length) {
      X.put(media, bin);
    }
    for (const k of keys) {
      const b = binOf(k);
      if (b !== null && b !== bin) {
        X.move(b, bin);
      }
    }
  });
}
async function bring(files: readonly File[], bin: number | null): Promise<void> {
  try {
    const got = await importMedia(sdk, files);
    if (bin !== null && got.length) {
      act(() => X.put(got, bin));
    }
    await load();
    picked.value = got;
  } catch (e) {
    report(sdk, e);
  }
}
async function choose(bin = spot()): Promise<void> {
  try {
    await bring(await sdk.utils.pickFiles('video/*,audio/*,image/*'), bin);
  } catch (e) {
    report(sdk, e);
  }
}
function drop(keys: string[]): void {
  const gone = items.value.filter((i) => keys.includes(i.key));
  const free = gone.filter((i) => i.kind !== 'sequence' && !i.used);
  const dirs = keys.map(binOf).filter((b): b is number => b !== null);
  if (dirs.length) {
    act(() => dirs.forEach((b) => X.remove(b)));
  }
  for (const i of gone.filter((x) => x.kind === 'sequence')) {
    void run('sequence.delete', { sequence: i.sequence });
  }
  if (gone.some((i) => i.used)) {
    ui.showNotification('Media that is on a timeline stays in the project');
  }
  if (!free.length) {
    return;
  }
  ui.showDialog({
    type: 'warning',
    content: {
      title: t('Remove from the project?'),
      message: `${free.length === 1 ? `“${free[0]!.name}”` : `${free.length} ${t('items')}`}. ${t('This can’t be undone.')}`,
    },
    cancel: { label: 'Cancel', onClick: ({ id }: { id: string }) => ui.closeDialog(id) },
    actions: [
      {
        label: 'Remove',
        color: 'danger',
        onClick: ({ id }: { id: string }) => {
          ui.closeDialog(id);
          for (const i of free) {
            engine.asset.removeAssetFromSource(i.asset.context.sourceId, i.asset.id);
          }
          act(() => X.forget(free.map((i) => i.key)));
          picked.value = [];
        },
      },
    ],
  } as never);
}
// --- dragging ---
const TYPE = 'application/x-nle-items';
let held: string[] = [];
function drag(e: DragEvent, l: Line): void {
  if (!sel.value.has(l.key)) {
    picked.value = [l.key];
  }
  held = [...picked.value];
  const list = chosen();
  const d = e.dataTransfer!;
  d.effectAllowed = 'all';
  d.setData(TYPE, JSON.stringify(held));
  if (!list.length) {
    return;
  }
  const first = list[0]!;
  const whole = list.reduce((s, i) => s + (i.duration || 5), 0);
  const what: Carried = {
    kind: first.kind,
    name: list.length > 1 ? `${list.length} ${t('items')}` : first.name,
    from: 0,
    duration: whole,
    take: 'both',
    sound: first.kind === 'video' || first.kind === 'audio',
  };
  d.setData('application/x-nle-asset', JSON.stringify(first.asset));
  ui.setGlobalStateValue('nle.lifted', { ...what, many: list.map((i) => i.asset) });
  if (first.kind === 'video') {
    void engine.runtime.probe(first.uri!).then(
      (i) => {
        const now = ui.getGlobalStateValue<Carried | null>('nle.lifted', null);
        if (now) {
          ui.setGlobalStateValue('nle.lifted', { ...now, sound: i.hasAudio });
        }
      },
      () => {},
    );
  }
}
const release = (): void => {
  held = [];
  target.value = null;
  ui.setGlobalStateValue('nle.lifted', null);
};
/** Dropping on an item means its bin. */
const binAt = (l: Line | null): number | null =>
  l === null ? (view.value === 'pictures' ? at.value : null) : (l.bin ?? home.value.get(l.key) ?? null);
function over(e: DragEvent, l: Line | null): void {
  if (!e.dataTransfer?.types.some((x) => x === TYPE || x === 'Files')) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move';
  const b = l?.bin;
  target.value = b !== undefined ? (held.includes(l!.key) ? null : l!.key) : 'here';
}
function land(e: DragEvent, l: Line | null): void {
  e.preventDefault();
  e.stopPropagation();
  const bin = binAt(l);
  const files = [...(e.dataTransfer?.files ?? [])];
  const keys = held;
  release();
  if (files.length) {
    void bring(files, bin);
  } else if (keys.length && !(bin !== null && keys.includes(`bin:${bin}`))) {
    put(keys, bin);
  }
}
// --- menu and keys ---
const verdict = (list: ProjectItem[], good: boolean): { label: string; run: () => void } => {
  const all = list.every((i) => i.notes.good === good);
  return {
    label: `${all ? 'Clear' : 'Mark as'} ${good ? 'good' : 'no good'}`,
    run: () =>
      X.note(
        list.map((i) => i.key),
        { good: all ? null : good },
      ),
  };
};
function menu(e: MouseEvent, l: Line | null): void {
  e.preventDefault();
  e.stopPropagation();
  if (!ui.hasFeature('contextMenu')) {
    return;
  }
  if (l && !sel.value.has(l.key)) {
    picked.value = [l.key];
  }
  if (!l) {
    picked.value = [];
  }
  const keys = [...picked.value];
  const media = chosen();
  const one = keys.length === 1 && l ? l : null;
  const box = sdk.root!.shadowRoot!.querySelector('.editor')!.getBoundingClientRect();
  const del = {
    label: t(keys.every((k) => binOf(k) !== null) ? 'Delete bin' : 'Remove from the project'),
    key: '⌫',
    run: () => drop(keys),
  };
  const list = !l
    ? [
        { label: 'New bin', run: () => create(binAt(null)) },
        { label: 'New sequence', f: 'sequences', run: () => sequenceWindow(sdk, 'new') },
        { label: 'Import media…', run: () => choose(binAt(null)) },
        null,
        {
          label: 'Select all',
          run: () => {
            picked.value = lines.value.map((x) => x.key);
          },
        },
      ]
    : [
        ...(one
          ? [
              {
                label:
                  one.bin !== undefined
                    ? 'Open'
                    : one.item!.kind === 'sequence'
                      ? 'Open'
                      : one.item!.kind === 'image'
                        ? 'Add to the timeline'
                        : 'Open in the source viewer',
                key: '↩',
                run: () => open(one),
              },
            ]
          : []),
        ...(media.length && one?.item?.kind !== 'image'
          ? [
              {
                label: 'Add to the timeline',
                off: media.some(
                  (i) => i.sequence !== undefined && i.sequence === engine.scene.getCurrentPage(),
                ),
                run: () => add(media),
              },
            ]
          : []),
        ...(one ? [{ label: 'Rename', key: 'F2', run: () => rename(one.key) }] : []),
        ...(one?.item?.kind === 'sequence'
          ? [
              {
                label: 'Duplicate as a new version',
                run: async () => {
                  const id = await run('sequence.duplicate', { sequence: one.item!.sequence });
                  const bin = home.value.get(one.key);
                  if (typeof id === 'number' && bin !== undefined) {
                    X.put([`sequence:${id}`], bin);
                  }
                },
              },
            ]
          : []),
        ...(media.length
          ? [
              {
                label: 'Details…',
                run: () => {
                  detail.value = media;
                },
              },
              {
                label: 'Label',
                color: media.every((i) => labelOfItem(i) === labelOfItem(media[0]!))
                  ? labelOfItem(media[0]!)
                  : 'none',
                colors: LABELS,
                paint: (c: string) =>
                  X.note(
                    media.map((i) => i.key),
                    { label: c },
                  ),
                run: () => {},
              },
              verdict(media, true),
              verdict(media, false),
            ]
          : []),
        null,
        ...(one?.bin !== undefined
          ? [
              { label: 'New bin inside', run: () => create(one.bin!) },
              { label: 'Import media here…', run: () => choose(one.bin!) },
            ]
          : []),
        {
          label: 'New bin with the selection',
          run: () => {
            const parent = binAt(l.bin !== undefined ? null : l);
            return create(parent, []).then(() => {
              const id = binOf(picked.value[0] ?? '');
              if (id !== null) {
                put(keys, id);
              }
            });
          },
        },
        ...(keys.some((k) => (binOf(k) === null ? home.value.has(k) : X.path(binOf(k)).length > 1))
          ? [{ label: 'Move to the top', run: () => put(keys, null) }]
          : []),
        null,
        del,
      ];
  ui.setGlobalStateValue('nle.menu', {
    x: e.clientX - box.left,
    y: e.clientY - box.top,
    clip: null,
    items: list,
  });
}
function key(e: KeyboardEvent): void {
  if ((e.target as HTMLElement).tagName === 'INPUT') {
    return;
  }
  const l = lines.value.find((x) => x.key === picked.value[picked.value.length - 1]);
  const i = l ? lines.value.indexOf(l) : -1;
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const all = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a';
  const f = all
    ? () => {
        picked.value = lines.value.map((x) => x.key);
      }
    : step && lines.value.length
      ? () => {
          const n = lines.value[Math.max(0, Math.min(lines.value.length - 1, i + step))]!;
          picked.value = [n.key];
          anchor = n.key;
          void show(n.key);
        }
      : !l
        ? null
        : e.key === 'Enter'
          ? () => open(l)
          : e.key === 'F2'
            ? () => rename(l.key)
            : e.key === 'Delete' || e.key === 'Backspace'
              ? () => drop([...picked.value])
              : l.bin !== undefined &&
                  view.value === 'list' &&
                  (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
                ? () => {
                    if (spread.value.includes(l.bin!) !== (e.key === 'ArrowRight')) {
                      toggle(l.bin!);
                    }
                  }
                : null;
  if (!f) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  void f();
}
const show = async (k: string): Promise<void> => {
  await nextTick();
  [...(root.value?.querySelectorAll<HTMLElement>('[data-item]') ?? [])]
    .find((x) => x.dataset.item === k)
    ?.scrollIntoView({ block: 'nearest' });
};
/** Something asked to see an item: open the bins around it. */
watch(
  () => ui.getGlobalStateValue<string | null>('nle.bins.reveal', null),
  (k) => {
    if (!k) {
      return;
    }
    ui.setGlobalStateValue('nle.bins.reveal', null);
    tab.value = 'project';
    query.value = '';
    const bin = X.of(k);
    inside.value = bin;
    spread.value = [...new Set([...spread.value, ...X.path(bin).map((b) => b.id)])];
    picked.value = [k];
    void show(k);
  },
  { immediate: true },
);
// --- columns ---
const shown = G<string[]>('fields', ['duration']);
const widths = G<Record<string, number>>('widths', {});
const columns = computed(() => shown.value.flatMap((id) => fields.value.find((f) => f.id === id) ?? []));
const wide = (f: Field): number => widths.value[f.id] ?? f.width;
const grid = computed(() => ({
  gridTemplateColumns: `minmax(${widths.value.name ?? 170}px, 1fr) ${columns.value.map((f) => `${wide(f)}px`).join(' ')}`,
}));
const sort = (by: string): void => {
  order.value = { by, down: order.value.by === by ? !order.value.down : false };
};
/** Choosing what to see: a box to tick for each field. */
const choosing = ref<{ x: number; y: number } | null>(null);
const adding = ref('');
const chooser = ref<HTMLElement>();
const groups = computed(() =>
  [...new Set(fields.value.map((f) => f.group))].map((name) => ({
    name,
    items: fields.value.filter((f) => f.group === name),
  })),
);
const frame = (): DOMRect => sdk.root!.shadowRoot!.querySelector('.editor')!.getBoundingClientRect();
function chooseFields(e: MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
  if (choosing.value) {
    choosing.value = null;
    return;
  }
  const box = frame();
  choosing.value = {
    x: Math.max(8, Math.min(e.clientX - box.left, box.width - 268)),
    y: Math.max(8, Math.min(e.clientY - box.top + 10, box.height - 470)),
  };
}
const flip = (id: string): void => {
  shown.value = shown.value.includes(id) ? shown.value.filter((x) => x !== id) : [...shown.value, id];
};
function addField(): void {
  if (!adding.value.trim()) {
    return;
  }
  act(() => {
    shown.value = [...shown.value, X.addField(adding.value)];
  });
  adding.value = '';
}
const away = (e: Event): void => {
  if (
    choosing.value &&
    !e.composedPath().includes(chooser.value!) &&
    !e.composedPath().some((x) => (x as HTMLElement).dataset?.id === 'fields')
  ) {
    choosing.value = null;
  }
};
onMounted(() => addEventListener('pointerdown', away, true));
onBeforeUnmount(() => removeEventListener('pointerdown', away, true));
let carried: string | null = null;
function reorder(to: string): void {
  if (!carried || carried === to) {
    return;
  }
  const l = shown.value.filter((x) => x !== carried);
  const i = shown.value.indexOf(to);
  const from = shown.value.indexOf(carried);
  l.splice(l.indexOf(to) + (from < i ? 1 : 0), 0, carried);
  shown.value = l;
  carried = null;
}
function stretch(e: PointerEvent, id: string, from: number): void {
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  const move = (n: PointerEvent): void => {
    widths.value = { ...widths.value, [id]: Math.round(Math.max(36, from + n.clientX - e.clientX)) };
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), {
    once: true,
  });
}
// --- writing in the list ---
const writing = ref<{ key: string; field: string } | null>(null);
async function write(l: Line, f: Field): Promise<void> {
  if (f.edit !== 'text' && f.edit !== 'tags') {
    return;
  }
  writing.value = { key: l.key, field: f.id };
  await nextTick();
  const el = root.value?.querySelector<HTMLInputElement>('input.cell');
  el?.focus();
  el?.select();
}
/** With several picked, what is written goes to all of them. */
const group = (l: Line): string[] => (sel.value.has(l.key) ? chosen().map((i) => i.key) : [l.key]);
function wrote(e: Event, l: Line, f: Field): void {
  if (writing.value?.key !== l.key || writing.value.field !== f.id) {
    return;
  }
  writing.value = null;
  const v = (e.target as HTMLInputElement).value;
  root.value?.focus({ preventScroll: true });
  if (v.trim() !== f.text(l.item!)) {
    act(() => writeField(sdk, group(l), f, v));
  }
}
function tap(e: MouseEvent, l: Line, f: Field): void {
  if (f.edit === 'good') {
    e.stopPropagation();
    const g = l.item!.notes.good;
    const keys = group(l);
    act(() => X.note(keys, { good: g === undefined ? true : g ? false : null }));
  } else if (f.edit === 'label') {
    e.stopPropagation();
    if (!sel.value.has(l.key)) {
      picked.value = [l.key];
    }
    const keys = group(l);
    const box = frame();
    ui.setGlobalStateValue('nle.menu', {
      x: e.clientX - box.left,
      y: e.clientY - box.top,
      clip: null,
      items: [
        {
          label: 'Label',
          color: labelOfItem(l.item!),
          colors: { kind: labelColor({ ...l.item!, notes: {} }), ...LABELS },
          paint: (c: string) => X.note(keys, { label: c === 'kind' ? null : c }),
          run: () => {},
        },
      ],
    });
  }
}
// Facts come from inside each file. One at a time, for those that are not known yet.
let reading = false;
const asked = new Set<string>();
watch(
  () => [tab.value, items.value.length],
  async () => {
    if (reading || tab.value !== 'project') {
      return;
    }
    reading = true;
    try {
      for (const i of items.value) {
        if (!items.value.some((x) => x.key === i.key)) {
          continue;
        }
        if (i.kind === 'sequence') {
          if (!i.record.added) {
            book.note(i.key, { added: Date.now() });
          }
        } else if (!i.offline) {
          const known = book.record(i.uri!);
          const old = i.kind !== 'image' && known.videoCodec === undefined && !asked.has(i.uri!);
          if (!known.read || old) {
            asked.add(i.uri!);
            await book.read(i.uri!, i.kind, undefined, old);
          }
        }
      }
    } finally {
      reading = false;
    }
  },
  { immediate: true },
);
const labelField = computed(() => fields.value.find((f) => f.id === 'label'));
const icon = (l: Line): string =>
  l.bin !== undefined
    ? 'folder'
    : { video: 'film', audio: 'audio', image: 'image', sequence: 'layer' }[l.item!.kind];
</script>
<template>
  <div class="project">
    <div class="switch" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'project'"
        data-id="tab-project"
        @click="tab = 'project'"
      >
        {{ t('Project') }}</button><button
        type="button"
        role="tab"
        :aria-selected="tab === 'library'"
        data-id="tab-library"
        @click="tab = 'library'"
      >
        {{ t('Library') }}
      </button>
    </div>
    <Library
      v-if="tab === 'library'"
      :sdk
      :entries="ui.hasFeature('audio') ? ['ly.img.media'] : ['ly.img.media', 'ly.img.audio']"
      searchable
    />
    <template v-else>
      <div class="binbar">
        <input
          v-model="query"
          class="search"
          type="search"
          :placeholder="t('Search')"
          :title="t('Search every bin')"
          :aria-label="t('Search every bin')"
          @keydown.stop
        />
        <button
          type="button"
          class="button plain bare"
          :title="t('New bin')"
          :aria-label="t('New bin')"
          data-id="new-bin"
          @click="create()"
        >
          <Icon name="folderPlus" :sdk="sdk" />
        </button>
        <button
          type="button"
          class="button plain bare"
          :title="t('Import media')"
          :data-about="t('Into the open bin. You can also drop files on a bin')"
          :aria-label="t('Import media')"
          data-id="import"
          @click="choose()"
        >
          <Icon name="upload" :sdk="sdk" />
        </button>
        <button
          v-if="view === 'list'"
          type="button"
          class="button plain bare"
          :class="{ active: choosing }"
          :title="t('Choose fields')"
          :data-about="t('What the list shows about each item')"
          :aria-label="t('Choose fields')"
          data-id="fields"
          @click="chooseFields"
        >
          <Icon name="columns" :sdk="sdk" />
        </button>
        <button
          type="button"
          class="button plain bare"
          :title="t(view === 'list' ? 'Show pictures' : 'Show a list')"
          :aria-label="t(view === 'list' ? 'Show pictures' : 'Show a list')"
          data-id="view"
          @click="view = view === 'list' ? 'pictures' : 'list'"
        >
          <Icon :name="view === 'list' ? 'grid' : 'rows'" :sdk="sdk" />
        </button>
      </div>
      <nav v-if="view === 'pictures' && path.length && !query" class="crumbs" :aria-label="t('Bins')">
        <button
          type="button"
          :class="{ aimed: target === 'bin:' }"
          @click="inside = null"
          @dragover.prevent.stop="target = 'bin:'"
          @drop.prevent.stop="(put(held, null), release())"
        >
          {{ t('Project') }}</button><template v-for="b in path" :key="b.id"
          ><Icon name="chevron" :sdk="sdk" /><button
            type="button"
            :aria-current="b.id === at"
            @click="inside = b.id"
            @dragover.prevent.stop="target = `bin:${b.id}`"
            @drop.prevent.stop="
              (put(
                held.filter((k) => k !== `bin:${b.id}`),
                b.id,
              ),
              release())
            "
          >
            {{ b.name }}
          </button></template
        >
      </nav>
      <div
        ref="root"
        class="bins"
        :class="[view, { aimed: target === 'here' }]"
        tabindex="0"
        role="listbox"
        aria-multiselectable="true"
        :aria-label="t('Project')"
        @keydown="key"
        @click.self="picked = []"
        @contextmenu="menu($event, null)"
        @dragover="over($event, null)"
        @dragleave.self="target = null"
        @drop="land($event, null)"
      >
        <template v-if="view === 'list'">
          <div class="binrow titles" :style="grid" @contextmenu="chooseFields">
            <span class="name" :class="{ on: order.by === 'name' }"
              ><button type="button" data-column="name" @click="sort('name')">
                {{ t('Name')
                }}<Icon
                  v-if="order.by === 'name'"
                  :name="order.down ? 'chevron' : 'chevronUp'"
                  :sdk="sdk"
                /></button
              ><i
                class="stretch"
                @mousedown.prevent
                @pointerdown="
                  stretch($event, 'name', ($event.currentTarget as HTMLElement).parentElement!.clientWidth)
                "
            /></span>
            <span
              v-for="f in columns"
              :key="f.id"
              :class="{ on: order.by === f.id }"
              @dragover.prevent
              @drop.prevent.stop="reorder(f.id)"
              ><button
                type="button"
                draggable="true"
                :data-column="f.id"
                :title="t(f.label)"
                @click="sort(f.id)"
                @dragstart="carried = f.id"
                @dragend="carried = null"
              >
                {{ t(f.label)
                }}<Icon
                  v-if="order.by === f.id"
                  :name="order.down ? 'chevron' : 'chevronUp'"
                  :sdk="sdk"
                /></button
              ><i class="stretch" @mousedown.prevent @pointerdown="stretch($event, f.id, wide(f))"
            /></span>
          </div>
          <div
            v-for="l in lines"
            :key="l.key"
            class="binrow"
            role="option"
            :aria-selected="sel.has(l.key)"
            :class="{ on: sel.has(l.key), aimed: target === l.key, off: l.item?.offline }"
            :data-item="l.key"
            :style="grid"
            draggable="true"
            @click="pick($event, l)"
            @dblclick="open(l)"
            @contextmenu="menu($event, l)"
            @dragstart="drag($event, l)"
            @dragend="release"
            @dragover="over($event, l)"
            @drop="land($event, l)"
          >
            <span class="name" :style="{ paddingLeft: `${6 + l.depth * 14}px` }"
              ><button
                v-if="l.bin !== undefined"
                type="button"
                class="twist"
                tabindex="-1"
                :class="{ open: spread.includes(l.bin) }"
                :aria-label="t(spread.includes(l.bin) ? 'Close' : 'Open')"
                @click.stop="toggle(l.bin)"
                @dblclick.stop
              >
                <Icon name="chevron" :sdk="sdk" /></button
              ><i v-else class="twist" /><Poster v-if="l.item" :sdk :item="l.item" :icon="icon(l)" /><Icon
                v-else
                :name="icon(l)"
                :sdk="sdk"
              /><button
                v-if="l.item && !shown.includes('label')"
                type="button"
                class="dot"
                tabindex="-1"
                :style="{ '--c': labelColor(l.item) }"
                :title="t(labelOfItem(l.item))"
                :aria-label="t('Label')"
                @click="labelField && tap($event, l, labelField)"
                @dblclick.stop
              /><input
                v-if="editing === l.key"
                class="rename"
                type="text"
                :value="l.name"
                @click.stop
                @dblclick.stop
                @keydown.stop="
                  $event.key === 'Enter'
                    ? ($event.target as HTMLElement).blur()
                    : $event.key === 'Escape' && (editing = null)
                "
                @blur="named($event, l)"
              /><b v-else :title="l.name">{{ l.name }}</b></span
            >
            <template v-if="l.item"
              ><span
                v-for="f in columns"
                :key="f.id"
                :class="[f.id, { can: f.edit }]"
                :data-field="f.id"
                :title="f.text(l.item)"
                @click="tap($event, l, f)"
                @dblclick="f.edit && ($event.stopPropagation(), write(l, f))"
              >
                <input
                  v-if="writing?.key === l.key && writing.field === f.id"
                  class="rename cell"
                  type="text"
                  :value="f.text(l.item)"
                  @click.stop
                  @dblclick.stop
                  @keydown.stop="
                    $event.key === 'Enter'
                      ? ($event.target as HTMLElement).blur()
                      : $event.key === 'Escape' && (writing = null)
                  "
                  @blur="wrote($event, l, f)"
                />
                <template v-else-if="f.id === 'label'"
                  ><i class="dot" :style="{ '--c': labelColor(l.item) }" />{{ t(f.text(l.item)) }}</template
                >
                <Icon
                  v-else-if="f.id === 'good'"
                  :name="l.item.notes.good === undefined ? 'dash' : l.item.notes.good ? 'thumb' : 'thumbDown'"
                  :sdk="sdk"
                  :class="`verdict-${l.item.notes.good}`"
                />
                <template v-else-if="f.id === 'tags'"
                  ><em v-for="g in l.item.notes.tags" :key="g">{{ g }}</em></template
                ><template v-else>{{ t(f.text(l.item)) }}</template>
              </span></template
            ><span v-else-if="columns.length" class="count"
              >{{ l.count }} {{ t(l.count === 1 ? 'item' : 'items') }}</span
            >
          </div>
        </template>
        <div v-else class="cards" style="--columns: 2" @click.self="picked = []">
          <div
            v-for="l in lines"
            :key="l.key"
            class="card"
            :class="[l.item?.kind ?? 'bin', 'cover', { on: sel.has(l.key), aimed: target === l.key }]"
            :data-item="l.key"
            role="option"
            :aria-selected="sel.has(l.key)"
            @contextmenu="menu($event, l)"
            @dragover="over($event, l)"
            @drop="land($event, l)"
          >
            <button
              type="button"
              draggable="true"
              :aria-label="l.name"
              :title="l.name"
              :data-about="
                t(
                  l.bin !== undefined
                    ? 'Double-click to open. Drop things on it to put them in'
                    : 'Double-click to open. Drag it to the timeline or into a bin',
                )
              "
              @click="pick($event, l)"
              @dblclick="open(l)"
              @dragstart="drag($event, l)"
              @dragend="release"
            >
              <template v-if="l.item"
                ><Poster :sdk :item="l.item" :icon="icon(l)" /><em v-if="l.item.duration">{{
                  showLength(l.item.duration)
                }}</em
                ><small v-if="l.item.used" class="times" :title="t('Times it is used')"
                  >{{ l.item.used }}×</small
                ></template
              >
              <template v-else
                ><Icon name="folder" :sdk="sdk" /><em>{{ l.count }}</em></template
              >
            </button>
            <input
              v-if="editing === l.key"
              class="rename"
              type="text"
              :value="l.name"
              @keydown.stop="
                $event.key === 'Enter'
                  ? ($event.target as HTMLElement).blur()
                  : $event.key === 'Escape' && (editing = null)
              "
              @blur="named($event, l)"
            /><span v-else class="name" @dblclick="rename(l.key)"
              ><i
                v-if="l.item"
                class="dot"
                :style="{ '--c': labelColor(l.item) }"
                :title="t(labelOfItem(l.item))"
              />{{ l.name }}</span
            >
          </div>
        </div>
        <p v-if="!lines.length" class="note">
          {{
            query
              ? t('Nothing matches')
              : t(at === null ? 'Import media, or drop files here' : 'This bin is empty. Drop things here')
          }}
        </p>
      </div>
      <div
        v-if="making"
        class="making"
        role="status"
        data-id="making"
        :title="t('A copy that is quick to play and jump around in. Exports use the original')"
      >
        <span
          >{{ t('Making a light copy') }} <b>{{ making.name }}</b></span
        ><small>{{ Math.round(making.part * 100) }}%</small
        ><button
          type="button"
          class="button plain bare"
          :aria-label="t('Skip')"
          :title="t('Skip')"
          @click="sdk.copies.skip()"
        >
          <Icon name="close" :sdk="sdk" /></button
        ><i :style="{ width: `${making.part * 100}%` }" />
      </div>
      <Teleport v-if="root" :to="root.closest('.editor')!">
        <ItemEditor
          v-if="detail"
          :sdk
          :items="detail"
          @close="((detail = null), root?.focus({ preventScroll: true }))"
        />
        <div
          v-if="choosing"
          ref="chooser"
          class="menu fields"
          :style="{ left: `${choosing.x}px`, top: `${choosing.y}px` }"
          @keydown.stop="$event.key === 'Escape' && (choosing = null)"
        >
          <header>
            <b>{{ t('Fields') }}</b><button
              type="button"
              class="button plain"
              data-id="reset-fields"
              @click="((shown = ['duration']), (widths = {}))"
            >
              {{ t('Reset') }}
            </button>
          </header>
          <div class="scroll">
            <fieldset v-for="g in groups" :key="g.name">
              <legend>{{ t(g.name) }}</legend>
              <label v-for="f in g.items" :key="f.id" class="check" :data-pick="f.id"
                ><input type="checkbox" :checked="shown.includes(f.id)" @change="flip(f.id)" /><span>{{
                  t(f.label)
                }}</span
                ><button
                  v-if="f.group === 'Yours'"
                  type="button"
                  class="button plain bare"
                  :aria-label="t('Remove')"
                  @click.prevent="act(() => X.removeField(f.id))"
                >
                  <Icon name="close" :sdk="sdk" /></button
              ></label>
            </fieldset>
          </div>
          <form @submit.prevent="addField">
            <input
              v-model="adding"
              type="text"
              :placeholder="t('Add a field of your own')"
              :aria-label="t('Add a field of your own')"
              data-id="new-field"
            /><button type="submit" class="button regular" :disabled="!adding.trim()">{{ t('Add') }}</button>
          </form>
        </div>
      </Teleport>
    </template>
  </div>
</template>
