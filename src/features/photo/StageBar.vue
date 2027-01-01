<script setup lang="ts">
/** Under the picture: how large it shows, what is drawn over it, and its size. */
import { computed, watchEffect } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import Zoom from '../../editor/components/Zoom.vue';
import type { Mixframe } from '../../editor/sdk';
import SimpleBar from './SimpleBar.vue';
import { basePicture } from '../../scene/still/commands';
import OverlayMenu from '../viewer/OverlayMenu.vue';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, ui } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const size = computed(() => {
  sdk.watchDocument();
  const page = engine.scene.getCurrentPage();
  return page === null
    ? ''
    : `${Math.round(engine.block.getWidth(page))} × ${Math.round(engine.block.getHeight(page))}`;
});
/** Every image has its adjustments ready, so that they are sliders and not something to start first. */
watchEffect(() => {
  sdk.watchDocument();
  const { block } = engine;
  const [id, ...more] = block.findAllSelected();
  const fill = id !== undefined && !more.length && block.supportsFill(id) ? block.getFill(id) : null;
  if (
    fill !== null &&
    block.getType(fill).endsWith('fill/image') &&
    !block.getEffects(id!).some((e) => block.getType(e).endsWith('effect/color'))
  ) {
    sdk.edits.color(id!);
  }
});
/** The panel with settings goes when there is nothing left to set. */
watchEffect(() => {
  sdk.watchDocument();
  if (!engine.block.findAllSelected().length || ui.level !== 1) {
    ui.closePanel('image.panel.edit');
  }
});
/** The cards in the library show this picture. */
watchEffect(() => {
  sdk.watchDocument();
  const page = engine.scene.getCurrentPage();
  const base = page === null ? null : basePicture({ engine }, page);
  const uri =
    base === null ? '' : engine.block.getString(engine.block.getFill(base)!, 'fill/image/imageFileURI');
  const editor = sdk.root;
  editor?.toggleAttribute('data-picture', !!uri);
  if (uri) {
    editor?.style.setProperty('--picture', `url("${engine.editor.getAbsoluteURI(uri)}")`);
  }
});
const view = computed(() => {
  sdk.watchDocument();
  return { level: engine.scene.getZoomLevel(), fitted: engine.scene.isFitted };
});
const run = (id: string, value?: number): void => {
  sdk.actions.run(id, value).catch((e: unknown) => report(sdk, e));
};
</script>

<template>
  <SimpleBar v-if="ui.level === 0 || (ui.level === 1 && ui.model.phone)" :sdk />
  <footer class="stage-bar">
    <span class="spacer" />
    <button
      type="button"
      class="button plain bare"
      :title="t('Zoom out')"
      :aria-label="t('Zoom out')"
      @click="run('zoom.out')"
    >
      <Icon name="zoomOut" :sdk="sdk" />
    </button>
    <Zoom
      :sdk
      :level="view.level"
      :fitted="view.fitted"
      @set="(z) => (z ? run('zoom.toLevel', z) : run('zoom.toFit'))"
    />
    <button
      type="button"
      class="button plain bare"
      :title="t('Zoom in')"
      :aria-label="t('Zoom in')"
      @click="run('zoom.in')"
    >
      <Icon name="zoomIn" :sdk="sdk" />
    </button>
    <OverlayMenu v-if="ui.hasFeature('overlays') && !ui.model.phone" :sdk viewer="record" />
    <span class="spacer" />
    <button
      v-if="size"
      type="button"
      class="button plain picture-size"
      :title="t('Image size')"
      :disabled="!ui.hasFeature('frameSize')"
      data-id="picture-size"
      @click="run('project.settings')"
    >
      {{ size }}
    </button>
  </footer>
</template>
