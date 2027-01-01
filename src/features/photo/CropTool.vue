<script setup lang="ts">
/** The part of the picture to keep, and turning it: a quarter, a little, or mirrored. */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { cover, type Placed, place as placed, turn } from '../../scene/still/geometry';
import { type CropFrame, fitted, moved, resized } from './crop-frame';
import { RATIOS } from './sizes';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const { engine } = sdk;
const { block, editor } = engine;
const page = computed(() => {
  sdk.watchDocument();
  const id = engine.scene.getCurrentPage()!;
  return { id, width: block.getWidth(id), height: block.getHeight(id) };
});
const zoom = computed(() => {
  sdk.watchDocument();
  return engine.scene.getZoomLevel();
});
const HANDLES = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
] as const;
const ratio = ref<number | null>(null);
/** The same shape on its side. */
const tall = ref(false);
const held = computed(() => (ratio.value === null ? null : tall.value ? 1 / ratio.value : ratio.value));
const whole = (): CropFrame => ({ x: 0, y: 0, width: page.value.width, height: page.value.height });
const frame = ref<CropFrame>(whole());
const root = ref<HTMLElement>();
onMounted(() => root.value?.focus());
// A quarter turn or an undo gives the page another size, and the frame starts over.
watch(
  () => `${page.value.width}x${page.value.height}`,
  () => {
    frame.value = held.value === null ? whole() : fitted(page.value, held.value);
  },
);

function choose(value: number | null): void {
  tall.value = value !== null && value === ratio.value ? !tall.value : false;
  ratio.value = value;
  frame.value = held.value === null ? frame.value : fitted(page.value, held.value);
}
function type(side: 'width' | 'height', e: Event): void {
  const n = Math.round(Number((e.target as HTMLInputElement).value));
  if (!Number.isFinite(n) || n < 1) {
    return;
  }
  const { x, y } = frame.value;
  let { width, height } = frame.value;
  if (side === 'width') {
    width = Math.min(n, page.value.width);
    height = held.value === null ? height : width / held.value;
  } else {
    height = Math.min(n, page.value.height);
    width = held.value === null ? width : height * held.value;
  }
  const fit = Math.min(1, page.value.width / width, page.value.height / height);
  frame.value = moved({ x, y, width: width * fit, height: height * fit }, 0, 0, page.value);
}
function drag(e: PointerEvent, change: (from: CropFrame, dx: number, dy: number) => CropFrame): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  const from = { ...frame.value };
  const move = (n: PointerEvent): void => {
    frame.value = change(from, (n.clientX - e.clientX) / zoom.value, (n.clientY - e.clientY) / zoom.value);
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), {
    once: true,
  });
}
const move = (e: PointerEvent): void => drag(e, (from, dx, dy) => moved(from, dx, dy, page.value));
const resize = (e: PointerEvent, x: number, y: number): void =>
  drag(e, (from, dx, dy) => resized(from, { x, y }, dx, dy, page.value, held.value));

// --- turning, at once, and undone together when someone cancels ---
let steps = 0;
let from: Placed[] | null = null;
const degrees = ref(0);
function settle(): void {
  if (from && degrees.value) {
    editor.addUndoStep();
    steps++;
  }
  from = null;
  degrees.value = 0;
}
/** Always from where everything was, so going back and forth loses nothing. */
function lean(e: Event): void {
  degrees.value = Number((e.target as HTMLInputElement).value);
  from ??= placed(engine, page.value.id);
  const angle = (degrees.value * Math.PI) / 180;
  turn(engine, page.value.id, from, angle, cover(page.value.width, page.value.height, angle));
}
async function run(command: string, params?: Record<string, unknown>): Promise<boolean> {
  settle();
  try {
    await sdk.commands.run(command, params);
    steps++;
    await sdk.actions.run('zoom.toFit');
    return true;
  } catch (e) {
    report(sdk, e);
    return false;
  }
}
const close = (): void => sdk.usePointerTool('select');
function cancel(): void {
  settle();
  while (steps-- > 0) {
    editor.undo();
  }
  close();
  void sdk.actions.run('zoom.toFit');
}
async function apply(): Promise<void> {
  const { width, height } = frame.value;
  const all = width === page.value.width && height === page.value.height;
  if (all ? (settle(), true) : await run('image.crop', { ...frame.value })) {
    close();
  }
}
onBeforeUnmount(() => {
  settle();
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus();
});
const at = computed(() => ({
  left: `${frame.value.x * zoom.value}px`,
  top: `${frame.value.y * zoom.value}px`,
  width: `${frame.value.width * zoom.value}px`,
  height: `${frame.value.height * zoom.value}px`,
}));
/** The bar goes under the picture, outside of what scrolls and zooms. */
const host = computed(() => sdk.root!.shadowRoot!.querySelector('.canvas')!);
</script>

