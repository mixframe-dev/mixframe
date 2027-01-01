<script setup lang="ts">
/** What stands where a model would be, for people who bring their own key. */
import { computed } from 'vue';
import { CLOUDS, type Purpose } from '../../ai/services/cloud';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
const { sdk, about, purposes } = defineProps<{
  sdk: Mixframe;
  about: string;
  /** Only services that can do one of these. */
  purposes?: Purpose[];
}>();
const C = sdk.connections;
const services = computed(() =>
  C.services.filter((id) => !purposes || C.purposesOf(id).some((p) => purposes.includes(p.id))),
);
const t = (s: string): string => sdk.i18n.translate(s);
</script>
<template>
  <div class="connect-card">
    <strong>{{ t(C.state.list.length ? 'Choose a model' : 'Connect a service') }}</strong>
    <p>{{ t(about) }}</p>
    <button
      v-for="id in services"
      :key="id"
      type="button"
      class="service"
      :data-connect="id"
      @click="C.show(id)"
    >
      <span
        ><b>{{ CLOUDS[id].label }}</b></span
      ><em v-if="C.get(id)">{{ t('Connected') }}</em
      ><Icon name="back" class="flip" :sdk="sdk" />
    </button>
    <small>{{ t('With an API key of your own.') }}</small>
  </div>
</template>
