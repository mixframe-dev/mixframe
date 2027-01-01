<script setup lang="ts">
/** Choosing what Advanced shows, one feature at a time. */
import { computed, ref } from 'vue';
import { GROUPS, type Feature } from '../../editor/state/presets';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const query = ref('');
const all = computed(() => new Map(sdk.ui.listFeatures().map((f) => [f.id, f])));
const groups = computed(() =>
  GROUPS.map(([title, ids]) => ({
    title,
    items: ids
      .flatMap((id) => all.value.get(id) ?? [])
      .filter((f) => sdk.ui.canChoose(f.id) && t(f.label).toLowerCase().includes(query.value.toLowerCase())),
  })).filter((g) => g.items.length),
);
const set = (ids: Feature[], on: boolean): void =>
  sdk.ui.choose(Object.fromEntries(ids.map((id) => [id, on])));
const count = computed(() => {
  const l = [...all.value.values()].filter((f) => sdk.ui.canChoose(f.id));
  return `${l.filter((f) => f.on).length} / ${l.length}`;
});
</script>
<template>
  <div class="features">
    <input
      v-model="query"
      class="search"
      type="search"
      :placeholder="t('Find a feature')"
      :aria-label="t('Find a feature')"
      @keydown.stop
    />
    <p class="note">
      <span>{{ count }} {{ t('on') }}</span
      ><button type="button" class="button plain" data-id="reset" @click="sdk.ui.choose(null)">
        {{ t('Show everything') }}
      </button>
    </p>
    <fieldset v-for="g in groups" :key="g.title">
      <legend>
        {{ t(g.title)
        }}<button
          type="button"
          class="button plain"
          @click="
            set(
              g.items.map((f) => f.id),
              !g.items.every((f) => f.on),
            )
          "
        >
          {{ t(g.items.every((f) => f.on) ? 'None' : 'All') }}
        </button>
      </legend>
      <label v-for="f in g.items" :key="f.id" class="check" :data-feature="f.id"
        ><input type="checkbox" :checked="f.on" @change="set([f.id], !f.on)" /><span>{{
          t(f.label)
        }}</span></label
      >
    </fieldset>
  </div>
</template>
