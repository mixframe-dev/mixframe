<script setup lang="ts">
/** Which sizes to make of the open page. */
import { ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { SIZES } from '../photo/sizes';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const chosen = ref(new Set(['portrait-post', 'story', 'wide-post']));
const close = (): void => sdk.ui.setGlobalStateValue('pages.sizes', false);
function flip(id: string): void {
  const next = new Set(chosen.value);
  if (!next.delete(id)) {
    next.add(id);
  }
  chosen.value = next;
}
function make(): void {
  close();
  sdk.commands.run('page.sizes', { sizes: [...chosen.value] }).catch((e: unknown) => report(sdk, e));
}
</script>

<template>
  <div class="backdrop" @pointerdown.self="close">
    <form
      class="dialog frame-window picture-window sizes-window"
      role="dialog"
      aria-modal="true"
      :aria-label="t('All sizes')"
      @submit.prevent="make"
      @keydown.esc.stop="close"
    >
      <header>
        <h2>{{ t('All sizes') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk />
        </button>
      </header>
      <p class="note">{{ t('Each becomes a page of its own, arranged to fit.') }}</p>
      <fieldset v-for="[group, sizes] in SIZES" :key="group">
        <legend>{{ t(group) }}</legend>
        <div class="shapes">
          <button
            v-for="s in sizes"
            :key="s.id"
            type="button"
            class="frame-shape"
            role="checkbox"
            :aria-checked="chosen.has(s.id)"
            :data-size="s.id"
            @click="flip(s.id)"
          >
            <i
              :style="{ aspectRatio: s.width / s.height, [s.width >= s.height ? 'width' : 'height']: '34px' }"
            />
            <b>{{ t(s.label) }}</b><small>{{ s.width }} × {{ s.height }}</small>
          </button>
        </div>
      </fieldset>
      <footer>
        <button type="submit" class="button accent" data-id="make-sizes" :disabled="!chosen.size">
          {{ t('Make') }} {{ chosen.size || '' }}
        </button>
      </footer>
    </form>
  </div>
</template>
