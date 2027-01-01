<script setup lang="ts">
/** Left of the picture: a clip to pick a part from, its sound, or the settings of the clip picked on the timeline. */
import { computed, watch } from 'vue';
import { Area, Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import EffectControls from '../effects/EffectControls.vue';
import Source from './SourceMonitor.vue';
import { effectsOpen, sourceOf } from './state';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui } = sdk;
const m = ui.model;
const t = (s: string): string => sdk.i18n.translate(s);
const viewer = computed(() => ui.getGlobalStateValue<'source' | 'record'>('nle.viewer', 'source'));
const source = computed(() => sourceOf(sdk));
/** The left viewer: a clip's picture, its sound, or the settings of the clip picked on the timeline. */
const effects = computed(() => effectsOpen(sdk));
const face = computed<'picture' | 'wave' | 'effects'>({
  get: () => {
    const v = ui.getGlobalStateValue<'picture' | 'wave' | 'effects'>('nle.source.tab', 'picture');
    return !source.value
      ? 'effects'
      : v === 'effects' && !effects.value
        ? 'picture'
        : v === 'wave' && !ui.getGlobalStateValue('nle.source.sound', false)
          ? 'picture'
          : v;
  },
  set: (v) => {
    if (v === 'effects') {
      ui.setGlobalStateValue('nle.effects', true);
    }
    ui.setGlobalStateValue('nle.source.tab', v);
  },
});
const shutPane = (): void => {
  if (face.value === 'effects') {
    ui.setGlobalStateValue('nle.effects', false);
    ui.setGlobalStateValue('nle.source.tab', 'picture');
  } else {
    void sdk.actions.run('source.close');
  }
};
watch(source, (now, was) => {
  if (now && now.uri !== was?.uri && face.value === 'effects') {
    face.value = 'picture';
  }
});
</script>

<template>
  <header v-if="!m.phone">
    <div class="faces" role="tablist" :aria-label="t('Source')">
      <button
        v-if="source"
        type="button"
        role="tab"
        :aria-selected="face === 'picture'"
        data-face="picture"
        :title="source.name"
        @click="face = 'picture'"
      >
        <b>{{ t('Source') }}</b><span>{{ source.name }}</span>
      </button>
      <button
        v-if="source && ui.getGlobalStateValue('nle.source.sound', false)"
        type="button"
        role="tab"
        :aria-selected="face === 'wave'"
        data-face="wave"
        @click="face = 'wave'"
      >
        <b>{{ t('Waveform') }}</b>
      </button>
      <button
        v-if="ui.hasFeature('effectControls')"
        type="button"
        role="tab"
        :aria-selected="face === 'effects'"
        data-face="effects"
        @click="face = 'effects'"
      >
        <b>{{ t('Effect Controls') }}</b>
      </button>
    </div>
    <button
      type="button"
      class="button plain bare"
      :title="t(face === 'effects' ? 'Close Effect Controls' : 'Close the source')"
      :aria-label="t(face === 'effects' ? 'Close Effect Controls' : 'Close the source')"
      data-id="close-source"
      @click="shutPane"
    >
      <Icon name="close" :sdk="sdk" />
    </button>
  </header>
  <Area v-if="source" v-show="face !== 'effects'" :sdk name="source-monitor" single
    ><Source
      v-show="face !== 'effects'"
      :key="`${source.uri} ${source.clip ?? ''} ${source.clip === undefined ? '' : source.at}`"
      :sdk
      :clip="source"
      :active="viewer === 'source' && face !== 'effects'"
      :face="face === 'wave' ? 'wave' : 'picture'"
  /></Area>
  <Area v-if="face === 'effects'" :sdk name="effect-controls" single><EffectControls :sdk /></Area>
</template>
