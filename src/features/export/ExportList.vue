<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import { left } from '../../editor/services/export-queue';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const now = ref(0);
const items = computed(() => {
  void now.value;
  return sdk.exports.items.map((i) => ({
    i,
    status: i.status,
    progress: i.progress,
    error: i.error,
    left: left(i),
  }));
});
const tick = setInterval(() => {
  if (sdk.exports.busy) {
    now.value++;
  }
}, 1000);
onBeforeUnmount(() => clearInterval(tick));
const save = (b: Blob, name: string): void =>
  void sdk.utils.downloadFile(b, b.type as never, name).catch((e) => report(sdk, e));
</script>
<template>
  <section v-if="items.length" class="exports" :aria-label="t('Exports')">
    <div
      v-for="x in items.slice(0, 5)"
      :key="x.i.id"
      class="export"
      :class="x.status"
      role="status"
      :data-status="x.status"
    >
      <span class="what"
        ><strong>{{ t(x.i.label) }}</strong
        ><small>{{
          x.status === 'failed'
            ? x.error
            : x.status === 'running'
              ? `${Math.floor(x.progress * 100)}%${x.left ? `  ·  ${t(x.left)}` : ''}`
              : t({ waiting: 'Waiting', done: 'Finished', cancelled: 'Cancelled' }[x.status])
        }}</small></span
      >
      <button
        v-if="x.status === 'done' && x.i.to?.show"
        type="button"
        class="button plain"
        data-id="show"
        @click="x.i.to.show()"
      >
        {{ t('Show') }}
      </button>
      <button
        v-else-if="x.status === 'done' && !x.i.to"
        type="button"
        class="button plain"
        data-id="save"
        @click="save(x.i.file!, x.i.name)"
      >
        {{ t('Save') }}
      </button>
      <button
        type="button"
        class="button plain bare"
        data-id="dismiss"
        :aria-label="t(x.status === 'running' || x.status === 'waiting' ? 'Cancel' : 'Dismiss')"
        :title="t(x.status === 'running' || x.status === 'waiting' ? 'Cancel' : 'Dismiss')"
        @click="x.status === 'running' || x.status === 'waiting' ? x.i.cancel() : sdk.exports.dismiss(x.i.id)"
      >
        <Icon name="close" :sdk="sdk" />
      </button>
      <span v-if="x.status === 'running'" class="progress"
        ><i :style="{ width: `${x.progress * 100}%` }"
      /></span>
    </div>
    <small v-if="items.length > 5" class="note">{{ `+${items.length - 5}` }}</small>
  </section>
</template>