<template>
  <div
    ref="root"
    class="crop-tool"
    tabindex="-1"
    @pointerdown.stop
    @dblclick.stop
    @keydown.enter.stop.prevent="apply"
    @keydown.esc.stop.prevent="cancel"
  >
    <div class="crop-shade"><div class="crop-frame" :style="at" /></div>
    <div class="crop-frame grid" :style="at" @pointerdown="move" @dblclick="apply">
      <span
        v-for="[x, y] in HANDLES"
        :key="`${x},${y}`"
        class="crop-handle"
        :data-handle="`${x},${y}`"
        :style="{ left: `${(x + 1) * 50}%`, top: `${(y + 1) * 50}%` }"
        @pointerdown="resize($event, x, y)"
      />
    </div>
    <Teleport :to="host">
      <div
        class="crop-bar"
        role="toolbar"
        :aria-label="t('Crop')"
        @pointerdown.stop
        @keydown.esc.stop.prevent="cancel"
      >
        <div class="crop-row">
          <button
            v-for="r in RATIOS"
            :key="r.id"
            type="button"
            class="button plain"
            :class="{ active: ratio === r.ratio }"
            :aria-pressed="ratio === r.ratio"
            :title="r.ratio && r.ratio !== 1 ? t('Click again to turn it on its side') : undefined"
            :data-ratio="r.id"
            @click="choose(r.ratio)"
          >
            {{ ratio === r.ratio && tall ? r.label.split(':').reverse().join(':') : t(r.label) }}
          </button>
        </div>
        <div class="crop-row">
          <button
            type="button"
            class="button plain bare"
            :title="t('Rotate left')"
            :aria-label="t('Rotate left')"
            data-id="rotate-left"
            @click="run('image.rotate', { quarters: -1 })"
          >
            <Icon name="rotateLeft" :sdk="sdk" /></button
          ><button
            type="button"
            class="button plain bare"
            :title="t('Rotate right')"
            :aria-label="t('Rotate right')"
            data-id="rotate-right"
            @click="run('image.rotate', { quarters: 1 })"
          >
            <Icon name="rotateRight" :sdk="sdk" /></button
          ><button type="button" class="button plain" data-id="flip" @click="run('image.flip')">
            {{ t('Flip') }}
          </button>
          <label class="lean"
            >{{ t('Straighten')
            }}<input
              type="range"
              min="-45"
              max="45"
              step="0.5"
              :value="degrees"
              :style="{ '--at': `${((degrees + 45) / 90) * 100}%`, '--zero': '50%' }"
              data-id="straighten"
              @input="lean"
            /><output>{{ degrees }}°</output></label
          >
          <span class="crop-size"
            ><input
              type="text"
              inputmode="numeric"
              :value="Math.round(frame.width)"
              :aria-label="t('Width')"
              data-id="crop-width"
              @change="type('width', $event)"
              @keydown.enter.stop="type('width', $event)" />×<input
              type="text"
              inputmode="numeric"
              :value="Math.round(frame.height)"
              :aria-label="t('Height')"
              data-id="crop-height"
              @change="type('height', $event)"
              @keydown.enter.stop="type('height', $event)"
          /></span>
          <button type="button" class="button plain" data-id="whole" @click="run('image.uncrop')">
            {{ t('Whole picture') }}
          </button>
          <button type="button" class="button regular" data-id="cancel" @click="cancel">
            {{ t('Cancel') }}
          </button>
          <button type="button" class="button regular accent" data-id="apply" @click="apply">
            {{ t('Done') }}
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
