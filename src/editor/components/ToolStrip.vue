<script setup lang="ts">
/** The tools, all in sight beside the timeline. */
import { computed } from 'vue';
import { Icon } from './builder';
import type { Mixframe } from '../sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const now = computed(() => sdk.pointerTool);
const shown = computed(() => sdk.pointerTools);
const tip = (id: string, label: string): string => {
  const key = sdk.shortcuts.label(`tool.${id}`);
  return key ? `${t(label)} (${key})` : t(label);
};
</script>
<template>
  <div class="toolstrip" role="toolbar" aria-orientation="vertical" :aria-label="t('Tools')">
    <button
      v-for="x in shown"
      :key="x.id"
      type="button"
      :aria-pressed="now === x.id"
      :aria-label="t(x.label)"
      :title="tip(x.id, x.label)"
      :data-about="t(x.about)"
      :data-tool="x.id"
      @click="sdk.usePointerTool(x.id)"
    >
      <Icon :name="x.icon" :sdk="sdk" />
    </button>
  </div>
</template>
