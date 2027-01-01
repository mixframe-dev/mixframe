<script setup lang="ts">
/** The layers of the page. The one in front is at the top. */
import { computed, nextTick, ref } from 'vue';
import { Built, cssColor, Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { isCutOut } from '../cutout';
import { sortable } from '../../editor/components/reorder';
import { showSection } from '../../editor/inspector/show-section';
import { words } from '../../editor/inspector/property-control';
import { BLEND_MODES, propertiesOf } from '../../scene/document/schema';
import { labelOfType } from '../../scene/effects/custom-effects';
import type { Color, DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;
interface Row {
  id: Id;
  depth: number;
  name: string;
  kind: string;
  group: boolean;
  open: boolean;
  visible: boolean;
  locked: boolean;
  linked: boolean;
  picture?: string;
  color?: string;
  parts: Part[];
}
/** An effect or a mask of a layer. */
interface Part {
  id: Id;
  /** What it is: an effect, a mask, or the background that was removed. */
  kind: 'effect' | 'mask' | 'cutout';
  name: string;
  on: boolean;
}
const { sdk, column = false } = defineProps<{
  sdk: Mixframe;
  /** As a panel of its own, rather than below the settings. */
  column?: boolean;
}>();
const { ui, engine, brush } = sdk;
const B = engine.block;
const t = (s: string): string => sdk.i18n.translate(s);
const shut = ref(new Set<Id>());
const folded = computed({
  get: () => !column && ui.getGlobalStateValue('layers.folded', ui.model.phone),
  set: (v) => ui.setGlobalStateValue('layers.folded', v),
});
const height = computed({
  get: () => ui.getGlobalStateValue<number>('layers.height', 220),
  set: (v) => ui.setGlobalStateValue('layers.height', v),
});
const chosen = computed(() => {
  sdk.watchDocument();
  return new Set(B.findAllSelected());
});

/** A color correction with everything at neutral does nothing yet. */
function changes(e: Id): boolean {
  if (!B.getType(e).endsWith('effect/color')) {
    return true;
  }
  return Object.entries(propertiesOf('effect/color')).some(
    ([k, { default: neutral }]) =>
      k !== 'effect/enabled' && JSON.stringify(sdk.edits.get(e, k)) !== JSON.stringify(neutral),
  );
}
function partsOf(id: Id): Part[] {
  const effects = B.supportsEffects(id) ? B.getEffects(id) : [];
  const masks = ui.hasFeature('masks') && B.supportsModifiers(id) ? sdk.edits.masks.list(id) : [];
  return [
    ...(isCutOut(sdk, id) ? [{ id, kind: 'cutout' as const, name: 'Background removed', on: true }] : []),
    ...effects.filter(changes).map((e) => {
      const type = B.getType(e).slice(13);
      return {
        id: e,
        kind: 'effect' as const,
        name: type === 'effect/color' ? 'Color' : (labelOfType(type) ?? words(type)),
        on: B.getBool(e, 'effect/enabled'),
      };
    }),
    ...masks.map((m, i) => ({ id: m, kind: 'mask' as const, name: `Mask ${i + 1}`, on: true })),
  ];
}
function look(id: Id): Pick<Row, 'kind' | 'picture' | 'color'> {
  const type = B.getType(id).split('/').pop()!;
  if (type !== 'graphic') {
    return { kind: type === 'text' ? 'text' : type === 'group' ? 'folder' : 'adjust' };
  }
  const fill = B.getFill(id);
  const paint = fill === null ? '' : B.getType(fill).split('/').pop()!;
  if (paint === 'image') {
    const uri = B.getString(fill!, 'fill/image/imageFileURI');
    return { kind: 'image', ...(uri ? { picture: engine.editor.getAbsoluteURI(uri) } : {}) };
  }
  if (paint === 'color' && B.isFillEnabled(id)) {
    return { kind: 'shapes', color: cssColor(B.getColor(fill!, 'fill/color/value') as Color) };
  }
  return { kind: 'shapes' };
}
const rows = computed<Row[]>(() => {
  sdk.watchDocument();
  const page = engine.scene.getCurrentPage();
  const list: Row[] = [];
  const visit = (parent: Id, depth: number): void => {
    for (const id of [...B.getChildren(parent)].reverse()) {
      const group = B.getType(id).endsWith('/group');
      const open = group && !shut.value.has(id);
      list.push({
        id,
        depth,
        name: sdk.utils.generateBlockName(id),
        group,
        open,
        visible: B.isVisible(id),
        locked: B.isTransformLocked(id),
        linked: B.hasMetadata(id, 'link'),
        ...look(id),
        parts: partsOf(id),
      });
      if (open) {
        visit(id, depth + 1);
      }
    }
  };
  if (page !== null) {
    visit(page, 0);
  }
  return list;
});

// --- the layer in hand ---
const one = computed(() => {
  const [id, ...more] = chosen.value;
  return id === undefined || more.length ? null : id;
});
const opacity = computed(() => {
  sdk.watchDocument();
  return one.value === null ? 100 : Math.round(B.getFloat(one.value, 'opacity') * 100);
});
const blend = computed(() => {
  sdk.watchDocument();
  return one.value === null || B.getType(one.value).endsWith('/adjustment')
    ? null
    : B.getBlendMode(one.value);
});
/** Without an inspector, an effect opens in its place. */
const inline = computed(() => !ui.hasFeature('inspector') && !ui.model.phone);
const shown = computed(() => ui.getGlobalStateValue<Id | null>('layers.effect', null));
function edit(row: Row, part: Part): void {
  engine.store.select([row.id]);
  if (part.kind === 'cutout') {
    return;
  }
  if (part.kind === 'mask' && B.getString(part.id, 'modifier/mask/imageFileURI')) {
    brush.mask = part.id;
    sdk.usePointerTool('brush');
    return;
  }
  if (part.kind === 'mask') {
    ui.setGlobalStateValue('nle.mask', { clip: row.id, mask: part.id });
    showSection(sdk, 'effects', 'masks', `mask.${part.id}`);
  } else if (part.name === 'Color') {
    showSection(sdk, 'color', 'color');
  } else if (inline.value && shown.value === part.id) {
    ui.setGlobalStateValue('layers.effect', null);
  } else {
    showSection(sdk, 'effects', 'effects', `fx.${part.id}`);
  }
}
const sorting = (row: Row, part: Part): Record<string, unknown> =>
  part.kind !== 'effect'
    ? {}
    : sortable({
        list: `layers.${row.id}`,
        index: B.getEffects(row.id).indexOf(part.id),
        move: (from, to) =>
          void run('clip.effect.move', { clip: row.id, effect: B.getEffects(row.id)[from], position: to }),
      });
function removePart(row: Row, part: Part): void {
  if (part.kind === 'cutout') {
    void run('image.cutout.undo', { layer: row.id });
    return;
  }
  if (part.kind === 'mask') {
    sdk.edits.masks.remove(row.id, part.id);
    ui.setGlobalStateValue('nle.mask', null);
  } else {
    B.removeEffect(row.id, B.getEffects(row.id).indexOf(part.id));
  }
  engine.editor.addUndoStep();
}
function flip(part: Part): void {
  B.setBool(part.id, 'effect/enabled', !part.on);
  engine.editor.addUndoStep();
}

// --- adding ---
const adding = ref(false);
const ADJUST: [label: string, effect: string][] = [
  ['Color and light', 'color'],
  ['Levels', 'levels'],
  ['Black and white', 'black-white'],
  ['Tint', 'duotone_filter'],
  ['Invert', 'invert'],
  ['Posterize', 'posterize'],
];
const SHELVES: [label: string, key: string, icon: string, entry: string][] = [
  ['Image', 'media', 'image', 'ly.img.media'],
  ['Text', 'text', 'text', 'ly.img.text'],
  ['Shape', 'shapes', 'shapes', 'ly.img.vector.shape'],
];
async function adjust(name: string, effect: string): Promise<void> {
  adding.value = false;
  await run('layer.adjust', { name, effect, ...(one.value === null ? {} : { above: one.value }) });
  // As people expect: with an area selected, only that area is adjusted.
  if (ui.hasFeature('painting') && sdk.area.exists) {
    await run('area.mask', {});
  }
  const made = one.value === null ? [] : B.getEffects(one.value);
  if (effect === 'color') {
    showSection(sdk, 'color', 'color');
  } else if (made.length) {
    showSection(sdk, 'effects', 'effects', `fx.${made[0]}`);
  }
}
function shelf(title: string, key: string, entry: string): void {
  adding.value = false;
  ui.openPanel('ly.img.panel.assetLibrary', { position: 'left', payload: { key, entries: [entry], title } });
}
function mask(): void {
  if (ui.hasFeature('painting')) {
    void run('area.mask', {}).then(() => sdk.brush.mask !== null && sdk.usePointerTool('brush'));
    return;
  }
  if (one.value !== null && B.supportsModifiers(one.value)) {
    const id = sdk.edits.masks.add(one.value, 'ellipse');
    engine.editor.addUndoStep();
    ui.setGlobalStateValue('nle.mask', { clip: one.value, mask: id });
    showSection(sdk, 'effects', 'masks', `mask.${id}`);
  }
}
const linked = computed(() => [...chosen.value].some((id) => B.isValid(id) && B.hasMetadata(id, 'link')));
const grouped = computed(() => one.value !== null && B.getType(one.value).endsWith('/group'));
const act = (id: string): void => {
  sdk.actions.run(id).catch((e: unknown) => report(sdk, e));
};

const run = async (command: string, params: Record<string, unknown>): Promise<void> => {
  try {
    await sdk.commands.run(command, params);
  } catch (e) {
    report(sdk, e);
  }
};
function choose(e: MouseEvent, row: Row): void {
  const now = B.findAllSelected();
  if (e.metaKey || e.ctrlKey) {
    engine.store.select(now.includes(row.id) ? now.filter((id) => id !== row.id) : [...now, row.id]);
  } else if (e.shiftKey && now.length) {
    const ids = rows.value.map(({ id }) => id);
    const [a, b] = [ids.indexOf(now[0]!), ids.indexOf(row.id)].sort((x, y) => x - y) as [number, number];
    engine.store.select(ids.slice(Math.max(0, a), b + 1));
  } else {
    engine.store.select([row.id]);
  }
}
function toggle(row: Row): void {
  const next = new Set(shut.value);
  if (!next.delete(row.id)) {
    next.add(row.id);
  }
  shut.value = next;
}

// --- names ---
const root = ref<HTMLElement>();
const naming = ref<Id | null>(null);
async function rename(row: Row): Promise<void> {
  naming.value = row.id;
  await nextTick();
  root.value?.querySelector<HTMLInputElement>('.layer input')?.select();
}
function named(e: Event, row: Row): void {
  const name = (e.target as HTMLInputElement).value.trim();
  if (naming.value === row.id && name && name !== row.name) {
    void run('layer.set', { layer: row.id, name });
  }
  naming.value = null;
}

// --- order ---
const held = ref<Id | null>(null);
/** The row under the pointer, and whether the layer would land above it. */
const over = ref<{ id: Id; above: boolean; into: boolean } | null>(null);
const inside = (id: Id | null, group: Id): boolean =>
  id !== null && (id === group || inside(B.getParent(id), group));
function hover(e: DragEvent, row: Row): void {
  if (held.value === null || inside(row.id, held.value)) {
    return;
  }
  e.preventDefault();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const at = (e.clientY - r.top) / r.height;
  const into = row.group && at > 0.28 && at < 0.72;
  over.value = { id: row.id, above: !into && at < 0.5, into };
}
function drop(): void {
  const [layer, to] = [held.value, over.value];
  held.value = over.value = null;
  if (layer === null || !to || to.id === layer) {
    return;
  }
  const into = to.into ? to.id : B.getParent(to.id)!;
  const rest = B.getChildren(into).filter((id) => id !== layer);
  void run('layer.move', {
    layer,
    into,
    position: to.into ? rest.length : rest.indexOf(to.id) + (to.above ? 1 : 0),
  });
}
async function step(row: Row, by: 1 | -1): Promise<void> {
  const at = B.getChildren(B.getParent(row.id)!).indexOf(row.id) + by;
  if (at >= 0) {
    await run('layer.move', { layer: row.id, position: at });
    root.value?.querySelector<HTMLElement>(`[data-layer="${row.id}"]`)?.focus();
  }
}
function key(e: KeyboardEvent, row: Row): void {
  const by = { ArrowUp: 1, ArrowDown: -1 }[e.key] as 1 | -1 | undefined;
  if (e.key === 'Enter' || e.key === 'F2') {
    void rename(row);
  } else if (by && e.altKey) {
    void step(row, by);
  } else if (by) {
    const next = rows.value[rows.value.indexOf(row) - by];
    if (next) {
      engine.store.select([next.id]);
      root.value?.querySelector<HTMLElement>(`[data-layer="${next.id}"]`)?.focus();
    }
  } else {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
}

function resize(e: PointerEvent): void {
  const el = e.currentTarget as HTMLElement;
  const from = height.value;
  const move = (n: PointerEvent): void => {
    height.value = Math.round(Math.max(96, Math.min(520, from + e.clientY - n.clientY)));
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), {
    once: true,
  });
}
</script>

<template>
  <section
    ref="root"
    class="layers"
    :class="{ folded, 'panel left column': column }"
    :style="folded || column ? {} : { height: `${height}px` }"
    :aria-label="t('Layers')"
  >
    <div
      v-if="!folded && !column"
      class="layers-grip"
      role="separator"
      aria-orientation="horizontal"
      :title="t('Drag to resize')"
      @pointerdown="resize"
      @dblclick="height = 220"
    />
    <header v-if="column">
      <h2>{{ t('Layers') }}</h2>
      <button
        type="button"
        class="button plain bare"
        :title="t('Collapse')"
        :aria-label="t('Collapse')"
        data-id="layers-collapse"
        @click="ui.setGlobalStateValue('layers.closed', true)"
      >
        <Icon name="sideRight" :sdk />
      </button>
    </header>
    <button
      v-else
      type="button"
      class="fold"
      :aria-expanded="!folded"
      data-id="layers-fold"
      @click="folded = !folded"
    >
      <Icon name="chevron" :sdk="sdk" />{{ t('Layers') }}<small>{{ rows.length || '' }}</small>
    </button>
    <div v-if="!folded && rows.length && ui.hasFeature('blending')" class="layer-mix">
      <select
        :value="blend ?? 'Normal'"
        :disabled="blend === null"
        :aria-label="t('Blend')"
        @change="run('layer.set', { layer: one, blend: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="m in BLEND_MODES" :key="m" :value="m">
          {{ t(m === 'PassThrough' ? 'Pass through' : words(m)) }}
        </option>
      </select>
      <input
        type="range"
        min="0"
        max="100"
        :value="opacity"
        :disabled="one === null"
        :aria-label="t('Opacity')"
        :style="{ '--at': `${opacity}%`, '--zero': '0%' }"
        @change="
          run('layer.set', { layer: one, opacity: Number(($event.target as HTMLInputElement).value) / 100 })
        "
      /><small>{{ opacity }}%</small>
    </div>
    <div
      v-if="!folded"
      class="layer-list"
      @click.self="engine.store.select([])"
      role="listbox"
      aria-multiselectable="true"
      :aria-label="t('Layers')"
    >
      <template v-for="row in rows" :key="row.id"
        ><div
          class="layer"
          role="option"
          tabindex="0"
          :data-layer="row.id"
          :aria-selected="chosen.has(row.id)"
          :class="{
            hidden: !row.visible,
            above: over?.id === row.id && over.above,
            below: over?.id === row.id && !over.above && !over.into,
            into: over?.id === row.id && over.into,
          }"
          :style="{ '--depth': row.depth }"
          :draggable="naming === null"
          @click="choose($event, row)"
          @dblclick="rename(row)"
          @keydown="key($event, row)"
          @dragstart="
            held = row.id;
            $event.dataTransfer!.effectAllowed = 'move';
          "
          @dragover="hover($event, row)"
          @drop="held !== null && ($event.preventDefault(), $event.stopPropagation(), drop())"
          @dragend="held = over = null"
        >
          <button
            v-if="row.group"
            type="button"
            class="button plain bare twist"
            :aria-expanded="row.open"
            :aria-label="t(row.open ? 'Fold the group' : 'Open the group')"
            @click.stop="toggle(row)"
            @dblclick.stop
          >
            <Icon name="chevron" :sdk="sdk" />
          </button>
          <span class="layer-thumb" :style="row.color ? { background: row.color } : {}"
            ><img v-if="row.picture" :src="row.picture" alt="" draggable="false" /><Icon
              v-else-if="!row.color"
              :name="row.kind"
              :sdk="sdk"
          /></span>
          <input
            v-if="naming === row.id"
            type="text"
            :value="row.name"
            :aria-label="t('Name')"
            spellcheck="false"
            @click.stop
            @dblclick.stop
            @keydown.stop="
              $event.key === 'Enter'
                ? ($event.target as HTMLElement).blur()
                : $event.key === 'Escape' && (naming = null)
            "
            @blur="named($event, row)"
          /><span v-else class="layer-name" :title="row.name">{{ row.name }}</span>
          <Icon v-if="row.linked" class="layer-linked" name="link" :sdk />
          <button
            type="button"
            class="button plain bare"
            :class="{ on: row.locked }"
            :title="t(row.locked ? 'Unlock' : 'Lock')"
            :aria-label="t(row.locked ? 'Unlock' : 'Lock')"
            :aria-pressed="row.locked"
            data-id="lock"
            @click.stop="run('layer.set', { layer: row.id, locked: !row.locked })"
            @dblclick.stop
          >
            <Icon :name="row.locked ? 'lock' : 'unlock'" :sdk="sdk" />
          </button>
          <button
            type="button"
            class="button plain bare"
            :class="{ on: !row.visible }"
            :title="t(row.visible ? 'Hide' : 'Show')"
            :aria-label="t(row.visible ? 'Hide' : 'Show')"
            :aria-pressed="!row.visible"
            data-id="eye"
            @click.stop="run('layer.set', { layer: row.id, visible: !row.visible })"
            @dblclick.stop
          >
            <Icon :name="row.visible ? 'eye' : 'eyeOff'" :sdk="sdk" />
          </button>
        </div>
        <template v-for="part in row.parts" :key="`${part.kind}${part.id}`">
          <div
            v-bind="sorting(row, part)"
            class="layer-part"
            :class="{ hidden: !part.on }"
            :style="{ '--depth': row.depth + 1 }"
            :data-part="part.id"
          >
            <button type="button" class="part-name" @click="edit(row, part)">
              <Icon :name="part.kind === 'effect' ? 'effects' : part.kind" :sdk /><span class="layer-name">{{
                t(part.name)
              }}</span>
            </button>
            <button
              type="button"
              class="button plain bare"
              :aria-label="t('Remove')"
              :title="t('Remove')"
              @click="removePart(row, part)"
            >
              <Icon name="trash" :sdk />
            </button>
            <button
              v-if="part.kind === 'effect'"
              type="button"
              class="button plain bare"
              :class="{ on: !part.on }"
              :aria-label="t(part.on ? 'Turn off' : 'Turn on')"
              :title="t(part.on ? 'Turn off' : 'Turn on')"
              @click="flip(part)"
            >
              <Icon :name="part.on ? 'eye' : 'eyeOff'" :sdk />
            </button>
          </div>
          <div v-if="inline && part.kind === 'effect' && shown === part.id" class="layer-effect">
            <Built id="layers.effect" :sdk :payload="{ effect: part.id }" />
          </div>
        </template>
      </template>
      <p v-if="!rows.length" class="note">{{ t('Nothing here yet.') }}</p>
    </div>
    <footer v-if="!folded" class="layer-acts">
      <button
        type="button"
        class="button plain bare"
        data-id="layer-add"
        :aria-expanded="adding"
        :title="t('Add a layer')"
        :aria-label="t('Add a layer')"
        @click="adding = !adding"
      >
        <Icon name="plus" :sdk />
      </button>
      <button
        v-if="ui.hasFeature('masks')"
        type="button"
        class="button plain bare"
        :disabled="one === null"
        :title="t('Add a mask')"
        :aria-label="t('Add a mask')"
        @click="mask"
      >
        <Icon name="mask" :sdk />
      </button>
      <button
        type="button"
        class="button plain bare"
        :disabled="!grouped && chosen.size < 2"
        :title="t(grouped ? 'Ungroup' : 'Group')"
        :aria-label="t(grouped ? 'Ungroup' : 'Group')"
        @click="act(grouped ? 'selection.ungroup' : 'selection.combine')"
      >
        <Icon name="group" :sdk />
      </button>
      <button
        v-if="ui.hasFeature('painting')"
        type="button"
        class="button plain bare"
        data-id="layer-link"
        :disabled="!linked && chosen.size < 2"
        :title="t(linked ? 'Unlink' : 'Link, to move them together')"
        :aria-label="t(linked ? 'Unlink' : 'Link')"
        @click="run(linked ? 'layer.unlink' : 'layer.link', { layers: [...chosen] })"
      >
        <Icon name="link" :sdk />
      </button>
      <span class="spacer" />
      <button
        type="button"
        class="button plain bare"
        :disabled="!chosen.size"
        :title="t('Delete')"
        :aria-label="t('Delete')"
        @click="act('selection.delete')"
      >
        <Icon name="trash" :sdk />
      </button>
      <div v-if="adding" class="layer-menu" role="menu" @keydown.esc.stop="adding = false">
        <button
          v-for="[label, shelfKey, icon, entry] in SHELVES"
          :key="shelfKey"
          type="button"
          role="menuitem"
          @click="shelf(label, shelfKey, entry)"
        >
          <Icon :name="icon" :sdk />{{ t(label) }}
        </button>
        <template v-if="ui.hasFeature('adjustmentLayers')"
          ><b>{{ t('Adjustment layer') }}</b>
          <button
            v-for="[label, effect] in ADJUST"
            :key="effect"
            type="button"
            role="menuitem"
            @click="adjust(label, effect)"
          >
            <Icon name="adjust" :sdk />{{ t(label) }}
          </button></template
        >
      </div>
    </footer>
  </section>
</template>
