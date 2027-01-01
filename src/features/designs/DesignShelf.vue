<script setup lang="ts">
/** Every design, to put on the page that is open. */
import { computed, ref } from 'vue';
import { report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import DesignCard from './DesignCard.vue';
import { DESIGNS } from './designs';
import { showFaces } from './faces';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
showFaces();
const groups = ['All', ...new Set(DESIGNS.map((d) => d.group))];
const group = ref('All');
const list = computed(() => DESIGNS.filter((d) => group.value === 'All' || d.group === group.value));
/** Two columns, each design at its own height, in the shorter one. */
const columns = computed(() => {
  const out = [
    { height: 0, items: [] as typeof DESIGNS },
    { height: 0, items: [] as typeof DESIGNS },
  ];
  for (const d of list.value) {
    const into = out[0]!.height <= out[1]!.height ? out[0]! : out[1]!;
    into.items.push(d);
    into.height += d.height / d.width + 0.08;
  }
  return out;
});
const use = (id: string): void => {
  sdk.commands.run('design.apply', { design: id }).catch((e: unknown) => report(sdk, e));
};
</script>

<template>
  <div class="design-shelf">
    <div class="knobs" role="radiogroup" :aria-label="t('Kind')">
      <button
        v-for="g in groups"
        :key="g"
        type="button"
        role="radio"
        :aria-checked="group === g"
        @click="group = g"
      >
        {{ t(g) }}
      </button>
    </div>
    <div class="columns">
      <div v-for="(c, i) in columns" :key="i">
        <button
          v-for="d in c.items"
          :key="d.id"
          type="button"
          :data-design="d.id"
          :title="t(d.label)"
          :aria-label="t(d.label)"
          @click="use(d.id)"
        >
          <DesignCard :design="d" />
        </button>
      </div>
    </div>
  </div>
</template>
