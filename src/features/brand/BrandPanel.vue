<script setup lang="ts">
/** The brand kit: set it up here, and use it from here. */
import { computed } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { brand, engine } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const kit = computed(() => brand.kit);
const faces = computed(() =>
  brand.faces().map((f) => ({ id: f.name, label: f.name.split(',')[0]!.replace(/"/g, '') })),
);
const act = async (run: () => unknown): Promise<void> => {
  try {
    await run();
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
};
const recolor = (i: number, color: string): void =>
  brand.set({ colors: kit.value.colors.map((c, k) => (k === i ? color : c)) });
async function pickLogo(): Promise<void> {
  const [file] = await sdk.utils.pickFiles('image/*', false);
  if (file) {
    const asset = await sdk.actions.run<{ meta?: { uri?: string } }>('uploadFile', file, () => {}, {});
    brand.set({ logo: engine.editor.getAbsoluteURI(asset.meta!.uri!) });
  }
}
async function addLogo(): Promise<void> {
  const page = engine.scene.getCurrentPage()!;
  const { block: B } = engine;
  const id = await B.addImage(kit.value.logo!, { size: B.getWidth(page) * 0.2, parent: page });
  B.setPosition(id, B.getWidth(page) * 0.06, B.getHeight(page) * 0.05);
  B.setName(id, 'Logo');
  engine.store.select([id]);
}
</script>

<template>
  <div class="brand-panel">
    <h3>{{ t('Colors') }}</h3>
    <p class="note">{{ t('Click one to color what is selected, or the page.') }}</p>
    <div class="brand-colors">
      <span v-for="(c, i) in kit.colors" :key="i" class="brand-color">
        <button
          type="button"
          :style="{ background: c }"
          :title="c"
          :aria-label="c"
          @click="act(() => brand.paint(c))"
        />
        <label :title="t('Change')"
          ><Icon name="pencil" :sdk /><input
            type="color"
            :value="c"
            @change="recolor(i, ($event.target as HTMLInputElement).value)"
        /></label>
        <button
          type="button"
          class="drop"
          :aria-label="t('Remove')"
          @click="brand.set({ colors: kit.colors.filter((_, k) => k !== i) })"
        >
          <Icon name="close" :sdk />
        </button>
      </span>
      <label class="brand-add" :title="t('Add a color')"
        ><Icon name="plus" :sdk /><input
          type="color"
          value="#1d38e8"
          data-id="brand-color"
          @change="brand.set({ colors: [...kit.colors, ($event.target as HTMLInputElement).value] })"
      /></label>
    </div>
    <h3>{{ t('Typefaces') }}</h3>
    <label v-for="part in ['heading', 'body'] as const" :key="part" class="brand-face"
      ><span>{{ t(part === 'heading' ? 'Headings' : 'Text') }}</span
      ><select
        :value="kit[part] ?? ''"
        :data-id="`brand-${part}`"
        @change="brand.set({ [part]: ($event.target as HTMLSelectElement).value || undefined })"
      >
        <option value="">{{ t('As it is') }}</option>
        <option v-for="f in faces" :key="f.id" :value="f.id">{{ f.label }}</option>
      </select></label
    >
    <h3>{{ t('Logo') }}</h3>
    <button
      v-if="kit.logo"
      type="button"
      class="brand-logo"
      :title="t('Add it to the page')"
      @click="act(addLogo)"
    >
      <img :src="kit.logo" alt="" />
    </button>
    <button type="button" class="button regular" data-id="brand-logo" @click="act(pickLogo)">
      {{ t(kit.logo ? 'Another logo' : 'Choose a logo') }}
    </button>
    <button
      type="button"
      class="button accent"
      data-id="brand-apply"
      :disabled="!kit.colors.length && !kit.heading && !kit.body"
      @click="act(() => sdk.commands.run('brand.apply'))"
    >
      {{ t('Use it on this page') }}
    </button>
  </div>
</template>
