<script setup lang="ts">
/** What is left of a column while it is collapsed: a strip that says what is in it, and brings it back. */
import { Icon } from '../components/builder';
import type { Mixframe } from '../sdk';

const { sdk, side, items } = defineProps<{
  sdk: Mixframe;
  side: 'left' | 'right';
  items: { id: string; label: string; icon: string; isOpen?: boolean }[];
}>();
defineEmits<{ toggle: [id: string] }>();
const t = (s: string): string => sdk.i18n.translate(s);
</script>

<template>
  <aside class="rail" :class="side">
    <button
      v-for="x in items"
      :key="x.id"
      type="button"
      :data-rail="x.id"
      :title="t(`${x.isOpen ? 'Close' : 'Open'} ${x.label}`)"
      :aria-expanded="!!x.isOpen"
      @click="$emit('toggle', x.id)"
    >
      <Icon :name="x.icon" :sdk /><span>{{ t(x.label) }}</span>
    </button>
  </aside>
</template>
