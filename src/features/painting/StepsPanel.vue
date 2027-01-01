<script setup lang="ts">
/** Everything done so far. Any step can be gone back to. */
import { computed, nextTick, ref, watch } from 'vue';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { nameOfStep } from './step-names';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, ui } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const list = ref<HTMLElement>();
const steps = computed(() => {
  sdk.watchDocument();
  const { states, at } = engine.store.timeline;
  return states.map((state, i) => ({
    at: i,
    name: i ? nameOfStep(states[i - 1]!, state) : 'Opened',
    now: i === at,
    undone: i > at,
  }));
});
watch(
  () => steps.value.length,
  () =>
    void nextTick(() =>
      list.value?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }),
    ),
  { immediate: true },
);
</script>

<template>
  <section class="layers panel left column steps" :aria-label="t('History')">
    <header>
      <h2>{{ t('History') }}</h2>
      <button
        type="button"
        class="button plain bare"
        :title="t('Collapse')"
        :aria-label="t('Collapse')"
        @click="ui.setGlobalStateValue('steps.open', false)"
      >
        <Icon name="sideRight" :sdk />
      </button>
    </header>
    <div ref="list" class="steps-list">
      <button
        v-for="s in steps"
        :key="s.at"
        type="button"
        :data-step="s.at"
        :aria-current="s.now"
        :class="{ undone: s.undone }"
        @click="engine.store.travel(s.at)"
      >
        {{ t(s.name) }}
      </button>
    </div>
  </section>
</template>
