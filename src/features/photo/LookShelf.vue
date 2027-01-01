<script setup lang="ts">
/** Filters or effects, shown on the picture itself. */
import { computed, ref, shallowRef } from 'vue';
import { Built, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import type { AssetResult } from '../../scene/api/asset';
import { effectCard } from '../effects/library';
import { lastEffect } from './controls';

const {
  sdk,
  target,
  of,
  stack = false,
} = defineProps<{
  sdk: Mixframe;
  target: number;
  of: 'looks' | 'effects';
  /** Each effect goes on and off by itself, and its settings are with the layer. Otherwise there is one at a time, with its settings here. */
  stack?: boolean;
}>();
const { engine } = sdk;
const B = engine.block;
const t = (s: string): string => sdk.i18n.translate(s);
const picture = computed(() => {
  sdk.watchDocument();
  const fill = B.isValid(target) && B.supportsFill(target) ? B.getFill(target) : null;
  return fill !== null && B.getType(fill).endsWith('/image')
    ? `url("${engine.editor.getAbsoluteURI(B.getString(fill, 'fill/image/imageFileURI'))}")`
    : 'var(--picture)';
});
const cards = shallowRef<AssetResult[]>([]);
void engine.asset.findAssets('ly.img.effect', { page: 0, perPage: 500 }).then(({ assets }) => {
  cards.value = assets.filter(({ id, groups = [], meta }) => {
    const special = groups.some((g) => ['Keying', 'Extra'].includes(g));
    return (
      !(meta as { extra?: unknown } | undefined)?.extra &&
      id !== 'fx-color' &&
      !special &&
      groups.includes('Looks') === (of === 'looks')
    );
  });
});
const typeOf = (a: AssetResult): string =>
  String((a.payload as { effects?: [string, unknown][] } | undefined)?.effects?.[0]?.[0]);
/** The effects this has, by type. */
const applied = computed(() => {
  sdk.watchDocument();
  return new Map(B.getEffects(target).map((e) => [B.getType(e).split('effect/').pop()!, e]));
});
const isOn = (a: AssetResult): boolean =>
  stack ? applied.value.has(typeOf(a)) : picked.value[target] === a.id;
const picked = ref<Record<number, string | undefined>>({});
async function pick(a: AssetResult | null): Promise<void> {
  try {
    if (stack) {
      const on = applied.value.get(typeOf(a!));
      if (on === undefined) {
        await engine.asset.apply('ly.img.effect', a!);
      } else {
        B.removeEffect(target, B.getEffects(target).indexOf(on));
      }
      engine.editor.addUndoStep();
      return;
    }
    if (of === 'effects') {
      const old = lastEffect(sdk, target);
      if (old !== undefined) {
        B.removeEffect(target, B.getEffects(target).indexOf(old));
      }
    } else if (!a) {
      sdk.edits.color(target, {}, true);
    }
    if (a) {
      await engine.asset.apply('ly.img.effect', a);
    }
    engine.editor.addUndoStep();
    picked.value = { ...picked.value, [target]: a?.id };
  } catch (e) {
    report(sdk, e);
  }
}
const art = (a: AssetResult): { class?: string; style?: any } => {
  const card = effectCard(a) as { class?: string; style?: Record<string, unknown> };
  return { class: card.class, style: { ...card.style, backgroundImage: picture.value } };
};
</script>

<template>
  <div class="look-shelf">
    <Built v-if="of === 'effects' && !stack" id="image.tray.effect" :key="target" :sdk />
    <div class="looks">
      <button v-if="!stack" type="button" :aria-pressed="!picked[target]" @click="pick(null)">
        <span class="thumb"><span class="scene" :style="{ backgroundImage: picture }" /></span>{{ t('None') }}
      </button>
      <button v-for="a in cards" :key="a.id" type="button" :aria-pressed="isOn(a)" @click="pick(a)">
        <span class="thumb"
          ><span :class="art(a).class" :style="art(a).style"><i /><b /></span></span
        >{{ t(a.label ?? '') }}
      </button>
    </div>
  </div>
</template>
