<script setup lang="ts">
/** Marks and edits, the same under the source and the record side. */
import { Icon, report } from '../../editor/components/builder';
import { carry, type Carried } from '../timeline/drag-to-timeline';
import type { Take } from '../timeline/marks';
import type { Mixframe } from '../../editor/sdk';
const {
  sdk,
  edits = true,
  item,
} = defineProps<{
  sdk: Mixframe;
  now: number;
  length: number;
  marked: boolean;
  playing: boolean;
  record?: boolean;
  /** Under the source: what a drag from here takes along, and what the file has. */
  item?: (take?: Take) => Carried | null;
  video?: boolean;
  sound?: boolean;
  wave?: boolean;
  canMark?: boolean;
  /** Leave out Insert and Overwrite: they are under the source. */
  edits?: boolean;
}>();
defineEmits<{
  play: [];
  in: [];
  out: [];
  clear: [];
  wave: [];
  mark: [];
  back: [];
  forward: [];
  start: [];
  end: [];
}>();
const t = (s: string): string => sdk.i18n.translate(s);
const tip = (label: string, id: string): string =>
  [t(label), (sdk.tick.value, sdk.shortcuts.label(id))].filter(Boolean).join('  ');
const show = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
const take = (): Take => sdk.ui.getGlobalStateValue<Take>('nle.source.take', 'both');
const TAKES = [
  ['both', 'Picture and sound', 'filmWave'],
  ['picture', 'Picture only', 'film'],
  ['sound', 'Sound only', 'wave'],
] as const;
const edit = async (mode: string): Promise<void> => {
  try {
    await sdk.actions.run(`source.${mode}`);
  } catch (e) {
    report(sdk, e);
  }
};
</script>
<template>
  <footer class="editbar" :class="{ full: item && sdk.ui.level === 2 }">
    <span v-if="!item" class="time" :title="t('Position')">{{ show(now) }}</span>
    <template v-else>
      <slot name="zoom" />
      <button
        v-if="canMark"
        type="button"
        class="button plain bare"
        :title="tip('Add a marker', 'marker.add')"
        :data-about="t('Marks this moment of the clip, wherever it is used')"
        :aria-label="t('Add a marker')"
        data-id="marker"
        @click="$emit('mark')"
      >
        <Icon name="flag" :sdk="sdk" />
      </button>
      <button
        v-if="video && sound"
        type="button"
        class="button plain bare"
        :class="{ active: wave }"
        :aria-pressed="wave"
        :title="t('Waveform')"
        :data-about="t('Shows the sound under the picture. Scroll over it to zoom in')"
        :aria-label="t('Waveform')"
        data-id="wave"
        @click="$emit('wave')"
      >
        <Icon name="wave" :sdk="sdk" />
      </button>
    </template>
    <button
      type="button"
      class="button plain bare"
      :title="tip('Mark in', 'timeline.mark-in')"
      :data-about="t(record ? 'Where new footage starts on the timeline' : 'The first frame to use')"
      :aria-label="t('Mark in')"
      data-id="in"
      @click="$emit('in')"
    >
      <Icon name="markIn" :sdk="sdk" />
    </button>
    <button
      v-if="item && sdk.ui.level === 2"
      type="button"
      class="button plain bare extra"
      :title="tip('Go to in', 'go.in')"
      :aria-label="t('Go to in')"
      data-id="go-in"
      @click="$emit('start')"
    >
      <Icon name="goIn" :sdk="sdk" />
    </button>
    <button
      v-if="item && sdk.ui.level === 2"
      type="button"
      class="button plain bare extra"
      :title="tip('One frame back', 'step.back')"
      :aria-label="t('One frame back')"
      data-id="back"
      @click="$emit('back')"
    >
      <Icon name="stepBack" :sdk="sdk" />
    </button>
    <button
      type="button"
      class="button plain bare accent"
      :title="tip(playing ? 'Pause' : 'Play', 'video.playPause')"
      :aria-label="t(playing ? 'Pause' : 'Play')"
      @click="$emit('play')"
    >
      <Icon :name="playing ? 'pause' : 'play'" :sdk="sdk" />
    </button>
    <button
      v-if="item && sdk.ui.level === 2"
      type="button"
      class="button plain bare extra"
      :title="tip('One frame forward', 'step.forward')"
      :aria-label="t('One frame forward')"
      data-id="forward"
      @click="$emit('forward')"
    >
      <Icon name="stepForward" :sdk="sdk" />
    </button>
    <button
      v-if="item && sdk.ui.level === 2"
      type="button"
      class="button plain bare extra"
      :title="tip('Go to out', 'go.out')"
      :aria-label="t('Go to out')"
      data-id="go-out"
      @click="$emit('end')"
    >
      <Icon name="goOut" :sdk="sdk" />
    </button>
    <button
      type="button"
      class="button plain bare"
      :title="tip('Mark out', 'timeline.mark-out')"
      :data-about="t(record ? 'Where new footage ends on the timeline' : 'The last frame to use')"
      :aria-label="t('Mark out')"
      data-id="out"
      @click="$emit('out')"
    >
      <Icon name="markOut" :sdk="sdk" />
    </button>
    <button
      type="button"
      class="button plain bare"
      :disabled="!marked"
      :title="tip('Clear in and out', 'timeline.clear-range')"
      :aria-label="t('Clear in and out')"
      data-id="clear"
      @click="$emit('clear')"
    >
      <Icon name="close" :sdk="sdk" />
    </button>
    <span v-if="!item" class="time" :title="t('Length between in and out')">{{ show(length) }}</span>
    <span class="spacer" />
    <span v-if="item" class="takes" role="radiogroup" :aria-label="t('What to use')">
      <template v-for="[id, label, icon] in TAKES" :key="id"
        ><button
          v-if="video ? sound || id === 'picture' : id === 'sound'"
          type="button"
          role="radio"
          :aria-checked="!video || !sound || take() === id"
          :title="t(label)"
          :data-about="
            t(
              video && sound
                ? 'Drag it to the timeline. Click to choose what Insert and Overwrite use'
                : 'Drag it to the timeline',
            )
          "
          :aria-label="t(label)"
          :data-take="id"
          @pointerdown="carry(sdk, $event, () => item!(id))"
          @click="sdk.ui.setGlobalStateValue('nle.source.take', id)"
        >
          <Icon :name="icon" :sdk="sdk" /></button
      ></template>
    </span>
    <template v-if="edits"
      ><button
        type="button"
        class="button regular"
        :title="tip('Insert', 'source.insert')"
        :data-about="t('Puts the marked part in and moves everything after it along')"
        data-id="insert"
        @click="edit('insert')"
      >
        <Icon name="insert" :sdk="sdk" /><span class="label">{{ t('Insert') }}</span>
      </button>
      <button
        type="button"
        class="button regular"
        :title="tip('Overwrite', 'source.overwrite')"
        :data-about="t('Puts the marked part over what is there. Nothing else moves')"
        data-id="overwrite"
        @click="edit('overwrite')"
      >
        <Icon name="overwrite" :sdk="sdk" /><span class="label">{{ t('Overwrite') }}</span>
      </button></template
    >
  </footer>
</template>
