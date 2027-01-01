<script setup lang="ts">
/** The label that follows the pointer while footage is on its way to the timeline. */
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import type { Tag } from './drag-to-timeline';

const { sdk } = defineProps<{ sdk: Mixframe; carried: Tag }>();
const t = (s: string): string => sdk.i18n.translate(s);
</script>

<template>
  <div class="carried" :style="{ left: `${carried.x}px`, top: `${carried.y}px` }">
    <span
      ><Icon :name="{ both: 'filmWave', picture: 'film', sound: 'wave' }[carried.take]" :sdk="sdk" />{{
        carried.name
      }}</span
    ><small>{{ carried.duration.toFixed(2) }} s</small><small>{{ t(carried.text) }}</small>
  </div>
</template>
