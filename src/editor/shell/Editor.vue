<script setup lang="ts">
import { catchStrayDrops } from './stray-drops';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { fleeting } from '../components/fleeting';
import { Area, Built, Icon, report } from '../components/builder';
import { picked } from '../state/picked-cut';
import type { Mixframe } from '../sdk';
import type { PanelPosition } from '../api/types';
import PanelRail from './PanelRail.vue';
import type { Feature } from '../state/presets';
import { useBarOrder } from './bar-order';
import Region from './Region.vue';
import Tip from './Tip.vue';
import type { Row, Side } from '../api/types';
import RowBar from './RowBar.vue';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui } = sdk;
const m = ui.model;
const t = (s: string | string[]): string => sdk.i18n.translate(s);
const order = useBarOrder(sdk);
const panels = (position: PanelPosition | 'floating') =>
  Object.entries(m.panels)
    .filter(
      ([, p]) =>
        p.open && (position === 'floating' ? p.floating : !p.floating && (p.position ?? 'left') === position),
    )
    .sort((a, b) => a[1].order - b[1].order);
const left = computed(() => panels('left'));
const right = computed(() => panels('right'));
const bottom = computed(() => panels('bottom'));
const floating = computed(() => panels('floating'));
const shown = computed(() => sdk.interfaceShown);
/** What the inspector is about right now. */
const about = computed(() => {
  sdk.watchDocument();
  const s = sdk.engine.block.findAllSelected();
  if (!s.length && sdk.engine.runtime.evaluator.still) {
    return '';
  }
  return !s.length && picked(sdk)
    ? t('Transition')
    : s.length === 1
      ? sdk.utils.generateBlockName(s[0]!)
      : s.length
        ? `${s.length} ${t('clips')}`
        : t('Project');
});
const viewer = computed({
  get: () => ui.getGlobalStateValue<'source' | 'record'>('nle.viewer', 'source'),
  set: (v) => ui.setGlobalStateValue('nle.viewer', v),
});
const record = computed(() => {
  sdk.watchDocument();
  return page.value === null
    ? ''
    : has('sequences') && sdk.edits.sequences.ids().length > 1
      ? sdk.edits.sequences.name(page.value)
      : t('Timeline');
});
/** Whether this editor has a timeline at all, and it is on. */
const timeline = computed(() => sdk.partsOf('timeline').length > 0 && feature('ly.img.video.timeline'));
const mixer = computed(() => has('mixer') && ui.getGlobalStateValue('nle.mixer', false));
const page = computed(() => {
  sdk.watchDocument();
  return sdk.engine.scene.getCurrentPage();
});
const act = (id: string) => async (): Promise<void> => {
  try {
    await sdk.actions.run(id);
  } catch (e) {
    report(sdk, e);
  }
};
/** Whether anything sits left of the picture. */
const beside = computed(() => sdk.partsOf('beside-stage').some((part) => part.props?.(sdk) !== null));
/** People who ask for less motion get none: things are there, or gone. */
const still = matchMedia('(prefers-reduced-motion: reduce)');
const moves = ref(!still.matches);
const calm = (): void => {
  moves.value = !still.matches;
};
still.addEventListener('change', calm);
onBeforeUnmount(() => still.removeEventListener('change', calm));
/** The theme's colors, with those this project gives its clips on top. */
const colors = computed(() => {
  sdk.watchDocument();
  return {
    ...ui.themeVariables,
    ...Object.fromEntries(Object.entries(sdk.edits.colors.get()).map(([k, v]) => [`--nle-clip-${k}`, v])),
  };
});
const feature = (id: string): boolean => {
  sdk.watchDocument();
  return sdk.feature.isEnabled(id);
};
const has = (f: Feature): boolean => ui.hasFeature(f);
const helper = computed((): boolean => feature('ly.img.assistant') && has('assistant'));
const simple = computed(() => ui.level < 2);
const side = computed<Side>(() => {
  const v = ui.getGlobalStateValue<Side>('nle.side', null);
  return v === 'design' && !(feature('ly.img.inspector') && has('inspector'))
    ? null
    : v === 'assistant' && !helper.value
      ? null
      : v;
});
/** On a phone the dock follows the selection: things to add, or what can be done to the clip. */
const clipTabs = computed(() => {
  sdk.watchDocument();
  return m.phone && feature('ly.img.inspector') && has('inspector') ? ui.clipTabs() : [];
});
const clipTab = computed(() => {
  const now = ui.getGlobalStateValue<string>('nle.inspector.tab', 'basic');
  return clipTabs.value.find((x) => x.id === now) ?? clipTabs.value[0];
});
function clipSheet(id: string): void {
  const same = sheet.value === 'design' && clipTab.value?.id === id;
  closeLeft();
  ui.setGlobalStateValue('nle.inspector.tab', id);
  ui.setGlobalStateValue('nle.side', 'design');
  ui.setGlobalStateValue('nle.sheet', same ? null : 'design');
}
/** The strip at the right edge: a button for each panel there. */
const tabs = computed(() => {
  sdk.watchDocument();
  return sdk.partsOf('right-column').flatMap(({ tab }) => (tab?.fits(sdk) ? [tab] : []));
});
const rail = computed(() => {
  const inspector = feature('ly.img.inspector') && has('inspector');
  const panels = [
    ...(inspector
      ? [{ id: 'inspector', label: 'Inspector', icon: 'adjust', isOpen: side.value === 'design' }]
      : []),
    ...tabs.value.map(({ id, label, icon, isOpen }) => ({ id, label, icon, isOpen: isOpen(sdk) })),
  ];
  // Buttons for two panels stay. For a single one there is only the way back while it is closed.
  const needed =
    panels.length > 1 ||
    (!side.value && panels.some((x) => !x.isOpen)) ||
    panels.some((x) => x.id !== 'inspector' && !x.isOpen);
  return !shown.value || m.phone || right.value.length || !needed ? [] : panels;
});
function toggleTab(id: string): void {
  if (id === 'inspector') {
    ui.setGlobalStateValue('nle.side', side.value === 'design' ? null : 'design');
  } else {
    tabs.value.find((x) => x.id === id)?.toggle(sdk);
  }
}
const title = (id: string, p: { payload?: Record<string, any> }): string =>
  t(
    p.payload?.title ?? [
      `panel.${id}`,
      ({ 'ly.img.panel.assetLibrary': 'Library' } as Record<string, string>)[id] ?? id.split('.').pop()!,
    ],
  );

