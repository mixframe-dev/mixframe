<script setup lang="ts">
/** The captions of a sequence, above its picture. They follow the sound, so there is nothing to drag: only words to correct. */
import { computed, nextTick, ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk, scale, left, width, head } = defineProps<{
  sdk: Mixframe;
  scale: number;
  left: number;
  width: number;
  head: number;
}>();
const { engine, edits: E, ui, listening: L } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
const S = E.spoken;
const t = (s: string): string => sdk.i18n.translate(s);
const x = (time: number): number => time * scale;
const track = computed(() => {
  sdk.watchDocument();
  return S.track();
});
const on = computed(() => {
  sdk.watchDocument();
  return S.shown();
});
const can = computed(() => {
  sdk.watchDocument();
  return L.models.length > 0;
});
const all = computed(() => {
  sdk.watchDocument();
  return track.value === null || !on.value
    ? []
    : B.getChildren(track.value).map((id) => ({
        id,
        start: ev.start(id),
        duration: ev.duration(id),
        text: B.getString(id, 'text/text'),
        selected: B.isSelected(id),
      }));
});
/** Only those in view: a film has thousands. */
const seen = computed(() => {
  const a = (left - 200) / scale;
  const z = (left + width + 200) / scale;
  return all.value.filter((c) => c.start < z && c.start + c.duration > a);
});
/** Clips whose words aren't known yet. */
const deaf = computed(() => {
  sdk.watchDocument();
  if (!on.value) {
    return [];
  }
  const files = L.state.files;
  const root = E.root();
  return root === null
    ? []
    : S.unheard(root).map((c) => ({ ...c, ...(files[c.uri] ?? {}), now: L.state.now === c.uri }));
});
const step = (): void => engine.editor.addUndoStep();
async function toggle(): Promise<void> {
  try {
    if (on.value) {
      S.show(false);
      step();
      return;
    }
    S.show(true);
    step();
    if (L.missing().length && can.value) {
      await L.hear();
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      report(sdk, e);
    }
  }
}
const editing = ref<number | null>(null);
const draft = ref('');
const field = ref<HTMLTextAreaElement[]>();
function pick(id: number, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): void {
  const now = B.findAllSelected();
  engine.store.select(
    e.shiftKey || e.metaKey || e.ctrlKey
      ? now.includes(id)
        ? now.filter((v) => v !== id)
        : [...now, id]
      : [id],
  );
}
function edit(id: number): void {
  if (!B.isAllowedByScope(id, 'text/edit')) {
    return;
  }
  editing.value = id;
  draft.value = B.getString(id, 'text/text');
  void nextTick(() => {
    field.value?.[0]?.focus();
    field.value?.[0]?.select();
  });
}
function done(keep: boolean): void {
  const id = editing.value;
  if (id === null) {
    return;
  }
  editing.value = null;
  if (!keep || !B.isValid(id) || !draft.value.trim() || draft.value === B.getString(id, 'text/text')) {
    return;
  }
  try {
    E.captions.text(id, draft.value.trim());
    step();
  } catch (e) {
    report(sdk, e);
  }
}
function menu(e: MouseEvent, id: number | null): void {
  if (!ui.hasFeature('contextMenu')) {
    return;
  }
  if (id !== null && !B.isSelected(id)) {
    engine.store.select([id]);
  }
  if (id === null) {
    engine.store.select([]);
  }
  const box = ((e.currentTarget as HTMLElement).closest('.editor') as HTMLElement).getBoundingClientRect();
  ui.setGlobalStateValue('nle.menu', {
    x: e.clientX - box.left,
    y: e.clientY - box.top,
    clip: id,
    captions: true,
  });
}
const styles = (): void =>
  ui.openPanel('nle.panel.captions', { position: 'left', payload: { title: 'Captions' } });
function seek(e: PointerEvent): void {
  const p = E.page();
  if (e.button !== 0 || p === null) {
    return;
  }
  engine.store.select([]);
  B.setPlaybackTime(
    p,
    Math.max(0, (e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left) / scale),
  );
}
</script>
<template>
  <div v-if="track !== null || can" class="row captions" :class="{ off: !on }" data-row="captions">
    <div class="head" :style="{ width: `${head}px` }">
      <span class="tag">CC</span><span class="name">{{ t('Captions') }}</span>
      <button
        v-if="on"
        type="button"
        data-id="caption-styles"
        :aria-label="t('Caption styles')"
        :title="t('Caption styles')"
        @click="styles"
      >
        <Icon name="captions" :sdk="sdk" />
      </button>
      <button
        type="button"
        class="eye"
        :class="{ on: !on }"
        data-id="caption-show"
        :aria-pressed="on"
        :aria-label="t(on ? 'Hide captions' : 'Show captions')"
        :title="t(on ? 'Hide captions' : 'Show captions')"
        @click="toggle"
      >
        <Icon :name="on ? 'eye' : 'eyeOff'" :sdk="sdk" />
      </button>
    </div>
    <div class="lane" @pointerdown.self="seek" @contextmenu.prevent.stop="menu($event, null)">
      <template v-if="on">
        <div
          v-for="d in deaf"
          :key="`d${d.clip}`"
          class="deaf"
          :class="{ now: d.now }"
          :style="{ left: `${x(d.start)}px`, width: `${Math.max(2, x(d.end - d.start))}px` }"
          :title="d.error"
        >
          <i v-if="d.now && d.progress" :style="{ width: `${d.progress * 100}%` }" /><span>{{
            d.error
              ? t(d.error)
              : d.now
                ? `${t(d.message ?? 'Listening')}${d.progress ? ` ${Math.round(d.progress * 100)}%` : ''}`
                : can
                  ? t('Waiting to be heard')
                  : t('No model is connected that can write down speech')
          }}</span>
        </div>
        <div
          v-for="c in seen"
          :key="c.id"
          class="clip text said"
          :class="{ selected: c.selected }"
          :data-clip="c.id"
          role="button"
          tabindex="-1"
          :aria-label="c.text"
          :aria-pressed="c.selected"
          :title="c.text"
          :style="{ left: `${x(c.start)}px`, width: `${Math.max(3, x(c.duration) - 1.5)}px` }"
          @pointerdown.stop="editing !== c.id && $event.button === 0 && pick(c.id, $event)"
          @dblclick.stop="edit(c.id)"
          @contextmenu.prevent.stop="menu($event, c.id)"
        >
          <textarea
            v-if="editing === c.id"
            ref="field"
            v-model="draft"
            :style="{ width: `${Math.max(180, x(c.duration))}px` }"
            :aria-label="t('Correct the words')"
            spellcheck="true"
            @keydown.stop="
              $event.key === 'Enter' && !$event.shiftKey
                ? ($event.preventDefault(), done(true))
                : $event.key === 'Escape' && done(false)
            "
            @blur="done(true)"
            @pointerdown.stop
          />
          <span v-else class="title">{{ c.text }}</span>
        </div>
      </template>
    </div>
  </div>
</template>
