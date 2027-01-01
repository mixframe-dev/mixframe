<script setup lang="ts">
/** Above the picture: what can be done to what is selected. There is nothing here while nothing is. */
import { computed } from 'vue';
import { Built } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const about = computed(() => {
  sdk.watchDocument();
  return sdk.pointerTool === 'crop' ? '' : sdk.engine.block.findAllSelected().join('.');
});
</script>

<template>
  <div class="selection-bar">
    <div v-if="about" role="toolbar" :aria-label="sdk.i18n.translate('Selection')">
      <Built id="image.bar" :key="about" :sdk />
    </div>
  </div>
</template>
