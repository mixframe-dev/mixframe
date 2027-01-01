<script setup lang="ts">
/** Paint over the part of a picture to change. White in the result is the painted area. */
import { onMounted, ref, watch } from 'vue';
import type { MediaRef } from '../../core/schema/fields';
import type { Mixframe } from '../../editor/sdk';

const props = defineProps<{
  sdk: Mixframe;
  image: string;
  label: string;
  onChange: (m: MediaRef | null) => void;
}>();
const t = (s: string): string => props.sdk.i18n.translate(s);
const canvas = ref<HTMLCanvasElement>();
const size = ref(48);
const painted = ref(false);
const ratio = ref(16 / 9);
let natural = { width: 1024, height: 576 };
let address = '';
const load = async (): Promise<void> => {
  const i = new Image();
  i.src = props.image;
  try {
    await i.decode();
    natural = { width: i.naturalWidth, height: i.naturalHeight };
  } catch {
    /* The picture itself shows the problem. */
  }
  ratio.value = natural.width / natural.height;
  const c = canvas.value!;
  const k = Math.min(1, 2048 / Math.max(natural.width, natural.height));
  c.width = Math.round(natural.width * k);
  c.height = Math.round(natural.height * k);
};
onMounted(load);
watch(
  () => props.image,
  () => {
    void load();
    clear();
  },
);
function paint(e: PointerEvent): void {
  if (e.button !== 0) {
    return;
  }
  const c = canvas.value!;
  const g = c.getContext('2d')!;
  const r = c.getBoundingClientRect();
  const at = (p: PointerEvent): [number, number] => [
    ((p.clientX - r.left) / r.width) * c.width,
    ((p.clientY - r.top) / r.height) * c.height,
  ];
  c.setPointerCapture(e.pointerId);
  g.strokeStyle = '#fff';
  g.lineWidth = (size.value / r.width) * c.width * (r.width / 260);
  g.lineCap = g.lineJoin = 'round';
  let from = at(e);
  const line = (p: PointerEvent): void => {
    const to = at(p);
    g.beginPath();
    g.moveTo(...from);
    g.lineTo(to[0] + 0.01, to[1]);
    g.stroke();
    from = to;
  };
  line(e);
  c.addEventListener('pointermove', line);
  c.addEventListener(
    'lostpointercapture',
    () => {
      c.removeEventListener('pointermove', line);
      painted.value = true;
      send();
    },
    { once: true },
  );
}
function send(): void {
  const c = canvas.value!;
  const out = Object.assign(document.createElement('canvas'), {
    width: natural.width,
    height: natural.height,
  });
  const g = out.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(c, 0, 0, out.width, out.height);
  out.toBlob((blob) => {
    if (!blob) {
      return;
    }
    URL.revokeObjectURL(address);
    address = URL.createObjectURL(blob);
    props.onChange({ uri: address, blob, mimeType: 'image/png', name: 'mask.png', ...natural });
  }, 'image/png');
}
function clear(): void {
  const c = canvas.value!;
  c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
  painted.value = false;
  props.onChange(null);
}
</script>
<template>
  <div class="painter">
    <span class="note">{{ t(label) }}: {{ t('paint over the part to change') }}</span>
    <div class="pad" :style="{ aspectRatio: ratio }">
      <img :src="image" alt="" draggable="false" /><canvas
        ref="canvas"
        role="img"
        :aria-label="t(label)"
        @pointerdown="paint"
      />
    </div>
    <div class="field">
      <label>{{ t('Brush') }}</label><input
        v-model.number="size"
        type="range"
        min="8"
        max="120"
        :aria-label="t('Brush size')"
        :style="{ '--at': `${((size - 8) / 112) * 100}%`, '--zero': '0%' }"
      /><button type="button" class="button plain" :disabled="!painted" @click="clear">
        {{ t('Clear') }}
      </button>
    </div>
  </div>
</template>
