<script setup lang="ts">
/** Playing and the position, for when the picture is folded away. */
import { computed } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import Timecode from '../../editor/components/Timecode.vue';
import type { Mixframe } from '../../editor/sdk';
import { fpsOf } from '../timeline/marks';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const page = computed(() => {
  sdk.watchDocument();
  return sdk.engine.scene.getCurrentPage();
});
const playing = computed(() => {
  sdk.watchDocument();
  return page.value !== null && sdk.engine.runtime.isPlaying(page.value);
});
const total = computed(() => {
  sdk.watchDocument();
  return page.value === null ? 0 : sdk.engine.runtime.evaluator.duration(page.value);
});
const toggle = (): void => {
  sdk.actions.run('video.playPause').catch((e: unknown) => report(sdk, e));
};
</script>

<template>
  <button
    type="button"
    class="button plain bare"
    :aria-label="t(playing ? 'Pause' : 'Play')"
    :title="t(playing ? 'Pause' : 'Play')"
    @click="toggle"
  >
    <Icon :name="playing ? 'pause' : 'play'" :sdk="sdk" />
  </button>
  <Timecode
    :value="sdk.clock.value"
    :fps="fpsOf(sdk)"
    :label="t('Position')"
    @set="page !== null && sdk.engine.block.setPlaybackTime(page, $event)"
  /><Timecode class="total" :value="total" :fps="fpsOf(sdk)" :label="t('Length')" fixed />
</template>
