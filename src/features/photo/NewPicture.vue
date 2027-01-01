<script setup lang="ts">
/** A new picture: its name, where it is kept, its size and what is behind it. Or the size of the open one. */
import { computed, onMounted, ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { SIZES, type PictureSize } from './sizes';

const { sdk, mode } = defineProps<{ sdk: Mixframe; mode: 'new' | 'size' }>();
const { ui, engine, home } = sdk;
const { block } = engine;
const t = (s: string): string => sdk.i18n.translate(s);
const page = engine.scene.getCurrentPage();
const was =
  mode === 'size' && page !== null
    ? { width: block.getWidth(page), height: block.getHeight(page) }
    : { width: 1080, height: 1350 };
const root = ref<HTMLElement>();
const width = ref(String(Math.round(was.width)));
const height = ref(String(Math.round(was.height)));
const back = ref<'white' | 'none' | 'black'>('white');
/** For the open picture: make everything larger or smaller, or only the area it is on. */
const what = ref<'picture' | 'canvas'>('picture');
const shelves = home.state.shelves;
const at = ref(home.state.at ?? '');
const shelf = computed(() => shelves.find((s) => s.place.id === at.value) ?? null);
const name = ref(home.fresh(shelf.value));
const busy = ref(false);
const size = computed(() => ({
  width: Math.round(Number(width.value)),
  height: Math.round(Number(height.value)),
}));
const right = (n: number): boolean => Number.isFinite(n) && n >= 16 && n <= 12000;
const ok = computed(() => right(size.value.width) && right(size.value.height));
const heading = mode === 'new' ? 'New picture' : 'Image size';
const tied = computed(() => mode === 'size' && what.value === 'picture');

function put(s: PictureSize): void {
  width.value = String(s.width);
  height.value = String(s.height);
}
/** The picture keeps its shape, so one side follows the other. */
function follow(side: 'width' | 'height'): void {
  if (!tied.value) {
    return;
  }
  const { width: w, height: h } = size.value;
  if (side === 'width' && w) {
    height.value = String(Math.round((w * was.height) / was.width));
  } else if (side === 'height' && h) {
    width.value = String(Math.round((h * was.width) / was.height));
  }
}
const close = (): void => {
  ui.setGlobalStateValue('image.window', null);
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
};
async function create(): Promise<void> {
  if (home.active) {
    const s = shelf.value;
    if (s) {
      await home.choose(s);
      if (s.access !== 'ready') {
        return;
      }
    }
    close();
    await home.begin(undefined, { name: name.value, ...size.value });
  } else {
    close();
    await sdk.createDesignScene(size.value);
  }
  const p = engine.scene.getCurrentPage()!;
  const shade = back.value === 'black' ? 0 : 1;
  block.setFillSolidColor(p, shade, shade, shade, back.value === 'none' ? 0 : 1);
  engine.store.clearHistory();
  await sdk.actions.run('zoom.toFit');
}
async function apply(): Promise<void> {
  if (!ok.value || busy.value) {
    return;
  }
  busy.value = true;
  try {
    if (mode === 'new') {
      await create();
    } else {
      close();
      const { width: w, height: h } = size.value;
      if (what.value === 'picture') {
        await sdk.commands.run('image.resize', { width: w });
      } else {
        await sdk.commands.run('image.crop', {
          x: (was.width - w) / 2,
          y: (was.height - h) / 2,
          width: w,
          height: h,
        });
      }
      await sdk.actions.run('zoom.toFit');
    }
  } catch (e) {
    report(sdk, e);
  } finally {
    busy.value = false;
  }
}
onMounted(() => root.value?.querySelector<HTMLInputElement>('input')?.select());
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
    <form
      ref="root"
      class="dialog frame-window picture-window"
      role="dialog"
      aria-modal="true"
      :aria-label="t(heading)"
      @keydown="key"
      @submit.prevent="apply"
    >
      <header>
        <h2>{{ t(heading) }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <template v-if="mode === 'new'">
        <div v-if="home.active" class="trio">
          <label>{{ t('Name') }}<input v-model="name" type="text" data-id="name" spellcheck="false" /></label>
          <label v-if="shelves.length > 1"
            >{{ t('Save in')
            }}<select v-model="at" data-id="place">
              <option v-for="s in shelves" :key="s.place.id" :value="s.place.id">
                {{ t(s.place.label) }}
              </option>
            </select></label
          >
        </div>
        <fieldset v-for="[title, sizes] in SIZES" :key="title">
          <legend>{{ t(title) }}</legend>
          <div class="shapes" role="radiogroup" :aria-label="t(title)">
            <button
              v-for="s in sizes"
              :key="s.id"
              type="button"
              role="radio"
              class="frame-shape"
              :aria-checked="size.width === s.width && size.height === s.height"
              :data-size="s.id"
              @click="put(s)"
              @dblclick="apply"
            >
              <i
                :style="{
                  aspectRatio: s.width / s.height,
                  [s.width >= s.height ? 'width' : 'height']: '34px',
                }"
              /><b>{{ t(s.label) }}</b
              ><small>{{ s.width }} × {{ s.height }}</small>
            </button>
          </div>
        </fieldset>
      </template>
      <label v-else
        >{{ t('Change')
        }}<select v-model="what" data-id="what" @change="follow('width')">
          <option value="picture">{{ t('The picture and everything on it') }}</option>
          <option value="canvas">{{ t('Only the area around it') }}</option>
        </select></label
      >
      <div class="trio">
        <label
          >{{ t('Width')
          }}<input v-model="width" type="text" inputmode="numeric" data-id="width" @input="follow('width')"
        /></label>
        <label
          >{{ t('Height')
          }}<input
            v-model="height"
            type="text"
            inputmode="numeric"
            data-id="height"
            @input="follow('height')"
        /></label>
        <label v-if="mode === 'new'"
          >{{ t('Background')
          }}<select v-model="back" data-id="background">
            <option value="white">{{ t('White') }}</option>
            <option value="none">{{ t('Transparent') }}</option>
            <option value="black">{{ t('Black') }}</option>
          </select></label
        >
      </div>
      <footer>
        <button type="button" class="button regular" @click="close">{{ t('Cancel') }}</button><button
          type="submit"
          class="button regular accent"
          data-id="apply"
          :disabled="!ok || busy"
        >
          {{ t(mode === 'new' ? 'Create' : 'Save') }}
        </button>
      </footer>
    </form>
  </div>
</template>
