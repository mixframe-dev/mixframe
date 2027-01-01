<script setup lang="ts">
import { computed } from 'vue';
import type { Job } from '../../ai/providers';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const shown = computed(() => {
  sdk.watchDocument();
  return sdk.providers.jobs.slice(0, 12).map((job) => ({
    job,
    status: job.status,
    progress: job.progress,
    message: job.message,
    title: String(job.input.prompt ?? job.input.text ?? job.label),
  }));
});
const over = (s: Job['status']): boolean => s !== 'waiting' && s !== 'running';
const words = {
  waiting: 'Waiting',
  running: 'Working',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};
</script>
<template>
  <section v-if="shown.length" class="jobs" aria-live="polite">
    <header>
      <h3>{{ t('Recent') }}</h3>
      <button
        v-if="shown.some((j) => over(j.status))"
        type="button"
        class="button plain"
        @click="sdk.providers.clear()"
      >
        {{ t('Clear') }}
      </button>
    </header>
    <div v-for="j in shown" :key="j.job.id" class="job" :class="j.status">
      <span class="what"
        ><strong :title="j.title">{{ j.title }}</strong
        ><small>{{
          j.status === 'failed'
            ? j.job.error?.message
            : j.message && !over(j.status)
              ? j.message
              : t(words[j.status])
        }}</small></span
      >
      <button
        v-if="!over(j.status)"
        type="button"
        class="button plain bare"
        :aria-label="t('Cancel')"
        :title="t('Cancel')"
        @click="j.job.cancel()"
      >
        <Icon name="close" :sdk="sdk" />
      </button>
      <span v-if="!over(j.status)" class="progress" :class="{ busy: j.progress === undefined }"
        ><i :style="j.progress === undefined ? {} : { width: `${j.progress * 100}%` }"
      /></span>
    </div>
  </section>
</template>