// A control that disappears takes the focus with it. Shortcuts keep working for the editor last touched.
let active = false;
const touched = (e: PointerEvent): void => {
  active = e.composedPath().includes(sdk.root!);
};
const stray = (e: KeyboardEvent): void => {
  if (active && e.target === document.body) {
    sdk.shortcuts.handle(e);
  }
};
onMounted(() => {
  addEventListener('pointerdown', touched, true);
  addEventListener('keydown', stray);
});
onBeforeUnmount(() => {
  removeEventListener('pointerdown', touched, true);
  removeEventListener('keydown', stray);
});

// The space the editor has decides the layout, not the window, so a narrow embed works too.
const root = ref<HTMLElement>();
const sheet = computed(() => ui.getGlobalStateValue<'design' | 'assistant' | null>('nle.sheet', null));
let observer: ResizeObserver;
m.phone = sdk.root!.clientWidth < 720;
const tight = ref(sdk.root!.clientWidth < 1080);
const closeLeft = (): void => {
  for (const [id] of left.value) {
    ui.closePanel(id);
  }
};
if (m.phone) {
  closeLeft();
}
onMounted(() => {
  observer = new ResizeObserver(([e]) => {
    m.phone = e!.contentRect.width < 720;
    tight.value = e!.contentRect.width < 1080;
  });
  observer.observe(root.value!);
});
onBeforeUnmount(() => observer.disconnect());
watch(
  () => m.phone,
  (phone) => {
    if (phone) {
      closeLeft();
    }
  },
);
watch(left, (l) => {
  if (m.phone && l.length) {
    ui.setGlobalStateValue('nle.sheet', null);
  }
});
watch(
  () => clipTabs.value.length > 0,
  (on) => {
    if (m.phone && !on && sheet.value === 'design') {
      ui.setGlobalStateValue('nle.sheet', null);
    }
  },
);
function toggleSheet(which: 'design' | 'assistant'): void {
  const next = sheet.value === which ? null : which;
  if (next) {
    closeLeft();
    ui.setGlobalStateValue('nle.side', next);
  }
  ui.setGlobalStateValue('nle.sheet', next);
}

