<script setup lang="ts">
/** On a phone only one viewer fits: the source, or the picture. */
import { computed } from 'vue';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const viewer = computed({
  get: () => sdk.ui.getGlobalStateValue<'source' | 'record'>('nle.viewer', 'source'),
  set: (v) => sdk.ui.setGlobalStateValue('nle.viewer', v),
});
</script>

<template>
  <header class="sides">
    <div class="switch" role="tablist">
      <button type="button" role="tab" :aria-selected="viewer === 'source'" @click="viewer = 'source'">
        {{ t('Source') }}</button><button
        type="button"
        role="tab"
        :aria-selected="viewer === 'record'"
        @click="viewer = 'record'"
      >
        {{ t('Record') }}
      </button>
    </div>
    <button
      type="button"
      class="button plain bare"
      :aria-label="t('Close the source')"
      data-id="close-source"
      @click="sdk.actions.run('source.close')"
    >
      <Icon name="close" :sdk="sdk" />
    </button>
  </header>
</template>
