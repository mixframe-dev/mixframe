<script setup lang="ts">
/** The simple editor: what can be done to the thing in hand, one small tray at a time. */
import { computed, ref, watch } from 'vue';
import { Built, Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { basePicture } from '../../scene/still/commands';
import { cuttingOut, isCutOut } from '../cutout';
import { KNOBS } from './bar';
import LookShelf from './LookShelf.vue';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui, engine } = sdk;
const B = engine.block;
const t = (s: string): string => sdk.i18n.translate(s);
const tray = ref<string | null>(null);

/** What is selected, or the picture itself. */
const target = computed(() => {
  sdk.watchDocument();
  const page = engine.scene.getCurrentPage();
  const s = B.findAllSelected();
  return s.length === 1 ? s[0]! : s.length || page === null ? null : basePicture({ engine }, page);
});
const kind = computed(() => {
  sdk.watchDocument();
  const id = target.value;
  if (id === null) {
    return null;
  }
  const fill = B.supportsFill(id) ? B.getFill(id) : null;
  return fill !== null && B.getType(fill).endsWith('/image') ? 'image' : B.getType(id).split('/').pop()!;
});
/** Something on the picture, rather than the picture itself. */
const held = computed(() => {
  sdk.watchDocument();
  const s = B.findAllSelected();
  return s.length > 0 && !B.isTransformLocked(s[0]!);
});
type Item = [id: string, label: string, icon: string];
const items = computed<Item[]>(() => {
  const look: Item[] = [
    ['adjust', 'Adjust', 'adjust'],
    ['looks', 'Filters', 'wheel'],
    ['effects', 'Effects', 'effects'],
  ];
  switch (kind.value) {
    case null:
      return [];
    case 'image': {
      const id = target.value!;
      const cut: Item[] = ui.hasFeature('cutout')
        ? [['cutout', cuttingOut(sdk, id) ?? (isCutOut(sdk, id) ? 'Background' : 'Cut out'), 'cutout']]
        : [];
      return [['crop', 'Crop', 'crop'], ...cut, ...look, ['color', 'Opacity', 'layer']];
    }
    case 'text':
      return [
        ['text', 'Text', 'text'],
        ['color', 'Color', 'pipette'],
        ['effects', 'Effects', 'effects'],
      ];
    case 'graphic':
      return [
        ['color', 'Color', 'pipette'],
        ['effects', 'Effects', 'effects'],
      ];
    default:
      return look;
  }
});
watch(kind, () => {
  if (!items.value.some(([id]) => id === tray.value)) {
    tray.value = null;
  }
});

const knob = computed({
  get: () => ui.getGlobalStateValue('image.knob', 'exposure'),
  set: (v) => ui.setGlobalStateValue('image.knob', v),
});

function open(id: string): void {
  const on = target.value;
  if (on === null) {
    return;
  }
  if (!B.isSelected(on)) {
    engine.store.select([on]);
  }
  if (id === 'crop') {
    tray.value = null;
    sdk.usePointerTool('crop');
    return;
  }
  if (id === 'cutout') {
    sdk.actions.run('image.cutout').catch((e: unknown) => report(sdk, e));
    return;
  }
  tray.value = tray.value === id ? null : id;
  if (tray.value === 'adjust') {
    sdk.edits.color(on);
  }
}
</script>

<template>
  <section v-if="items.length && sdk.pointerTool !== 'crop'" class="simple-bar" :aria-label="t('Edit')">
    <div v-if="tray" class="tray" :data-tray="tray">
      <template v-if="tray === 'adjust'">
        <Built id="image.tray.adjust" :key="`${target}.${knob}`" :sdk />
        <div class="knobs" role="radiogroup" :aria-label="t('Adjust')">
          <button
            v-for="[id, label] in KNOBS"
            :key="id"
            type="button"
            role="radio"
            :aria-checked="knob === id"
            @click="knob = id"
          >
            {{ t(label) }}
          </button>
        </div>
      </template>
      <LookShelf
        v-else-if="(tray === 'looks' || tray === 'effects') && target !== null"
        :key="`${tray}.${target}`"
        :sdk
        :target
        :of="tray"
      />
      <Built v-else-if="tray === 'text'" id="ly.img.inspector.text" :key="`text.${target}`" :sdk panel />
      <Built v-else id="image.tray.color" :key="`color.${target}`" :sdk />
    </div>
    <div class="acts" role="toolbar">
      <button
        v-for="[id, label, icon] in items"
        :key="id"
        type="button"
        class="button plain"
        :class="{ active: tray === id }"
        :data-act="id"
        :aria-expanded="tray === id"
        @click="open(id)"
      >
        <Icon :name="icon" :sdk /><span class="label">{{ t(label) }}</span>
      </button>
      <template v-if="held">
        <span class="gap" />
        <Built
          v-for="id in ['replace', 'duplicate', 'delete']"
          :id="`ly.img.${id}.canvasMenu`"
          :key="id"
          :sdk
        />
      </template>
      <button v-if="tray" type="button" class="button accent" data-act="done" @click="tray = null">
        {{ t('Done') }}
      </button>
    </div>
  </section>
</template>
