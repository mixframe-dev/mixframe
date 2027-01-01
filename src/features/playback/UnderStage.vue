<script setup lang="ts">
/** Under the picture: the full controls, or marks and playing while there is a source beside it. */
import { computed } from 'vue';
import { Area, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import EditBar from './EditBar.vue';
import { besideStage } from '../source-monitor/state';
import Program from './Program.vue';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui } = sdk;
const m = ui.model;
const page = computed(() => {
  sdk.watchDocument();
  return sdk.engine.scene.getCurrentPage();
});
const range = computed(() => {
  sdk.watchDocument();
  return page.value === null ? null : sdk.edits.cuts.range;
});
const playing = computed(() => {
  sdk.watchDocument();
  return page.value !== null && sdk.engine.runtime.isPlaying(page.value);
});
const act = (id: string): void => {
  sdk.actions.run(id).catch((e: unknown) => report(sdk, e));
};
</script>

<template>
  <Area v-if="page !== null && ui.hasFeature('recordControls') && !m.phone" :sdk name="record-controls" single
    ><Program :sdk
  /></Area>
  <EditBar
    v-else-if="besideStage(sdk)"
    class="record"
    :sdk
    record
    :edits="m.phone"
    :now="sdk.clock.value"
    :length="range ? range.end - range.start : 0"
    :marked="range !== null"
    :playing
    @play="act('video.playPause')"
    @in="act('timeline.mark-in')"
    @out="act('timeline.mark-out')"
    @clear="act('timeline.clear-range')"
  />
</template>
