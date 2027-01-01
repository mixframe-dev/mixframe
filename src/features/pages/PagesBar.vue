<script setup lang="ts">
/** The pages below the picture. */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import { sortable } from '../../editor/components/reorder';
import type { Mixframe } from '../../editor/sdk';
import { zip } from '../../core/files/zip';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, ui } = sdk;
const { block: B, scene } = engine;
const t = (s: string): string => sdk.i18n.translate(s);
const pages = computed(() => {
  sdk.watchDocument();
  const open = scene.getCurrentPage();
  return scene.getPages().map((id, i) => ({
    id,
    index: i,
    name: B.getName(id) || `${t('Page')} ${i + 1}`,
    ratio: B.getWidth(id) / B.getHeight(id),
    open: id === open,
  }));
});
const run = (command: string, params: Record<string, unknown> = {}): void => {
  sdk.commands.run(command, params).catch((e: unknown) => report(sdk, e));
};

// --- small pictures of them, made once the hands are still ---
const seen = ref<Record<number, string>>({});
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
async function draw(): Promise<void> {
  if (busy || pages.value.length < 2) {
    return;
  }
  busy = true;
  try {
    for (const p of pages.value) {
      if (p.open || !seen.value[p.id]) {
        const file = await B.export(p.id, {
          mimeType: 'image/png',
          targetWidth: Math.round(96 * Math.min(1, p.ratio)),
        });
        URL.revokeObjectURL(seen.value[p.id] ?? '');
        seen.value = { ...seen.value, [p.id]: URL.createObjectURL(file) };
      }
    }
  } catch {
    /* Drawn next time. */
  } finally {
    busy = false;
    // The picture may have changed its size in the meantime.
    engine.runtime.showPage(scene.getCurrentPage());
  }
}
const stop = watch(
  () => {
    sdk.watchDocument();
    return engine.store.version;
  },
  () => {
    clearTimeout(timer);
    timer = setTimeout(() => void draw(), 700);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  stop();
  clearTimeout(timer);
  Object.values(seen.value).forEach((u) => URL.revokeObjectURL(u));
});

const saving = ref(false);
/** Every page as a picture of its own, in one file. */
async function save(): Promise<void> {
  saving.value = true;
  try {
    const files: { name: string; data: Blob }[] = [];
    for (const p of pages.value) {
      const file = await B.export(p.id, { mimeType: 'image/png' });
      files.push({
        name: `${String(p.index + 1).padStart(2, '0')} ${p.name.replace(/[^\p{L}\p{N} _.-]/gu, '')}.png`,
        data: file,
      });
    }
    await sdk.utils.downloadFile(await zip(files), 'application/zip', 'pages.zip');
  } catch (e) {
    report(sdk, e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="pages-bar" role="toolbar" :aria-label="t('Pages')">
    <div v-if="pages.length > 1" class="page-list">
      <div
        v-for="p in pages"
        :key="p.id"
        v-bind="
          sortable({
            list: 'pages',
            index: p.index,
            across: true,
            move: (from, position) => run('page.move', { page: pages[from]!.id, position }),
          })
        "
        class="page-item"
      >
        <button
          type="button"
          :aria-current="p.open"
          :title="p.name"
          :style="{ aspectRatio: p.ratio }"
          :data-page="p.index"
          @click="run('page.open', { page: p.id })"
        >
          <img v-if="seen[p.id]" :src="seen[p.id]" alt="" draggable="false" /><i>{{ p.index + 1 }}</i>
        </button>
      </div>
    </div>
    <template v-if="ui.hasFeature('pages')">
      <button type="button" class="button plain" data-id="page-add" @click="run('page.add')">
        <Icon name="plus" :sdk /><span class="label">{{ t('Page') }}</span>
      </button>
      <button
        type="button"
        class="button plain bare"
        :title="t('Duplicate this page')"
        :aria-label="t('Duplicate this page')"
        data-id="page-duplicate"
        @click="run('page.duplicate')"
      >
        <Icon name="copy" :sdk />
      </button>
      <button
        type="button"
        class="button plain"
        data-id="page-sizes"
        @click="ui.setGlobalStateValue('pages.sizes', true)"
      >
        <Icon name="fit" :sdk /><span class="label">{{ t('All sizes') }}</span>
      </button>
    </template>
    <template v-if="pages.length > 1">
      <button
        type="button"
        class="button plain bare"
        :title="t('Delete this page')"
        :aria-label="t('Delete this page')"
        data-id="page-remove"
        @click="run('page.remove')"
      >
        <Icon name="trash" :sdk />
      </button>
      <button type="button" class="button plain" :disabled="saving" data-id="page-save" @click="save">
        <Icon name="export" :sdk /><span class="label">{{ t(saving ? 'Saving' : 'Save all') }}</span>
      </button>
    </template>
  </div>
</template>
