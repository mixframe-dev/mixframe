<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Area, report } from '../../editor/components/builder';
import { paletteItems } from './palette-items';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const query = ref('');
const at = ref(0);
const field = ref<HTMLInputElement>();
const list = ref<HTMLElement>();
const all = paletteItems(sdk).sort((a, b) => Number(b.enabled) - Number(a.enabled));
const found = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  return all
    .filter((c) => {
      const s = `${t(c.title)} ${c.id} ${c.hint}`.toLowerCase();
      return words.every((w) => s.includes(w));
    })
    .slice(0, 60);
});
watch(query, () => {
  at.value = 0;
});
watch(at, () => list.value?.children[at.value]?.scrollIntoView({ block: 'nearest' }), { flush: 'post' });
onMounted(() => field.value?.focus());
const close = (): void => {
  sdk.ui.setGlobalStateValue('nle.palette', false);
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus();
};
async function go(i: number): Promise<void> {
  const c = found.value[i];
  if (!c?.enabled) {
    return;
  }
  close();
  try {
    await c.run();
    sdk.engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape' || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    close();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = found.value.length;
    if (n) {
      at.value = (at.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    }
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    void go(at.value);
  }
}
</script>
<template>
  <Area :sdk name="command-palette" single>
    <div class="backdrop palette" @pointerdown.self="close">
      <div role="dialog" :aria-label="t('Commands')" @keydown="key">
        <input
          ref="field"
          v-model="query"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          :aria-activedescendant="found.length ? `palette-${at}` : undefined"
          :placeholder="t('Find a command')"
          :aria-label="t('Find a command')"
        />
        <div id="palette-list" ref="list" role="listbox">
          <button
            v-for="(c, i) in found"
            :id="`palette-${i}`"
            :key="c.id"
            type="button"
            role="option"
            tabindex="-1"
            :aria-selected="i === at"
            :aria-disabled="!c.enabled"
            :title="c.reason"
            @pointermove="at = i"
            @click="go(i)"
          >
            <span>{{ t(c.title) }}</span><small>{{ c.enabled ? '' : c.reason }}</small
            ><kbd v-if="c.shortcut">{{ c.shortcut }}</kbd>
          </button>
          <p v-if="!found.length" class="note">{{ t('No command matches') }}</p>
        </div>
      </div>
    </div>
  </Area>
</template>
