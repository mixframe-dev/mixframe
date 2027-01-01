<script setup lang="ts">
/** The settings of the tool in hand, and what to do with the selected area. */
import { computed, ref } from 'vue';
import { cssColor, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe; tool: string; brushing: boolean }>();
const { ui, brush, area, commands, providers } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const s = computed(() => brush.settings);
const wand = computed(() => ui.getGlobalStateValue('wand', { tolerance: 32, joined: true }));
const has = computed(() => {
  sdk.watchDocument();
  return ui.getGlobalStateValue('area', 0) > 0 && area.exists;
});
const mask = computed(() => {
  sdk.watchDocument();
  return ui.getGlobalStateValue('brush.mask', null) !== null && brush.mask !== null;
});
const source = computed(() => ui.getGlobalStateValue('brush.source', null));
const busy = ref(false);
async function run(id: string, params: Record<string, unknown> = {}): Promise<void> {
  busy.value = true;
  try {
    await commands.run(id, params);
  } catch (e) {
    report(sdk, e);
  } finally {
    busy.value = false;
  }
}
const hex = computed(() => {
  const { r, g, b } = s.value.color;
  return `#${[r, g, b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
});
const pick = (e: Event): void => {
  const v = (e.target as HTMLInputElement).value;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255) as [number, number, number];
  brush.set({ color: { r, g, b, a: 1 } });
};
const SLIDERS = [
  ['size', 'Size', 1, 400, 1],
  ['hardness', 'Hardness', 0, 1, 100],
  ['opacity', 'Opacity', 0.05, 1, 100],
] as const;
const slider = (key: (typeof SLIDERS)[number][0]): number => s.value[key];
const value = (e: Event): number => Number((e.target as HTMLInputElement).value);
</script>

<template>
  <div class="crop-bar pixel-bar" role="toolbar" :aria-label="t('Tool settings')" @pointerdown.stop>
    <div class="crop-row">
      <template v-if="brushing">
        <template v-if="mask && (tool === 'brush' || tool === 'eraser')">
          <template v-if="tool === 'brush'"
            ><button
              v-for="[hide, label] in [
                [true, 'Hide'],
                [false, 'Show'],
              ] as const"
              :key="label"
              type="button"
              class="button plain"
              :class="{ active: s.hide === hide }"
              :aria-pressed="s.hide === hide"
              @click="brush.set({ hide })"
            >
              {{ t(label) }}
            </button></template
          >
          <button type="button" class="button plain" data-id="mask-done" @click="brush.mask = null">
            {{ t('Leave the mask') }}
          </button>
        </template>
        <label v-else-if="tool === 'brush'" class="brush-color" :title="t('Color')"
          ><span :style="{ background: cssColor(s.color) }" /><input
            type="color"
            :value="hex"
            :aria-label="t('Color')"
            @input="pick"
        /></label>
        <span v-if="tool === 'clone' && !source" class="hint">{{ t('Alt-click where to copy from') }}</span>
        <template v-for="[key, label, min, max, shown] in SLIDERS" :key="key">
          <label v-if="tool !== 'heal' || key === 'size'" class="lean"
            >{{ t(label)
            }}<input
              type="range"
              :min="min"
              :max="max"
              :step="key === 'size' ? 1 : 0.01"
              :value="slider(key)"
              :data-id="`brush-${key}`"
              :style="{ '--at': `${((slider(key) - min) / (max - min)) * 100}%`, '--zero': '0%' }"
              @input="brush.set({ [key]: value($event) })"
            /><output>{{ Math.round(slider(key) * shown) }}{{ key === 'size' ? '' : '%' }}</output></label
          >
        </template>
      </template>
      <template v-else-if="tool === 'wand'">
        <label class="lean"
          >{{ t('Tolerance')
          }}<input
            type="range"
            min="0"
            max="128"
            :value="wand.tolerance"
            :style="{ '--at': `${(wand.tolerance / 128) * 100}%`, '--zero': '0%' }"
            @input="ui.setGlobalStateValue('wand', { ...wand, tolerance: value($event) })"
          /><output>{{ wand.tolerance }}</output></label
        >
        <button
          type="button"
          class="button plain"
          :class="{ active: wand.joined }"
          :aria-pressed="wand.joined"
          @click="ui.setGlobalStateValue('wand', { ...wand, joined: !wand.joined })"
        >
          {{ t('Only what touches') }}
        </button>
      </template>
      <button
        v-if="!brushing && providers.has('background-removal')"
        type="button"
        class="button plain"
        data-id="area-subject"
        :disabled="busy"
        @click="run('area.subject')"
      >
        {{ t(busy ? 'Working' : 'Select the subject') }}
      </button>
      <button v-if="!brushing && !has" type="button" class="button plain" @click="run('area.all')">
        {{ t('Select all') }}
      </button>
    </div>
    <div v-if="has" class="crop-row">
      <button type="button" class="button plain" data-id="area-mask" @click="run('area.mask')">
        {{ t('Mask') }}
      </button>
      <button type="button" class="button plain" data-id="area-copy" @click="run('area.copy')">
        {{ t('Copy to a layer') }}
      </button>
      <button type="button" class="button plain" data-id="area-fill" @click="run('area.fill')">
        {{ t('Fill') }}
      </button>
      <button type="button" class="button plain" data-id="area-erase" @click="run('area.erase')">
        {{ t('Erase') }}
      </button>
      <button type="button" class="button plain" data-id="area-heal" @click="run('area.heal')">
        {{ t('Heal') }}
      </button>
      <button type="button" class="button plain" data-id="area-invert" @click="run('area.invert')">
        {{ t('Invert') }}
      </button>
      <button type="button" class="button plain" data-id="area-none" @click="run('area.none')">
        {{ t('Deselect') }}
      </button>
    </div>
  </div>
</template>
