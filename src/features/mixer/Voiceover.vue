<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { Voiceover } from './voiceover';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const V = new Voiceover(sdk);
const s = V.state;
const t = (x: string): string => sdk.i18n.translate(x);
const possible = Voiceover.possible;
const take = computed(() => {
  sdk.watchDocument();
  return s.phase === 'idle' && V.hasTake;
});
const clock = computed(
  () =>
    `${Math.floor(Math.max(0, s.seconds) / 60)}:${(Math.max(0, s.seconds) % 60).toFixed(1).padStart(4, '0')}`,
);
const open = (d?: string): void => void V.listen(d).catch(() => {});
if (possible) {
  open();
}
onBeforeUnmount(() => V.close());
</script>
<template>
  <div class="voiceover">
    <p v-if="!possible" class="note">{{ t('This browser can’t record sound.') }}</p>
    <template v-else>
      <p class="note">
        {{
          t(
            'The film plays from the playhead while you speak. Headphones keep its sound out of the recording.',
          )
        }}
      </p>
      <p v-if="s.error" class="note error" role="alert">{{ t(s.error) }}</p>
      <label v-if="s.devices.length" class="mic"
        >{{ t('Microphone')
        }}<select
          :value="s.device"
          :disabled="s.phase !== 'idle'"
          @change="open(($event.target as HTMLSelectElement).value)"
          @keydown.stop
        >
          <option v-for="d in s.devices" :key="d.id" :value="d.id">{{ d.label }}</option>
        </select></label
      >
      <div
        class="mic-level"
        role="meter"
        :aria-label="t('Microphone level')"
        :aria-valuenow="Math.round(s.level * 100)"
        :class="{ hot: s.clipped }"
      >
        <i
          :style="{
            transform: `scaleX(${Math.min(1, Math.max(0, 1 + Math.log10(Math.max(1e-3, s.level)) / 2.5))})`,
          }"
        />
      </div>
      <small v-if="s.clipped" class="note error">{{
        t('Too loud: move back or turn the microphone down')
      }}</small>
      <label class="check"
        ><input v-model="s.hear" type="checkbox" :disabled="s.phase !== 'idle'" />{{
          t('Hear the film while recording')
        }}</label
      >
      <div class="rec">
        <button
          v-if="s.phase === 'idle'"
          type="button"
          class="button regular large"
          data-id="record"
          :disabled="!s.open"
          @click="V.start()"
        >
          <i class="dot" />{{ t(take ? 'Record more' : 'Record') }}
        </button>
        <button
          v-else
          type="button"
          class="button accent large"
          data-id="stop"
          :disabled="s.phase === 'saving'"
          @click="V.stop()"
        >
          <Icon name="stop" :sdk="sdk" />{{
            s.phase === 'counting' ? s.count : s.phase === 'saving' ? t('Saving…') : `${t('Stop')}  ${clock}`
          }}
        </button>
        <button
          v-if="s.phase === 'recording' || take"
          type="button"
          class="button plain"
          data-id="discard"
          @click="V.discard()"
        >
          {{ t(take ? 'Discard and redo' : 'Discard') }}
        </button>
      </div>
    </template>
  </div>
</template>
