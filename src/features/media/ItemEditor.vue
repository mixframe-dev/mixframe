<script setup lang="ts">
/** Everything a project knows about an item, and what people write down about it. Several at once share what is changed. */
import { computed, onMounted, ref } from 'vue';
import { colorOfLabel, LABELS } from '../../scene/media/bins';
import { Icon, report } from '../../editor/components/builder';
import { type Field, fieldsOf, labelOfItem, type ProjectItem, writeField } from './project-items';
import type { Mixframe } from '../../editor/sdk';
const { sdk, items } = defineProps<{ sdk: Mixframe; items: ProjectItem[] }>();
const emit = defineEmits<{ close: [] }>();
const X = sdk.edits.bins;
const t = (s: string): string => sdk.i18n.translate(s);
const one = items.length === 1 ? items[0]! : null;
const box = ref<HTMLElement>();
const all = fieldsOf(sdk);
const same = (f: (i: ProjectItem) => string): string =>
  items.every((i) => f(i) === f(items[0]!)) ? f(items[0]!) : '';
const typed = all.filter((f) => f.edit === 'text' || f.edit === 'tags');
const facts = computed(() => (one ? all.filter((f) => !f.edit && f.text(one)) : []));
const name = ref(one?.name ?? '');
const label = ref(same(labelOfItem));
const was = label.value;
const good = ref(
  items.every((i) => i.notes.good === items[0]!.notes.good) ? items[0]!.notes.good : undefined,
);
const first = good.value;
const words = ref<Record<string, string>>(Object.fromEntries(typed.map((f) => [f.id, same(f.text)])));
const start = { ...words.value };
const long = (f: Field): boolean => f.id === 'comment' || f.id === 'description';
function save(): void {
  try {
    const keys = items.map((i) => i.key);
    if (one && name.value.trim() && name.value.trim() !== one.name) {
      X.label(one.key, name.value);
    }
    if (label.value !== was) {
      X.note(keys, { label: label.value });
    }
    if (good.value !== first) {
      X.note(keys, { good: good.value ?? null });
    }
    for (const f of typed) {
      if (words.value[f.id] !== start[f.id]) {
        writeField(sdk, keys, f, words.value[f.id]!);
      }
    }
    sdk.engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
  emit('close');
}
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    emit('close');
  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || (e.target as HTMLElement).tagName === 'INPUT')) {
    e.preventDefault();
    save();
  }
}
onMounted(() => box.value!.querySelector<HTMLElement>('input, textarea')?.focus());
</script>
<template>
  <div class="backdrop" @pointerdown.self="emit('close')">
    <form
      ref="box"
      class="dialog marker-editor item-editor"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Details')"
      @submit.prevent="save"
      @keydown="key"
    >
      <header>
        <h2>{{ one ? t('Details') : `${items.length} ${t('items')}` }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="emit('close')">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <div class="scroll">
        <label v-if="one">{{ t('Name') }}<input v-model="name" data-id="name" type="text" /></label>
        <div class="swatches" role="radiogroup" :aria-label="t('Label')">
          <button
            v-for="(_, id) in LABELS"
            :key="id"
            type="button"
            role="radio"
            :aria-checked="label === id"
            :aria-label="t(id)"
            :title="t(id.replace(/^./, (c) => c.toUpperCase()))"
            :data-color="id"
            :style="{ '--c': colorOfLabel(id) }"
            @click="label = id"
          />
        </div>
        <div class="takes verdict" role="radiogroup" :aria-label="t('Good')">
          <button
            v-for="[v, text] in [
              [true, 'Good'],
              [false, 'No good'],
              [undefined, 'Not marked'],
            ] as const"
            :key="text"
            type="button"
            role="radio"
            :aria-checked="good === v"
            :data-good="String(v)"
            @click="good = v"
          >
            {{ t(text) }}
          </button>
        </div>
        <label v-for="f in typed" :key="f.id"
          >{{ t(f.label) }}<textarea v-if="long(f)" v-model="words[f.id]" :data-id="f.id" rows="2" /><input
            v-else
            v-model="words[f.id]"
            :data-id="f.id"
            type="text"
            :placeholder="f.edit === 'tags' ? t('Separate with commas') : undefined"
        /></label>
        <dl v-if="facts.length">
          <template v-for="f in facts" :key="f.id"
            ><dt>{{ t(f.label) }}</dt>
            <dd>{{ f.text(one!) }}</dd></template
          >
        </dl>
      </div>
      <footer>
        <span class="spacer" /><button type="button" class="button regular" @click="emit('close')">
          {{ t('Cancel') }}</button
        ><button type="submit" class="button regular accent" data-id="save">{{ t('Save') }}</button>
      </footer>
    </form>
  </div>
</template>