const wide = computed({
  get: () => ui.getGlobalStateValue<number>('nle.left.width', 0),
  set: (v) => ui.setGlobalStateValue('nle.left.width', v),
});
function widen(e: PointerEvent): void {
  const el = e.currentTarget as HTMLElement;
  const from = el.parentElement!.clientWidth;
  const move = (n: PointerEvent): void => {
    wide.value = Math.round(
      Math.max(220, Math.min(root.value!.clientWidth * 0.5, from + n.clientX - e.clientX)),
    );
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), {
    once: true,
  });
}
// --- one panel at full size ---
const PANELS: Record<string, string> = {
  library: 'Library',
  source: 'Source',
  record: 'Viewer',
  inspector: 'Inspector',
  timeline: 'Timeline',
  mixer: 'Mixer',
};
/** The panel last worked in. */
const at = computed({
  get: () => ui.getGlobalStateValue<string>('nle.panel.on', 'record'),
  set: (v) => {
    if (v !== ui.getGlobalStateValue('nle.panel.on', 'record')) {
      ui.setGlobalStateValue('nle.panel.on', v);
    }
  },
});
const full = computed(() =>
  shown.value && !m.phone ? ui.getGlobalStateValue<string | null>('nle.panel.full', null) : null,
);
const panelOf = (e: Event): string | undefined =>
  e.composedPath().find((x): x is HTMLElement => x instanceof HTMLElement && !!x.dataset.panel)?.dataset
    .panel;
const touch = (e: Event): void => {
  const p = panelOf(e);
  if (p) {
    at.value = p;
  }
};
const there = (p: string): boolean => !!root.value?.querySelector(`[data-panel="${p}"]`);
function enlarge(p = there(at.value) ? at.value : 'record'): void {
  if (full.value) {
    ui.setGlobalStateValue('nle.panel.full', null);
    return;
  }
  if (m.phone || !there(p)) {
    return;
  }
  const row = p === 'timeline' || p === 'mixer' ? p : 'viewers';
  if (isFolded(row)) {
    fold(row, false);
  }
  ui.setGlobalStateValue('nle.panel.full', p);
}
/** A double-click on a panel's title does the same, as on a window's. */
function header(e: MouseEvent): void {
  const el = e.target as HTMLElement;
  const p =
    el.closest('header') && !el.closest('button, input, select, .rowbar, .nav') ? panelOf(e) : undefined;
  if (p) {
    enlarge(p);
  }
}
const asked = sdk.actions;
asked.register('panel.full', () => enlarge());
// --- the rows: viewers, timeline, mixer ---
const LOW = 110;
const tall = (): number =>
  Math.min(
    ui.level === 2 ? 356 : 312,
    Math.max(180, sdk.root!.clientHeight * (ui.level === 2 ? 0.43 : 0.38)),
  );
