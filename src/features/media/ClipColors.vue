<script setup lang="ts">
/** The colors clips have on the timeline, by what they are. The theme brings its own; a project can have others. */
import { computed, onMounted, ref } from 'vue';
import { LABELS } from '../../scene/media/bins';
import { CLIP_KINDS, type ClipKind } from '../../scene/media/clip-colors';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui, edits: E } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const NAMES: Record<ClipKind, string> = {
  video: 'Video',
  image: 'Images',
  text: 'Text',
  shape: 'Shapes',
  audio: 'Audio',
  group: 'Nests and adjustment layers',
};
const own = computed(() => {
  sdk.watchDocument();
  return E.colors.get();
});
const open = ref<ClipKind | null>(null);
const paint = (k: ClipKind, c: string | null): void => {
  E.colors.set({ [k]: c });
};
const done = (): void => sdk.engine.editor.addUndoStep();
const close = (): void => {
  ui.setGlobalStateValue('nle.clip-colors', false);
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
};
/** What a color input can show: it only takes six digits. */
const hex = (k: ClipKind): string => {
  const s = own.value[k];
  if (s && /^#[0-9a-f]{6}$/i.test(s)) {
    return s;
  }
  const el = root.value;
  if (!el) {
    return '#888888';
  }
  const g = document.createElement('canvas').getContext('2d')!;
  g.fillStyle = getComputedStyle(el.querySelector(`[data-kind="${k}"] .sample`)!).backgroundColor;
  g.fillRect(0, 0, 1, 1);
  return `#${[...g.getImageData(0, 0, 1, 1).data]
    .slice(0, 3)
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
};
onMounted(() => root.value?.focus());
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  }
}
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <div
      ref="root"
      class="dialog clip-colors"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-label="t('Clip colors')"
      @keydown="key"
    >
      <header>
        <h2>{{ t('Clip colors') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <p>{{ t('For this project. Anything you don’t change follows the theme.') }}</p>
      <div class="kinds">
        <div v-for="k in CLIP_KINDS" :key="k" class="kind" :data-kind="k">
          <button
            type="button"
            class="pickkind"
            :aria-expanded="open === k"
            @click="open = open === k ? null : k"
          >
            <i class="sample" :style="{ background: `var(--clip-${k})` }" /><span>{{ t(NAMES[k]) }}</span
            ><small>{{ own[k] ? t('Changed') : t('Theme') }}</small>
          </button>
          <button
            v-if="own[k]"
            type="button"
            class="button plain bare"
            data-id="reset"
            :title="t('Back to the theme')"
            :aria-label="t('Back to the theme')"
            @click="
              paint(k, null);
              done();
            "
          >
            <Icon name="reset" :sdk="sdk" />
          </button>
          <div v-if="open === k" class="swatches" role="radiogroup" :aria-label="t('Color')">
            <button
              v-for="(css, id) in LABELS"
              :key="id"
              type="button"
              role="radio"
              :aria-checked="own[k] === css"
              :aria-label="t(id)"
              :title="t(id.replace(/^./, (c) => c.toUpperCase()))"
              :data-color="id"
              :style="{ '--c': css }"
              @click="
                paint(k, css);
                done();
              "
            /><label class="any" :title="t('Any color')"
              ><Icon name="pipette" :sdk="sdk" /><input
                type="color"
                :value="hex(k)"
                :aria-label="t('Any color')"
                @input="paint(k, ($event.target as HTMLInputElement).value)"
                @change="done"
            /></label>
          </div>
        </div>
      </div>
      <footer>
        <button
          type="button"
          class="button regular"
          :disabled="!Object.keys(own).length"
          data-id="reset-all"
          @click="
            E.colors.reset();
            done();
          "
        >
          {{ t('Use the theme’s colors') }}</button><button
          type="button"
          class="button regular accent"
          @click="close"
        >
          {{ t('Done') }}
        </button>
      </footer>
    </div>
  </div>
</template>
