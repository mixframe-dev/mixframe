<script setup lang="ts">
import type { Mixframe } from '../../editor/sdk';
import Wheel from '../../editor/components/Wheel.vue';
defineProps<{ sdk: Mixframe; id: number }>();
</script>
<template>
  <div class="wheels">
    <Wheel
      v-for="[n, l] in [
        ['lift', 'Shadows'],
        ['gamma', 'Midtones'],
        ['gain', 'Highlights'],
        ['offset', 'Everything'],
      ]"
      :id
      :key="n"
      :sdk
      :name="n!"
      :label="l!"
    />
  </div>
</template>
