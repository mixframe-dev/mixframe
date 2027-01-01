<script setup lang="ts">
/** The frame of a sequence: asked once when it is made, and here to change later. */
import { computed, onMounted, ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import { RATES, type SequenceWindow, shapeOf, SHAPES, sizeOf } from './frame-formats';
import type { Mixframe } from '../../editor/sdk';
const { sdk, mode } = defineProps<{ sdk: Mixframe; mode: SequenceWindow['mode'] }>();
const { ui, engine, edits: E } = sdk;
const B = engine.block;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const page = engine.scene.getCurrentPage()!;
const scene = engine.scene.get()!;
const many = ui.hasFeature('sequences');
const project = mode === 'project';
const named = many || project;
const framed = ui.hasFeature('frameSize');
// A new project is asked about before it is made: its name, where it is kept, its frame.
const { home } = sdk;
const shelves = home.state.shelves;
const at = ref(home.state.at ?? '');
const shelf = computed(() => shelves.find((s) => s.place.id === at.value) ?? null);
const busy = ref(false);
const heading =
  mode === 'new'
    ? 'New sequence'
    : mode === 'project'
      ? 'New project'
      : many
        ? 'Sequence settings'
        : 'Project settings';
const was = project
  ? { width: 1920, height: 1080, rate: 30, name: '' }
  : {
      width: Math.round(B.getWidth(page)),
      height: Math.round(B.getHeight(page)),
      rate: Number(B.getFloat(scene, 'scene/frameRate').toFixed(3)),
      name: E.sequences.name(page),
    };
function fresh(): string {
  const l = E.sequences.list().map((s) => s.name);
  let n = l.length + 1;
  while (l.includes(`Sequence ${n}`)) {
    n++;
  }
  return `Sequence ${n}`;
}
const name = ref(project ? home.fresh(shelf.value) : mode === 'new' ? fresh() : was.name);
const width = ref(String(was.width));
const height = ref(String(was.height));
const rate = ref(was.rate);
const size = computed(() => ({
  width: Math.round(Number(width.value)),
  height: Math.round(Number(height.value)),
}));
const sound = computed(() =>
  [size.value.width, size.value.height].every((n) => Number.isFinite(n) && n >= 16 && n <= 7680),
);
const shape = computed(() => (sound.value ? shapeOf(size.value.width, size.value.height) : null));
const short = computed(() => (sound.value ? Math.min(size.value.width, size.value.height) : 1080));
const ok = computed(() => sound.value && (!named || !!name.value.trim()));
function put(ratio: number, n: number): void {
  const s = sizeOf(ratio, n);
  width.value = String(s.width);
  height.value = String(s.height);
}
const SHORTS = [720, 1080, 1440, 2160];
const NAMES: Record<number, string> = { 720: '720p', 1080: '1080p', 1440: '1440p', 2160: '4K' };
const close = (): void => {
  ui.setGlobalStateValue('nle.sequence', null);
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
};
async function apply(): Promise<void> {
  if (!ok.value || busy.value) {
    return;
  }
  if (project) {
    const s = shelf.value;
    busy.value = true;
    try {
      if (s) {
        await home.choose(s);
        if (s.access !== 'ready') {
          return;
        }
      }
      close();
      await home.begin(undefined, {
        name: name.value,
        width: size.value.width,
        height: size.value.height,
        frameRate: rate.value,
      });
    } catch (e) {
      report(sdk, e);
    } finally {
      busy.value = false;
    }
    return;
  }
  close();
  try {
    const { width: w, height: h } = size.value;
    if (mode === 'new') {
      await sdk.commands.run('sequence.create', { name: name.value.trim(), width: w, height: h });
    } else {
      if (named && name.value.trim() !== was.name) {
        E.sequences.rename(page, name.value);
      }
      if (w !== was.width || h !== was.height) {
        E.resizeFrame(w, h);
      }
    }
    if (rate.value !== was.rate) {
      B.setFloat(scene, 'scene/frameRate', rate.value);
    }
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
onMounted(() => {
  const i = root.value?.querySelector<HTMLInputElement>('[data-id="name"]');
  if (i) {
    i.focus();
    i.select();
  } else {
    root.value?.querySelector<HTMLElement>('[aria-checked="true"], .frame-shape')?.focus();
  }
});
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
      class="dialog frame-window"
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
      <label v-if="named"
        >{{ t('Name') }}<input v-model="name" type="text" data-id="name" spellcheck="false"
      /></label>
      <template v-if="project && shelves.length">
        <label
          >{{ t('Save in')
          }}<select v-if="shelves.length > 1" v-model="at" data-id="place">
            <option v-for="s in shelves" :key="s.place.id" :value="s.place.id">
              {{ t(s.place.label) }}{{ s.where ? ` (${s.where})` : '' }}
            </option></select
          ><output v-else>{{ t(shelf?.place.label ?? '') }}</output></label
        >
        <p class="note under">
          {{ t(shelf?.place.about ?? '')
          }}<button
            v-if="shelf?.where && shelf.access === 'ready'"
            type="button"
            class="link"
            @click="home.choose(shelf!, true).catch((e) => report(sdk, e))"
          >
            {{ t('Change folder') }}
          </button>
        </p>
      </template>
      <template v-if="framed">
        <div class="shapes" role="radiogroup" :aria-label="t('Frame')">
          <button
            v-for="s in SHAPES"
            :key="s.id"
            type="button"
            role="radio"
            class="frame-shape"
            :aria-checked="shape === s.id"
            :data-shape="s.id"
            @click="put(s.ratio, short)"
          >
            <i
              :style="{
                aspectRatio: s.ratio,
                [s.ratio >= 1 ? 'width' : 'height']: s.ratio >= 1 ? '38px' : '34px',
              }"
            /><b>{{ t(s.label) }}</b
            ><small>{{ s.id }}</small>
          </button>
        </div>
        <div class="trio">
          <label
            >{{ t('Size')
            }}<select
              data-id="short"
              :value="SHORTS.includes(short) && shape ? short : 0"
              @change="
                put(
                  sound ? size.width / size.height : 16 / 9,
                  Number(($event.target as HTMLSelectElement).value),
                )
              "
            >
              <option v-if="!SHORTS.includes(short) || !shape" :value="0" disabled>{{ t('Custom') }}</option>
              <option v-for="n in SHORTS" :key="n" :value="n">{{ NAMES[n] }}</option>
            </select></label
          >
          <label
            >{{ t('Width') }}<input v-model="width" type="text" inputmode="numeric" data-id="width"
          /></label>
          <label
            >{{ t('Height') }}<input v-model="height" type="text" inputmode="numeric" data-id="height"
          /></label>
        </div>
        <label
          >{{ t(many ? 'Frame rate, for the whole project' : 'Frame rate')
          }}<select v-model.number="rate" data-id="rate">
            <option v-for="n in [...new Set([...RATES, was.rate])].sort((x, y) => x - y)" :key="n" :value="n">
              {{ n }} {{ t('fps') }}
            </option>
          </select></label
        >
      </template>
      <p
        v-if="mode === 'edit' && sound && (size.width !== was.width || size.height !== was.height)"
        class="note"
      >
        {{ t('Clips are fitted to the new frame.') }}
      </p>
      <footer>
        <button type="button" class="button regular" @click="close">{{ t('Cancel') }}</button><button
          type="submit"
          class="button regular accent"
          data-id="apply"
          :disabled="!ok || busy"
        >
          {{ t(mode === 'edit' ? 'Save' : 'Create') }}
        </button>
      </footer>
    </form>
  </div>
</template>
