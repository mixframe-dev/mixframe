<script setup lang="ts">
/** A picture of the editor. */
import { withBase } from 'vitepress';

const { shot, alt, eager } = defineProps<{ shot: string; alt: string; eager?: boolean }>();
</script>

<template>
  <img
    class="window"
    :src="withBase(`/shots/${shot}.webp`)"
    :alt
    width="1440"
    height="900"
    :loading="eager ? 'eager' : 'lazy'"
  />
</template>
