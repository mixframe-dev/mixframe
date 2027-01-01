<script setup lang="ts">
/** The button under a viewer that says what to draw over its picture. Stays open while things are turned on and off. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { GuideViewer } from '../../scene/canvas/guides';
import { Icon } from '../../editor/components/builder';
import { overlay, OVERLAYS, overlaysOf } from './overlays';
import type { Mixframe } from '../../editor/sdk';
const { sdk, viewer } = defineProps<{ sdk: Mixframe; viewer: GuideViewer }>();
const { ui, edits: E } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const box = ref<HTMLElement>();
const at = ref<{ x: number; y: number } | null>(null);
const on = computed(() => overlaysOf(sdk, viewer));
const lines = computed(() => {
  sdk.watchDocument();
  return E.guides.get(viewer);
});
const some = computed(() => lines.value.x.length + lines.value.y.length > 0);
const drawn = computed(() => on.value.some((x) => x !== 'guides' || some.value));
const flag = (id: string, or: boolean) =>
  computed({ get: () => ui.getGlobalStateValue(id, or), set: (v) => ui.setGlobalStateValue(id, v) });
const locked = flag('nle.guides.locked', false);
const grid = computed({
  get: () => ui.getGlobalStateValue('nle.grid', 12),
  set: (v) => {
    ui.setGlobalStateValue('nle.grid', v);
    overlay(sdk, viewer, 'grid', true);
  },
});
async function show(): Promise<void> {
  if (at.value) {
    at.value = null;
    return;
  }
  const host = root.value!.closest('.editor')!.getBoundingClientRect();
  const r = root.value!.getBoundingClientRect();
  at.value = { x: r.left - host.left, y: 0 };
  await nextTick();
  const b = box.value!;
  at.value = {
    x: Math.max(6, Math.min(r.left - host.left, host.width - b.offsetWidth - 6)),
    y: Math.max(6, r.top - host.top - b.offsetHeight - 6),
  };
  b.querySelector<HTMLElement>('input')?.focus();
}
function clear(): void {
  E.guides.clear(viewer);
  sdk.engine.editor.addUndoStep();
}
const away = (e: Event): void => {
  if (at.value && !e.composedPath().some((x) => x === box.value || x === root.value)) {
    at.value = null;
  }
};
onMounted(() => addEventListener('pointerdown', away, true));
onBeforeUnmount(() => removeEventListener('pointerdown', away, true));
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    at.value = null;
    root.value?.focus();
  }
}
</script>
<template>
  <button
    ref="root"
    type="button"
    class="button plain bare"
    :class="{ active: drawn }"
    :title="t('Overlays')"
    :data-about="t('Safe margins, crosshair, thirds, a grid, rulers and guides')"
    :aria-label="t('Overlays')"
    aria-haspopup="true"
    :aria-expanded="at !== null"
    data-id="overlays"
    @click="show"
  >
    <Icon name="safe" :sdk="sdk" />
  </button>
  <Teleport v-if="at" :to="root!.closest('.editor')!">
    <div
      ref="box"
      class="menu context overlay-menu"
      :style="{ left: `${at.x}px`, top: `${at.y}px` }"
      role="dialog"
      :aria-label="t('Overlays')"
      @keydown="key"
    >
      <label v-for="[id, label, about] in OVERLAYS" :key="id" class="check"
        ><span
          >{{ t(label) }}<small v-if="about">{{ t(about) }}</small></span
        ><input
          type="checkbox"
          :data-id="id"
          :checked="on.includes(id)"
          @change="overlay(sdk, viewer, id, ($event.target as HTMLInputElement).checked)"
      /></label>
      <hr />
      <label class="check"
        ><span>{{ t('Grid columns') }}</span
        ><select v-model.number="grid" data-id="columns">
          <option v-for="n in [4, 6, 8, 10, 12, 16, 24, 32]" :key="n" :value="n">{{ n }}</option>
        </select></label
      >
      <label class="check"
        ><span>{{ t('Lock guides') }}</span
        ><input v-model="locked" type="checkbox" data-id="lock"
      /></label>
      <button type="button" class="button plain left" data-id="clear-guides" :disabled="!some" @click="clear">
        <span class="label">{{ t('Remove all guides') }}</span>
      </button>
    </div>
  </Teleport>
</template>