const timelineHeight = ref(tall());
const mixerHeight = ref(224);
const sizing = ref(false);
const body = ref<HTMLElement>();
const film = ref<HTMLElement>();
const desk = ref<HTMLElement>();
const stacked = computed(() => shown.value && mixer.value && !m.phone && timeline.value);
/** Rows can be folded while all three are there. */
const folded = computed<Row[]>(() =>
  stacked.value ? ui.getGlobalStateValue<Row[]>('nle.rows.folded', []) : [],
);
const isFolded = (r: Row): boolean => folded.value.includes(r);
const fold = (r: Row, on = !isFolded(r)): void => ui.foldRow(r, on);
// Something that opens up there is of no use while it is folded away.
watch(
  () =>
    [
      left.value.map(([k]) => k).join(),
      right.value.map(([k]) => k).join(),
      side.value,
      ui.getGlobalStateValue<{ uri: string } | null>('nle.source', null)?.uri,
      beside.value,
    ].map((x) => x || 0),
  (now, was) => {
    if (isFolded('viewers') && now.some((x, i) => x && x !== was[i])) {
      fold('viewers', false);
    }
  },
);
/** Drag the edge above a row. It takes from the row above what it gives. */
function stretch(
  row: 'timeline' | 'mixer',
  by: number,
  from = {
    view: body.value!.clientHeight,
    film: film.value!.offsetHeight,
    desk: desk.value?.offsetHeight ?? 0,
  },
): void {
  if (row === 'timeline') {
    timelineHeight.value = Math.max(LOW, Math.min(from.film + from.view - LOW, from.film + by));
    if (desk.value && !isFolded('mixer')) {
      mixerHeight.value = from.desk;
    }
    return;
  }
  const above = isFolded('timeline') ? from.view : from.film;
  const give = Math.max(LOW - from.desk, Math.min(above - LOW, by));
  mixerHeight.value = from.desk + give;
  if (!isFolded('timeline')) {
    timelineHeight.value = from.film - give;
  }
}
function drag(e: PointerEvent, row: 'timeline' | 'mixer'): void {
  if (e.button !== 0) {
    return;
  }
  const y = e.clientY;
  const el = e.currentTarget as HTMLElement;
  const from = {
    view: body.value!.clientHeight,
    film: film.value!.offsetHeight,
    desk: desk.value?.offsetHeight ?? 0,
  };
  const move = (n: PointerEvent): void => stretch(row, y - n.clientY, from);
  el.setPointerCapture(e.pointerId);
  sizing.value = true;
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      sizing.value = false;
    },
    { once: true },
  );
}
function nudge(e: KeyboardEvent, row: 'timeline' | 'mixer'): void {
  const by = ({ ArrowUp: 20, ArrowDown: -20 } as Record<string, number>)[e.key];
  if (by) {
    e.preventDefault();
    e.stopPropagation();
    stretch(row, by);
  }
}
/** A split that leaves the picture worth looking at. */
function evenly(): void {
  const all =
    (body.value?.clientHeight ?? 0) + (film.value?.offsetHeight ?? 0) + (desk.value?.offsetHeight ?? 0);
  timelineHeight.value = tall();
  if (!mixer.value) {
    return;
  }
  mixerHeight.value = Math.round(Math.min(224, all * 0.26));
  timelineHeight.value = Math.round(
    Math.max(LOW, Math.min(tall(), all - mixerHeight.value - Math.max(280, all * 0.38))),
  );
}
let alone = 0;
watch(
  stacked,
  (on) => {
    if (on) {
      alone = timelineHeight.value;
      evenly();
    } else if (alone) {
      timelineHeight.value = alone;
    }
  },
  { immediate: true },
);
// A panel that is closed while it fills the editor gives the rest back.
watch(
  () => [
    sdk.tick.value,
    full.value,
    left.value.length,
    right.value.length,
    side.value,
    beside.value,
    stacked.value,
  ],
  () => {
    if (full.value && !there(full.value)) {
      ui.setGlobalStateValue('nle.panel.full', null);
    }
  },
  { flush: 'post' },
);
const over = fleeting(false);
async function drop(e: DragEvent): Promise<void> {
  over.value = false;
  const asset = e.dataTransfer?.getData('application/x-nle-asset');
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!asset && !files.length) {
    return;
  }
  e.preventDefault();
  try {
    if (files.length) {
      const stage = root.value!.querySelector('.viewport .stage');
      const r = stage?.getBoundingClientRect();
      const zoom = sdk.engine.scene.getZoomLevel();
      const on = r && e.composedPath().some((x) => x instanceof Element && x.classList.contains('canvas'));
      await sdk.actions.run(
        'files.open',
        files,
        on ? { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom } : undefined,
      );
    } else {
      await sdk.actions.run('library.drop', JSON.parse(asset!));
      sdk.engine.editor.addUndoStep();
    }
  } catch (x) {
    report(sdk, x);
  }
}
onBeforeUnmount(catchStrayDrops());
/** What letting go now will do. */
const dropping = (): string =>
  sdk.engine.scene.getMode() !== 'Design'
    ? 'Drop to add to the timeline'
    : sdk.home.worked
      ? 'Drop to add to your picture'
      : 'Drop to open';
