<script setup lang="ts">
/** Everything about one marker. */
import { onMounted, ref } from 'vue';
import { MARKER_COLORS } from '../../scene/timeline/markers';
import { canDrop, fromTimecode, rateOf, toTimecode } from '../../scene/interchange/time';
import { Icon, report } from '../../editor/components/builder';
import { fpsOf } from './marks';
import type { Mixframe } from '../../editor/sdk';
const { sdk, index, uri } = defineProps<{ sdk: Mixframe; index: number; uri: string | null }>();
const M = sdk.edits.markers;
const m = M.list(uri)[index]!;
const t = (s: string): string => sdk.i18n.translate(s);
const rate = rateOf(fpsOf(sdk));
const code = (s: number): string => toTimecode(Math.round(s * rate.fps), rate);
const box = ref<HTMLElement>();
const name = ref(m.name);
const note = ref(m.note ?? '');
const color = ref(m.color ?? 'yellow');
const time = ref(code(m.time));
const length = ref(code(m.duration ?? 0));
/** Timecode, or plain seconds. */
const read = (s: string): number => {
  const v = s.trim();
  if (/^\d*([.,]\d+)?$/.test(v)) {
    return Number(v.replace(',', '.')) || 0;
  }
  const p = v.split(/[:;.]/).map(Number);
  while (p.length < 4) {
    p.unshift(0);
  }
  return p.length > 4 || p.some((x) => !Number.isFinite(x))
    ? NaN
    : fromTimecode(p.map((x) => String(x).padStart(2, '0')).join(':'), rate, canDrop(rate)) / rate.fps;
};
const close = (): void => {
  sdk.ui.setGlobalStateValue('nle.marker', null);
  sdk.root?.shadowRoot
    ?.querySelector<HTMLElement>(
      uri && sdk.ui.getGlobalStateValue<string>('nle.viewer', '') === 'source' ? '.source' : '.editor',
    )
    ?.focus({ preventScroll: true });
};
function save(): void {
  const at = read(time.value);
  const long = read(length.value);
  if (!Number.isFinite(at) || !Number.isFinite(long)) {
    sdk.ui.showNotification({ type: 'warning', message: 'Write times as 00:00:00:00 or in seconds' });
    return;
  }
  try {
    // What wasn't touched keeps its exact place, even between frames.
    M.update(
      index,
      {
        name: name.value.trim() || 'Marker',
        note: note.value,
        color: color.value,
        time: time.value === code(m.time) ? m.time : at,
        duration: length.value === code(m.duration ?? 0) ? (m.duration ?? 0) : long,
      },
      uri,
    );
    sdk.engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
  close();
}
const remove = (): void => {
  M.remove(index, uri);
  sdk.engine.editor.addUndoStep();
  close();
};
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || (e.target as HTMLElement).tagName === 'INPUT')) {
    e.preventDefault();
    save();
  }
}
onMounted(() => {
  const el = box.value!.querySelector<HTMLInputElement>('[data-id="name"]')!;
  el.focus();
  el.select();
});
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <form
      ref="box"
      class="dialog marker-editor"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Marker')"
      @submit.prevent="save"
      @keydown="key"
    >
      <header>
        <h2>{{ t(uri ? 'Clip marker' : 'Marker') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <label>{{ t('Name') }}<input v-model="name" data-id="name" type="text" /></label>
      <label>{{ t('Note') }}<textarea v-model="note" data-id="note" rows="3" /></label>
      <div class="pair">
        <label
          >{{ t('Time')
          }}<input v-model="time" data-id="time" type="text" inputmode="decimal" spellcheck="false" /></label
        ><label
          >{{ t('Length')
          }}<input v-model="length" data-id="length" type="text" inputmode="decimal" spellcheck="false"
        /></label>
      </div>
      <div class="swatches" role="radiogroup" :aria-label="t('Color')">
        <button
          v-for="(css, id) in MARKER_COLORS"
          :key="id"
          type="button"
          role="radio"
          :aria-checked="color === id"
          :aria-label="t(id)"
          :title="t(id.replace(/^./, (c) => c.toUpperCase()))"
          :data-color="id"
          :style="{ '--c': css }"
          @click="color = id"
        />
      </div>
      <footer>
        <button type="button" class="button regular danger" data-id="delete" @click="remove">
          {{ t('Delete') }}</button><span class="spacer" /><button
          type="button"
          class="button regular"
          @click="close"
        >
          {{ t('Cancel') }}</button
        ><button type="submit" class="button regular accent" data-id="save">{{ t('Save') }}</button>
      </footer>
    </form>
  </div>
</template>
