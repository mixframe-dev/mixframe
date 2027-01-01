<script setup lang="ts">
/** What features put in one place of the window. */
import { computed } from 'vue';
import type { Region, RegionPart } from '../feature';
import type { Mixframe } from '../sdk';

const { sdk, name } = defineProps<{
  sdk: Mixframe;
  name: Region;
  /** Whether things may move. */ moves?: boolean;
}>();
const parts = computed(() =>
  sdk.partsOf(name).map((part: RegionPart) => {
    const props = part.props ? part.props(sdk) : {};
    return { part, props, key: props ? part.key?.(props) : undefined };
  }),
);
</script>

<template>
  <template v-for="({ part, props, key }, i) in parts" :key="i">
    <Transition v-if="part.motion" :css="moves" :name="part.motion">
      <component :is="part.component" v-if="props" :key :sdk v-bind="props" />
    </Transition>
    <component :is="part.component" v-else-if="props" :key :sdk v-bind="props" />
  </template>
</template>
