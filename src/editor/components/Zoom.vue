<script setup lang="ts">
/** How large a viewer shows its picture. Zero fits it to the space there is. */
import { computed } from 'vue';
import type { Mixframe } from '../sdk';
const { sdk, level, fitted } = defineProps<{ sdk: Mixframe; level: number; fitted: boolean }>();
const emit = defineEmits<{ set: [number] }>();
const t = (s: string): string => sdk.i18n.translate(s);
const STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 4];
const now = computed(() => (fitted ? 0 : level));
const show = (z: number): string => `${Math.round(z * 100)}%`;
</script>
<template>
  <select
    class="zoom-pick"
    :value="now"
    :aria-label="t('Zoom')"
    :title="t('Zoom')"
    :data-about="t('Size of the picture in this viewer. Ctrl or ⌘ and scroll works too')"
    data-id="zoom"
    @change="emit('set', Number(($event.target as HTMLSelectElement).value))"
  >
    <option :value="0">{{ fitted ? `${t('Fit')} ${show(level)}` : t('Fit') }}</option>
    <option v-if="now && !STEPS.includes(now)" :value="now">{{ show(now) }}</option>
    <option v-for="z in STEPS" :key="z" :value="z">{{ show(z) }}</option>
  </select>
</template>
