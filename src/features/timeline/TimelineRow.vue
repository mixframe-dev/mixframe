<script setup lang="ts">
/** The timeline with its tabs, its bar and its tools. */
import { computed } from 'vue';
import { Area, Built, Icon, report } from '../../editor/components/builder';
import Meter from '../../editor/components/Meter.vue';
import type { Mixframe } from '../../editor/sdk';
import { useBarOrder } from '../../editor/shell/bar-order';
import Region from '../../editor/shell/Region.vue';
import Sequences from '../sequences/Sequences.vue';
import Timeline from './Timeline.vue';
import ToolStrip from '../../editor/components/ToolStrip.vue';

const { sdk } = defineProps<{ sdk: Mixframe; moves?: boolean }>();
const { ui } = sdk;
const m = ui.model;
const t = (s: string): string => sdk.i18n.translate(s);
const has: typeof ui.hasFeature = (f) => ui.hasFeature(f);
const order = useBarOrder(sdk);
const page = computed(() => {
  sdk.watchDocument();
  return sdk.engine.scene.getCurrentPage();
});
const mixer = computed(() => has('mixer') && ui.getGlobalStateValue('nle.mixer', false));
/** The nested sequence that is open. */
const inside = computed(() => {
  sdk.watchDocument();
  const root = sdk.edits.root();
  return root === sdk.edits.page() ? null : root;
});
const toggleMixer = (): void => {
  sdk.actions.run('mixer.toggle').catch((e: unknown) => report(sdk, e));
};
</script>

<template>
  <Area v-if="has('sequences') && page !== null" :sdk name="sequences" single><Sequences :sdk /></Area>
  <div class="controls">
    <Area :sdk name="timeline-controls" single
      ><Built
        v-for="(c, i) in order('ly.img.video.timeline.controls.bar')"
        :id="c.id"
        :key="c.key ?? c.id + i"
        :sdk
        :payload="c"
    /></Area>
  </div>
  <div v-if="inside !== null" class="inside">
    <button type="button" class="out" @click="sdk.edits.enter(null)">
      <Icon name="back" :sdk="sdk" />{{ t('Back to the whole film') }}</button
    ><span
      >{{ t('Inside') }} <b>{{ sdk.utils.generateBlockName(inside) }}</b><template v-if="!m.phone"
        >. {{ t('The timeline shows only this part') }}</template
      ></span
    >
  </div>
  <div class="lower">
    <Transition :css="moves" name="tools"
      ><div v-if="has('trimTools') && ui.level >= 2 && !m.phone" class="toolslot">
        <Area :sdk name="timeline-tools" single><ToolStrip :sdk /></Area></div
    ></Transition>
    <Timeline :sdk />
    <Area v-if="mixer && m.phone" :sdk name="mixer" single><Region :sdk name="mixer" /></Area>
    <button
      v-if="has('meters') && !m.phone && page !== null"
      type="button"
      class="monitor"
      :aria-pressed="mixer"
      :title="
        t(
          has('mixer')
            ? mixer
              ? 'Level of the mix. Click to close the mixer'
              : 'Level of the mix. Click for the mixer'
            : 'Level of the mix',
        )
      "
      :disabled="!has('mixer')"
      @click="toggleMixer"
    >
      <Meter :sdk :id="page" scale />
    </button>
  </div>
</template>
