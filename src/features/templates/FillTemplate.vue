<script setup lang="ts">
/** What a template leaves open, as a form. The same one for whoever fills it in and for its maker trying it out. */
import { computed, ref } from 'vue';
import type { TemplateField } from '../../scene/templates/templates';
import type { Color, Typeface } from '../../scene/document/types';
import { cssColor, Icon, report } from '../../editor/components/builder';
import { FONTS } from '../../editor/inspector/property-control';
import { upload } from '../library/uploads';
import type { Mixframe } from '../../editor/sdk';
const { sdk, within } = defineProps<{
  sdk: Mixframe;
  /** Only what is inside this clip. */
  within?: number;
}>();
const T = sdk.edits.templates;
const B = sdk.engine.block;
const V = sdk.engine.variable;
const t = (s: string): string => sdk.i18n.translate(s);
const busy = ref<string | null>(null);
const inside = (id: number): boolean => {
  for (let at: number | null = id; at !== null; at = B.getParent(at)) {
    if (at === within) {
      return true;
    }
  }
  return false;
};
const fields = computed(() => {
  sdk.watchDocument();
  const all = T.fields();
  if (within === undefined || !B.isValid(within)) {
    return all;
  }
  return all.filter((f) =>
    f.clip !== undefined
      ? inside(f.clip)
      : V.findAllUses({ key: f.variable! }).some((u) => inside(sdk.edits.owner(u.block))),
  );
});
const maker = computed(() => {
  sdk.watchDocument();
  return sdk.engine.editor.getRole() === 'Creator';
});
const trying = computed(() => {
  sdk.watchDocument();
  return sdk.ui.getGlobalStateValue('nle.trying', false);
});
const step = (): void => sdk.engine.editor.addUndoStep();
let dirty = false;
const settle = (): void => {
  if (dirty) {
    dirty = false;
    step();
  }
};
/** Straight to the document while typing, one undo step at the end. */
function set(f: TemplateField, v: unknown): void {
  dirty = true;
  try {
    if (f.variable) {
      V.setAny(f.variable, v);
    } else if (sdk.edits.captions.is(f.clip!)) {
      sdk.edits.captions.text(f.clip!, String(v));
    } else {
      B.replaceText(f.clip!, String(v));
    }
  } catch (e) {
    report(sdk, e);
  }
}
async function pick(f: TemplateField): Promise<void> {
  const files = await sdk.utils
    .pickFiles((f.accepts ?? ['image']).map((k) => `${k}/*`).join(','), false)
    .catch(() => []);
  if (files[0]) {
    await take(f, files[0]);
  }
}
async function take(f: TemplateField, file: File): Promise<void> {
  const kind = file.type.split('/')[0]!;
  if (!(f.accepts as string[] | undefined)?.includes(kind)) {
    sdk.ui.showNotification({
      type: 'warning',
      message: `This spot takes ${(f.accepts ?? []).join(' or ')}`,
    });
    return;
  }
  busy.value = f.name;
  try {
    const a = await upload(sdk, `ly.img.${kind}.upload`, file);
    await T.fill({ [f.name]: { uri: a.meta!.uri, kind } });
    step();
  } catch (e) {
    report(sdk, e);
  } finally {
    busy.value = null;
  }
}
function show(f: TemplateField): void {
  const id = f.clip ?? V.findAllUses({ key: f.variable! }).map((u) => sdk.edits.owner(u.block))[0];
  const p = sdk.edits.page();
  if (id === undefined || p === null || !B.isValid(id)) {
    return;
  }
  sdk.engine.store.select([id]);
  const ev = sdk.engine.runtime.evaluator;
  const now = sdk.edits.now();
  if (!B.isPlaying(p) && !ev.isActive(id, now)) {
    B.setPlaybackTime(p, ev.start(id) + Math.min(1, ev.duration(id) / 2));
  }
}
const hex = (c: Color): string =>
  `#${[c.r, c.g, c.b]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const faces = computed(() => [
  ...new Set([
    ...FONTS.map((f) => f.name),
    ...sdk.ui.getGlobalStateValue<Typeface[]>('typefaces', []).map((f) => f.name),
    ...fields.value.filter((f) => f.kind === 'font').map((f) => (f.value as Typeface).name),
  ]),
]);
const video = (f: TemplateField): boolean =>
  f.clip !== undefined
    ? !!B.getFill(f.clip) && B.getType(B.getFill(f.clip)!).endsWith('video')
    : f.accepts?.[0] === 'video';
const say = (n: string): string => n.split(',')[0]!.replace(/"/g, '').replace('ui-monospace', 'Monospace');
const attempt = (on: boolean): void => {
  sdk.engine.store.select([]);
  sdk.ui.setGlobalStateValue('nle.trying', on);
  sdk.engine.editor.setRole(on ? 'Adopter' : 'Creator');
  if (!on) {
    sdk.ui.openPanel('nle.panel.template', { position: 'left', payload: { title: 'Template' } });
  }
};
</script>
<template>
  <div class="fill-form" @focusout="settle">
    <p v-if="!fields.length" class="note">
      {{
        t(
          maker
            ? 'Nothing is open yet. Select a clip and turn on “Others can change this” in its settings, or add a variable.'
            : 'There is nothing to fill in here.',
        )
      }}
    </p>
    <div v-for="f in fields" :key="f.name" class="fill-field" :data-field="f.name">
      <label :for="`fill-${f.name}`">{{ t(f.label) }}</label>
      <textarea
        v-if="f.kind === 'text'"
        :id="`fill-${f.name}`"
        rows="1"
        :value="String(f.value)"
        @focus="show(f)"
        @input="set(f, ($event.target as HTMLTextAreaElement).value)"
        @keydown.stop
      />
      <input
        v-else-if="f.kind === 'number'"
        :id="`fill-${f.name}`"
        type="number"
        step="any"
        :value="f.value"
        @focus="show(f)"
        @change="
          set(f, ($event.target as HTMLInputElement).value);
          settle();
        "
        @keydown.stop
      />
      <select
        v-else-if="f.kind === 'font'"
        :id="`fill-${f.name}`"
        :value="(f.value as Typeface).name"
        @change="
          set(
            f,
            [...FONTS, ...sdk.ui.getGlobalStateValue<Typeface[]>('typefaces', [])].find(
              (x) => x.name === ($event.target as HTMLSelectElement).value,
            ) ?? f.value,
          );
          settle();
        "
        @keydown.stop
      >
        <option v-for="n in faces" :key="n" :value="n">{{ say(n) }}</option>
      </select>
      <span
        v-else-if="f.kind === 'color'"
        class="fill-color"
        :style="{ background: cssColor(f.value as Color) }"
        ><input
          :id="`fill-${f.name}`"
          type="color"
          :value="hex(f.value as Color)"
          @input="set(f, ($event.target as HTMLInputElement).value)"
          @change="settle"
      /></span>
      <button
        v-else
        :id="`fill-${f.name}`"
        type="button"
        class="fill-media"
        :class="{ busy: busy === f.name }"
        @click="pick(f)"
        @focus="show(f)"
        @dragover.prevent
        @drop.prevent.stop="$event.dataTransfer?.files[0] && take(f, $event.dataTransfer.files[0])"
      >
        <Icon v-if="f.accepts?.[0] === 'audio'" name="audio" :sdk="sdk" /><video
          v-else-if="f.value && video(f)"
          :src="`${sdk.engine.editor.getAbsoluteURI(String(f.value))}#t=0.5`"
          muted
          preload="metadata"
          playsinline
        /><img v-else-if="f.value" :src="sdk.engine.editor.getAbsoluteURI(String(f.value))" alt="" />
        <span
          ><Icon name="replace" :sdk="sdk" />{{
            t(busy === f.name ? 'Adding…' : f.value ? 'Replace' : 'Choose a file')
          }}</span
        >
      </button>
    </div>
    <button
      v-if="within === undefined && maker && fields.length"
      type="button"
      class="button regular"
      data-id="try"
      @click="attempt(true)"
    >
      {{ t('See it as someone filling it in') }}
    </button>
    <button
      v-if="within === undefined && maker && fields.length"
      type="button"
      class="button regular"
      data-id="batch"
      @click="sdk.ui.openPanel('nle.panel.batch', { position: 'left', payload: { title: 'Make many' } })"
    >
      {{ t('Make many from a table…') }}
    </button>
    <button
      v-if="within === undefined && trying"
      type="button"
      class="button accent"
      data-id="untry"
      @click="attempt(false)"
    >
      {{ t('Back to editing') }}
    </button>
  </div>
</template>
