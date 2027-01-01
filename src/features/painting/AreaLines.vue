<script setup lang="ts">
/** The line around the selected area, whichever tool is in hand, and the bar that goes with it. */
import { computed } from 'vue';
import type { Mixframe } from '../../editor/sdk';
import PixelBar from './PixelBar.vue';
import { PIXEL_TOOLS } from './tools';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, ui, area } = sdk;
const zoom = computed(() => {
  sdk.watchDocument();
  return engine.scene.getZoomLevel();
});
const path = computed(() => {
  sdk.watchDocument();
  return ui.getGlobalStateValue('area', 0) > 0 && area.exists ? area.path : '';
});
const tool = computed(() => sdk.pointerTool);
const bar = computed(() => PIXEL_TOOLS.has(tool.value) || (path.value !== '' && tool.value !== 'crop'));
const brushing = computed(() => ['brush', 'eraser', 'heal', 'clone', 'dodge', 'burn'].includes(tool.value));
const canvas = computed(() => sdk.root!.shadowRoot!.querySelector<HTMLElement>('.canvas'));
const stage = computed(() => canvas.value?.querySelector<HTMLElement>('.stage'));
</script>

<template>
  <Teleport v-if="stage && path" :to="stage">
    <svg class="ants">
      <g :transform="`scale(${zoom})`">
        <path :d="path" />
        <path :d="path" />
      </g>
    </svg>
  </Teleport>
  <Teleport v-if="canvas && bar" :to="canvas"><PixelBar :sdk :tool :brushing /></Teleport>
</template>