const percent = (p: unknown): number | null =>
  typeof p === 'number'
    ? p * 100
    : p && typeof p === 'object'
      ? ((p as { value: number; max: number }).value / (p as { max: number }).max) * 100
      : null;
const actions = (a: unknown): any[] => (a ? (Array.isArray(a) ? a : [a]) : []);
</script>

<template>
  <div
    ref="root"
    class="editor"
    :style="colors"
    :data-theme="m.theme"
    :data-scale="m.scale"
    :data-product="sdk.product.id"
    :data-level="ui.level"
    :class="{
      simple,
      tight: tight && !m.phone,
      bare: !shown,
      phone: m.phone,
      'nav-bottom': m.barPosition.nav === 'bottom',
      stacked,
      sizing,
      maxed: full !== null,
    }"
    :data-on="!m.phone && ui.level === 2 ? at : undefined"
    @pointerdown.capture="touch"
    @focusin="touch"
    @dblclick="header"
    tabindex="-1"
    @keydown="sdk.shortcuts.handle($event)"
    @dragover="
      ($event.dataTransfer?.types.includes('Files') ||
        $event.dataTransfer?.types.includes('application/x-nle-asset')) &&
      ($event.preventDefault(),
      (over =
        $event.dataTransfer!.types.includes('Files') && !($event.target as HTMLElement).closest('.bins')))
    "
    @dragleave.self="over = false"
    @drop.capture="over = false"
    @drop="drop"
  >
    <Region :sdk name="cover" :moves />
    <nav v-if="shown && feature('ly.img.navigation.bar')" class="nav" :aria-label="t('Main')">
      <Area :sdk name="navigation-bar" single
        ><Built
          v-for="(c, i) in order('ly.img.navigation.bar')"
          :id="c.id"
          :key="c.key ?? c.id + i"
          :sdk
          :payload="c"
      /></Area>
      <button v-if="full" type="button" class="fullchip" data-id="leave-full" @click="enlarge()">
        <b>{{ t(PANELS[full] ?? '') }}</b>{{ t('Back to all panels')
        }}<kbd>{{ (sdk.shortcuts.label('panel.full') ?? '').replace('`', '~') || 'Esc' }}</kbd>
      </button>
    </nav>
    <div ref="body" class="body" :class="{ shut: isFolded('viewers') }">
      <aside v-if="shown && feature('ly.img.dock')" class="dock" :aria-label="t('Library')">
        <template v-if="clipTabs.length">
          <span class="cell slim"
            ><button
              type="button"
              class="button plain"
              data-id="done"
              :aria-label="t('Done')"
              @click="sdk.engine.store.select([])"
            >
              <Icon name="back" :sdk="sdk" /></button
          ></span>
          <span v-for="x in clipTabs" :key="x.id" class="cell"
            ><button
              type="button"
              class="button plain"
              :class="{ active: sheet === 'design' && clipTab?.id === x.id }"
              :data-id="`tab.${x.id}`"
              @click="clipSheet(x.id)"
            >
              <Icon :name="x.icon" :sdk="sdk" /><span class="label">{{ t(x.label) }}</span>
            </button></span
          >
        </template>
        <Area v-else :sdk name="dock" single
          ><Built
            v-for="(c, i) in order('ly.img.dock')"
            :id="c.id"
            :key="c.key ?? c.id + i"
            :sdk
            :payload="c"
        /></Area>
        <span
          v-if="m.phone && !clipTabs.length && feature('ly.img.inspector') && has('frameSize')"
          class="cell"
          ><button
            type="button"
            class="button plain"
            :class="{ active: sheet === 'design' }"
            data-id="edit"
            @click="toggleSheet('design')"
          >
            <Icon name="adjust" :sdk="sdk" /><span class="label">{{ t('Frame') }}</span>
          </button></span
        >
        <template v-if="m.phone && !clipTabs.length">
          <span v-if="helper" class="cell"
            ><button
              type="button"
              class="button plain"
              :class="{ active: sheet === 'assistant' }"
              data-id="assistant"
              @click="toggleSheet('assistant')"
            >
              <Icon name="agent" :sdk="sdk" /><span class="label">{{ t('Assistant') }}</span>
            </button></span
          >
        </template>
      </aside>
      <template v-if="shown">
        <TransitionGroup :css="moves" name="from-left"
          ><section
            v-for="[id, p] in left"
            :key="id"
            class="panel left"
            data-panel="library"
            :class="{ full: full === 'library' }"
            :style="m.phone || !wide ? {} : { width: `${wide}px`, '--w': `${wide}px` }"
            :aria-label="title(id, p)"
          >
            <Area :sdk name="panel" :data="{ id, payload: p.payload }">
              <header>
                <h2>{{ title(id, p) }}</h2>
                <button
                  v-if="p.closableByUser !== false"
                  type="button"
                  class="button plain bare"
                  :aria-label="t('Close')"
                  @click="ui.closePanel(id)"
                >
                  <Icon name="close" :sdk="sdk" />
                </button>
              </header>
              <div class="scroll">
                <Built :id :key="String(p.payload?.key ?? id)" :sdk :payload="p.payload" panel />
              </div>
            </Area>
            <div
              v-if="!m.phone"
              class="sash"
              @mousedown.prevent
              role="separator"
              aria-orientation="vertical"
              :title="t('Drag to resize')"
              @pointerdown="widen"
              @dblclick="wide = 0"
            /></section
        ></TransitionGroup>
      </template>
      <Region v-if="shown" :sdk name="left-column" />
      <main class="center">
        <Region v-if="shown" :sdk name="above-stage" />
        <button
          v-if="stacked"
          type="button"
          class="button plain bare foldrow"
          data-fold="viewers"
          aria-expanded="true"
          :title="t('Fold the viewers away')"
          :aria-label="t('Fold the viewers away')"
          @click="fold('viewers')"
        >
          <Icon name="chevron" :sdk="sdk" />
        </button>
        <div class="view" :class="{ split: shown && beside && !m.phone }">
          <Transition :css="moves" name="open-up"
            ><section
              v-if="shown && beside"
              v-show="!m.phone || viewer === 'source'"
              class="pane from"
              data-panel="source"
              :class="{ active: viewer === 'source', full: full === 'source' }"
              :aria-label="t('Source')"
              @pointerdown.capture="viewer = 'source'"
            >
              <Region :sdk name="beside-stage" /></section
          ></Transition>
          <section
            class="pane into"
            data-panel="record"
            :class="{ active: viewer === 'record', full: full === 'record' }"
            @pointerdown.capture="beside && (viewer = 'record')"
          >
            <header v-if="shown && beside && !m.phone">
              <b>{{ t('Record') }}</b><span>{{ record }}</span>
            </header>
            <Area :sdk name="canvas" single><Region :sdk name="stage" /></Area>
            <Region v-if="shown" :sdk name="under-stage" />
          </section>
        </div>
        <template v-if="shown">
          <section v-for="[id, p] in bottom" :key="id" class="panel bottom">
            <Built :id :sdk :payload="p.payload" panel />
          </section>
        </template>
      </main>
      <template v-if="shown">
        <TransitionGroup :css="moves" name="from-right"
          ><section
            v-for="[id, p] in right"
            :key="id"
            class="panel right"
            data-panel="inspector"
            :class="{ full: full === 'inspector' }"
            :aria-label="title(id, p)"
          >
            <header>
              <h2>{{ title(id, p) }}</h2>
              <button
                v-if="p.closableByUser !== false"
                type="button"
                class="button plain bare"
                :aria-label="t('Close')"
                @click="ui.closePanel(id)"
              >
                <Icon name="close" :sdk="sdk" />
              </button>
            </header>
            <div class="scroll"><Built :id :sdk :payload="p.payload" panel /></div>
          </section>
          <aside
            v-if="!right.length && (m.phone ? sheet : side)"
            key="side"
            class="panel right"
            data-panel="inspector"
            :class="{ full: full === 'inspector' }"
            :aria-label="t(side === 'assistant' ? 'Assistant' : 'Inspector')"
          >
            <header v-if="m.phone">
              <h2>{{ t(sheet === 'assistant' ? 'Assistant' : (clipTab?.label ?? 'Frame')) }}</h2>
              <button
                type="button"
                class="button plain bare"
                :aria-label="t('Close')"
                @click="ui.setGlobalStateValue('nle.sheet', null)"
              >
                <Icon name="close" :sdk="sdk" />
              </button>
            </header>
            <header v-else>
              <h2>
                {{ t(side === 'assistant' ? 'Assistant' : 'Inspector')
                }}<small v-if="side !== 'assistant' && about" :title="about">{{ about }}</small>
              </h2>
              <button
                type="button"
                class="button plain bare"
                :title="t('Collapse')"
                :aria-label="t('Collapse')"
                data-id="close-side"
                @click="ui.setGlobalStateValue('nle.side', null)"
              >
                <Icon name="sideRight" :sdk="sdk" />
              </button>
            </header>
            <Area v-if="(m.phone ? sheet : side) === 'design'" :sdk name="inspector" single
              ><div class="scroll">
                <Built id="ly.img.panel.inspector" :sdk panel /></div></Area
            ><Region v-if="(m.phone ? sheet : side) === 'design'" :sdk name="under-inspector" />
            <Area v-else :sdk name="assistant" single><Region :sdk name="assistant" /></Area></aside
        ></TransitionGroup>
        <Region :sdk name="right-column" />
        <PanelRail v-if="rail.length" :sdk side="right" :items="rail" @toggle="toggleTab" />
      </template>
    </div>
    <RowBar
      v-if="isFolded('viewers')"
      :sdk
      row="viewers"
      :label="t('Viewers')"
      @open="fold('viewers', false)"
    >
      <Region :sdk name="folded-viewers" />
    </RowBar>
    <section
      v-if="shown && timeline"
      ref="film"
      class="timeline"
      data-panel="timeline"
      :class="{
        full: full === 'timeline',
        shut: isFolded('timeline'),
        grows: isFolded('viewers') && !isFolded('timeline'),
      }"
      @pointerdown.capture="beside && (viewer = 'record')"
      :style="m.phone ? { height: `${timelineHeight}px` } : { '--h': `${timelineHeight}px` }"
      :aria-label="t('Timeline')"
    >
      <div
        v-if="!isFolded('viewers') && !isFolded('timeline')"
        class="grip"
        role="separator"
        aria-orientation="horizontal"
        tabindex="0"
        :aria-label="t('Height of the timeline')"
        :title="t('Drag to resize. Double-click for the usual size')"
        @pointerdown="drag($event, 'timeline')"
        @keydown="nudge($event, 'timeline')"
        @dblclick="evenly"
      />
      <RowBar
        v-if="isFolded('timeline')"
        :sdk
        row="timeline"
        :label="t('Timeline')"
        @open="fold('timeline', false)"
        ><span class="dim">{{ record === t('Timeline') ? '' : record }}</span></RowBar
      >
      <button
        v-else-if="stacked"
        type="button"
        class="button plain bare foldrow"
        data-fold="timeline"
        aria-expanded="true"
        :title="t('Fold the timeline away')"
        :aria-label="t('Fold the timeline away')"
        @click="fold('timeline')"
      >
        <Icon name="chevron" :sdk="sdk" />
      </button>
      <Area :sdk name="timeline" single>
        <Region :sdk name="timeline" :moves />
      </Area>
    </section>
    <Transition :css="moves" name="row"
      ><section
        v-if="stacked"
        ref="desk"
        class="mixer-row"
        data-panel="mixer"
        :class="{
          full: full === 'mixer',
          shut: isFolded('mixer'),
          grows: isFolded('viewers') && isFolded('timeline'),
        }"
        :style="{ '--h': `${mixerHeight}px` }"
        :aria-label="t('Mixer')"
      >
        <div
          v-if="!isFolded('mixer') && !(isFolded('viewers') && isFolded('timeline'))"
          class="grip"
          role="separator"
          aria-orientation="horizontal"
          tabindex="0"
          :aria-label="t('Height of the mixer')"
          :title="t('Drag to resize. Double-click for the usual size')"
          @pointerdown="drag($event, 'mixer')"
          @keydown="nudge($event, 'mixer')"
          @dblclick="evenly"
        />
        <RowBar v-if="isFolded('mixer')" :sdk row="mixer" :label="t('Mixer')" @open="fold('mixer', false)"
          ><button
            type="button"
            class="button plain bare"
            :title="t('Close the mixer')"
            :aria-label="t('Close the mixer')"
            data-id="close-mixer"
            @click="act('mixer.toggle')()"
          >
            <Icon name="close" :sdk="sdk" /></button
        ></RowBar>
        <header v-else class="rowhead">
          <h3>{{ t('Mixer') }}</h3>
          <button
            type="button"
            class="button plain bare"
            data-fold="mixer"
            aria-expanded="true"
            :title="t('Fold the mixer away')"
            :aria-label="t('Fold the mixer away')"
            @click="fold('mixer')"
          >
            <Icon name="chevron" :sdk="sdk" /></button
          ><button
            type="button"
            class="button plain bare"
            :title="t('Close the mixer')"
            :aria-label="t('Close the mixer')"
            data-id="close-mixer"
            @click="act('mixer.toggle')()"
          >
            <Icon name="close" :sdk="sdk" />
          </button>
        </header>
        <Area :sdk name="mixer" single><Region :sdk name="mixer" /></Area></section
    ></Transition>
    <Tip v-if="root && !m.phone" :sdk :host="root" />
    <div v-if="over" class="dropzone">{{ t(dropping()) }}</div>
    <section v-for="[id, p] in shown ? floating : []" :key="id" class="panel floating">
      <header>
        <h2>{{ title(id, p) }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="ui.closePanel(id)">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <div class="scroll"><Built :id :sdk :payload="p.payload" panel /></div>
    </section>
    <div class="toasts" role="status">
      <Area v-for="n in m.notifications" :key="n.id" :sdk name="notification" :data="n as never">
        <div class="toast" :class="n.type">
          <span v-if="n.type === 'loading'" class="spinner" /><Icon
            v-else-if="n.type === 'error' || n.type === 'warning'"
            name="warning"
            :sdk="sdk"
          /><span>{{ t(n.message) }}</span
          ><button v-if="n.action" type="button" class="button plain" @click="n.action.onClick({ id: n.id })">
            {{ t(n.action.label) }}</button
          ><button
            type="button"
            class="button plain bare"
            :aria-label="t('Dismiss')"
            @click="ui.dismissNotification(n.id)"
          >
            <Icon name="close" :sdk="sdk" />
          </button>
        </div>
      </Area>
    </div>
    <Region :sdk name="windows" :moves />
    <div
      v-for="d in m.dialogs"
      :key="d.id"
      class="backdrop"
      @pointerdown.self="d.clickOutsideToClose !== false && ui.closeDialog(d.id)"
    >
      <Area :sdk name="dialog" :data="d as never">
        <div class="dialog" role="dialog" aria-modal="true" :class="[d.type, d.size]">
          <h2 v-if="typeof d.content === 'object' && d.content.title">{{ t(d.content.title) }}</h2>
          <p>{{ typeof d.content === 'string' ? t(d.content) : t(d.content.message) }}</p>
          <div
            v-if="d.progress !== undefined"
            class="progress"
            :class="{ busy: percent(d.progress) === null }"
          >
            <i :style="percent(d.progress) === null ? {} : { width: `${percent(d.progress)}%` }" />
          </div>
          <span v-if="percent(d.progress) !== null" class="count"
            >{{ Math.round(percent(d.progress)!) }}%</span
          >
          <footer v-if="d.cancel || d.actions || d.progress === undefined">
            <button
              v-if="d.cancel"
              type="button"
              class="button regular"
              @click="d.cancel.onClick({ id: d.id })"
            >
              {{ t(d.cancel.label) }}
            </button>
            <button
              v-for="a in actions(d.actions)"
              :key="a.label"
              type="button"
              class="button regular"
              :class="a.color ?? (a.variant ? '' : 'accent')"
              @click="a.onClick({ id: d.id })"
            >
              {{ t(a.label) }}
            </button>
            <button
              v-if="!d.cancel && !d.actions"
              type="button"
              class="button regular accent"
              @click="ui.closeDialog(d.id)"
            >
              {{ t('Close') }}
            </button>
          </footer>
        </div>
      </Area>
    </div>
  </div>
</template>
