<script setup lang="ts">
/** The Paste Attributes window: tick what to take from the copied clip. */
import { computed, onMounted, ref } from 'vue';
import { ATTRIBUTE_NAMES, ATTRIBUTES, type Attribute } from '../../scene/timeline/attributes';
import type { Mixframe } from '../../editor/sdk';
import { report } from '../../editor/components/builder';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui, engine } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const KEY = 'nle.attributes';
const fits = computed<Attribute[]>(() => {
  sdk.watchDocument();
  return engine.edits.attributesFor(engine.block.findAllSelected());
});
const on = ref<Record<Attribute, boolean>>({
  ...(Object.fromEntries(ATTRIBUTES.map((a) => [a, a !== 'speed'])) as Record<Attribute, boolean>),
  ...ui.getGlobalStateValue<Partial<Record<Attribute, boolean>>>(`${KEY}.last`, {}),
});
const chosen = computed(() => fits.value.filter((a) => on.value[a]));
const close = (): void => ui.setGlobalStateValue(KEY, false);
async function apply(): Promise<void> {
  ui.setGlobalStateValue(`${KEY}.last`, { ...on.value });
  close();
  try {
    await sdk.commands.run('clip.paste-attributes', { attributes: chosen.value });
  } catch (e) {
    report(sdk, e);
  }
}
onMounted(() => root.value?.focus());
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  }
  if (e.key === 'Enter' && chosen.value.length && (e.target as HTMLElement).tagName !== 'BUTTON') {
    e.preventDefault();
    void apply();
  }
}
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <form
      ref="root"
      class="dialog attributes"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-label="t('Paste attributes')"
      @keydown="key"
      @submit.prevent="apply"
    >
      <h2>{{ t('Paste attributes') }}</h2>
      <p>{{ t('Takes these from the copied clip and replaces them on what is selected.') }}</p>
      <label v-for="a in ATTRIBUTES" :key="a" :class="{ off: !fits.includes(a) }"
        ><input v-model="on[a]" type="checkbox" :data-attribute="a" :disabled="!fits.includes(a)" />{{
          t(ATTRIBUTE_NAMES[a])
        }}</label
      >
      <footer>
        <button type="button" class="button regular" @click="close">{{ t('Cancel') }}</button><button
          type="submit"
          class="button regular accent"
          :disabled="!chosen.length"
        >
          {{ t('Paste') }}
        </button>
      </footer>
    </form>
  </div>
</template>
