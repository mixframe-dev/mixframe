<script setup lang="ts">
/** Under the record picture: scrub, mark, step and take out, as under the source. */
import { computed, ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import Deck from './Deck.vue';
import OverlayMenu from '../viewer/OverlayMenu.vue';
import Zoom from '../../editor/components/Zoom.vue';
import type { KeyId } from '../../editor/state/keymap';
import { fpsOf, markAt } from '../timeline/marks';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, edits: E, ui } = sdk;
const B = engine.block;
const t = (s: string): string => sdk.i18n.translate(s);
const tip = (label: string, id?: KeyId): string =>
  [t(label), id && (sdk.tick.value, sdk.shortcuts.label(id))].filter(Boolean).join('  ');
const page = computed(() => {
  sdk.watchDocument();
  return engine.scene.getCurrentPage();
});
const length = computed(() => {
  sdk.watchDocument();
  return page.value === null ? 0 : B.getDuration(page.value);
});
const playing = computed(() => {
  sdk.watchDocument();
  return page.value !== null && engine.runtime.isPlaying(page.value);
});
const range = computed(() => {
  sdk.watchDocument();
  return page.value === null ? null : E.cuts.range;
});
const from = computed(() => (range.value && range.value.open !== 'start' ? range.value.start : null));
const to = computed(() => (range.value && range.value.open !== 'end' ? range.value.end : null));
const fps = computed(() => {
  sdk.watchDocument();
  return fpsOf(sdk);
});
const start = computed(() => {
  sdk.watchDocument();
  return page.value !== null && B.hasMetadata(page.value, 'nle/start')
    ? Number(B.getMetadata(page.value, 'nle/start'))
    : 0;
});
const view = ref({ from: 0, to: 1 });
const go = (s: number): void => {
  const p = page.value;
  if (p === null) {
    return;
  }
  if (B.isPlaying(p)) {
    B.setPlaying(p, false);
  }
  B.setPlaybackTime(p, Math.min(length.value, Math.max(0, Math.round(s * fps.value) / fps.value)));
};
const mark = (side: 'start' | 'end', s: number): void => {
  const r = range.value;
  const open = side === 'start' ? 'end' : 'start';
  const other = r && r.open !== open;
  E.cuts.range =
    side === 'start'
      ? { start: s, end: other ? r.end : length.value, ...(other ? {} : { open: 'end' as const }) }
      : { start: other ? r.start : 0, end: s, ...(other ? {} : { open: 'start' as const }) };
};
const run = async (id: string): Promise<void> => {
  const key = sdk.shortcuts.runs.get(id as KeyId);
  try {
    if (key) {
      await key.run();
    } else {
      await (sdk.commands.get(id) ? sdk.commands.run(id) : sdk.actions.run(id));
    }
  } catch (e) {
    report(sdk, e);
  }
};
async function frame(): Promise<void> {
  const p = page.value;
  if (p === null) {
    return;
  }
  try {
    const s = E.now();
    const f = await B.export(p, { mimeType: 'image/png' });
    await sdk.utils.downloadFile(
      f,
      'image/png',
      `${(E.sequences.name(p) || 'frame').replace(/[\\/:*?"<>|]/g, '_')} ${s.toFixed(2)}s.png`,
    );
  } catch (e) {
    report(sdk, e);
  }
}
const quality = computed({
  get: () => ui.getGlobalStateValue<number>('nle.quality', 1),
  set: (v) => ui.setGlobalStateValue('nle.quality', v),
});
const loop = computed(() => {
  sdk.watchDocument();
  return engine.runtime.looping;
});
</script>
<template>
  <section class="program" :aria-label="t('Record')">
    <Deck
      v-model:view="view"
      :sdk
      :length
      :now="sdk.clock.value"
      :from
      :to
      :playing
      :fps
      :start
      @go="go"
      @from="mark('start', $event)"
      @to="mark('end', $event)"
      @settled="engine.editor.addUndoStep()"
    />
    <footer class="editbar">
      <Zoom
        v-if="ui.hasFeature('zoom')"
        :sdk
        :level="(sdk.tick.value, engine.scene.getZoomLevel())"
        :fitted="(sdk.tick.value, engine.scene.isFitted)"
        @set="(z) => (z ? engine.scene.setZoomLevel(z) : run('zoom.toFit'))"
      />
      <select
        v-model="quality"
        class="extra"
        :aria-label="t('Playback resolution')"
        :title="t('Playback resolution')"
        :data-about="t('Lower plays smoother. Exports are always full')"
      >
        <option :value="1">{{ t('Full') }}</option>
        <option :value="0.5">1/2</option>
        <option :value="0.25">1/4</option>
      </select>
      <OverlayMenu v-if="ui.hasFeature('overlays')" :sdk viewer="record" />
      <button
        type="button"
        class="button plain bare extra"
        :class="{ active: loop }"
        :title="tip('Loop playback', 'play.loop')"
        :aria-label="t('Loop playback')"
        :aria-pressed="loop"
        data-id="loop"
        @click="run('play.loop')"
      >
        <Icon name="loop" :sdk="sdk" />
      </button>
      <span class="spacer" />
      <button
        v-if="ui.hasFeature('markers')"
        type="button"
        class="button plain bare"
        :title="tip('Add a marker', 'marker.add')"
        :aria-label="t('Add a marker')"
        data-id="marker"
        @click="markAt(sdk, E.now())"
      >
        <Icon name="flag" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :title="tip('Mark in', 'timeline.mark-in')"
        :data-about="t('Where new footage starts on the timeline')"
        :aria-label="t('Mark in')"
        data-id="in"
        @click="run('timeline.mark-in')"
      >
        <Icon name="markIn" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :title="tip('Mark out', 'timeline.mark-out')"
        :data-about="t('Where new footage ends on the timeline')"
        :aria-label="t('Mark out')"
        data-id="out"
        @click="run('timeline.mark-out')"
      >
        <Icon name="markOut" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare extra"
        :disabled="from === null"
        :title="tip('Go to in', 'go.in')"
        :aria-label="t('Go to in')"
        data-id="go-in"
        @click="run('go.in')"
      >
        <Icon name="goIn" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :title="tip('One frame back', 'step.back')"
        :aria-label="t('One frame back')"
        data-id="back"
        @click="run('step.back')"
      >
        <Icon name="stepBack" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare accent"
        :title="tip(playing ? 'Pause' : 'Play', 'video.playPause')"
        :aria-label="t(playing ? 'Pause' : 'Play')"
        data-id="play"
        @click="run('video.playPause')"
      >
        <Icon :name="playing ? 'pause' : 'play'" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :title="tip('One frame forward', 'step.forward')"
        :aria-label="t('One frame forward')"
        data-id="forward"
        @click="run('step.forward')"
      >
        <Icon name="stepForward" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare extra"
        :disabled="to === null"
        :title="tip('Go to out', 'go.out')"
        :aria-label="t('Go to out')"
        data-id="go-out"
        @click="run('go.out')"
      >
        <Icon name="goOut" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :disabled="!range"
        :title="tip('Clear in and out', 'timeline.clear-range')"
        :aria-label="t('Clear in and out')"
        data-id="clear"
        @click="run('timeline.clear-range')"
      >
        <Icon name="close" :sdk="sdk" />
      </button>
      <span class="spacer" />
      <button
        type="button"
        class="button plain bare"
        :disabled="!range"
        :title="tip('Lift', 'timeline.lift')"
        :data-about="t('Takes the marked part out and leaves a gap')"
        :aria-label="t('Lift')"
        data-id="lift"
        @click="run('timeline.lift')"
      >
        <Icon name="lift" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :disabled="!range"
        :title="tip('Extract', 'timeline.extract')"
        :data-about="t('Takes the marked part out and closes the gap')"
        :aria-label="t('Extract')"
        data-id="extract"
        @click="run('timeline.extract')"
      >
        <Icon name="extract" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="button plain bare"
        :title="t('Export this frame')"
        :data-about="t('Saves the picture as a PNG')"
        :aria-label="t('Export this frame')"
        data-id="frame"
        @click="frame"
      >
        <Icon name="camera" :sdk="sdk" />
      </button>
    </footer>
  </section>
</template>
