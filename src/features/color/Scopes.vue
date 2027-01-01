<script setup lang="ts">
/** Waveform, parade, vectorscope and histogram of the frame on screen. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const KINDS = [
  ['parade', 'Parade'],
  ['waveform', 'Waveform'],
  ['vector', 'Vectorscope'],
  ['histogram', 'Histogram'],
] as const;
const W = 256;
const H = 160;
const kind = ref<string>(sdk.ui.getGlobalStateValue('nle.scope', 'parade'));
const canvas = ref<HTMLCanvasElement>();
const small = new OffscreenCanvas(192, 108);
const ctx = small.getContext('2d', { willReadFrequently: true })!;
let off: (() => void) | undefined;
let last = 0;
let late: ReturnType<typeof setTimeout> | undefined;
let pixels: Uint8ClampedArray | null = null;
onMounted(() => {
  off = sdk.engine.runtime.watchFrames((source) => {
    const grab = (): void => {
      last = performance.now();
      ctx.drawImage(source as HTMLCanvasElement, 0, 0, 192, 108);
      pixels = ctx.getImageData(0, 0, 192, 108).data;
      requestAnimationFrame(paint);
    };
    // Pixels can only be read in the frame that drew them, so a skipped frame asks for one more.
    if (performance.now() - last > 90) {
      grab();
    } else {
      clearTimeout(late);
      late = setTimeout(() => sdk.engine.runtime.redraw(), 120);
    }
  });
});
onBeforeUnmount(() => {
  off?.();
  clearTimeout(late);
});
watch(kind, (k) => {
  sdk.ui.setGlobalStateValue('nle.scope', k);
  paint();
});
function paint(): void {
  const c = canvas.value?.getContext('2d');
  if (!c || !pixels) {
    return;
  }
  const size = kind.value === 'vector' ? H : W;
  const image = c.createImageData(W, H);
  const d = image.data;
  const add = (x: number, y: number, r: number, g: number, b: number): void => {
    const i = ((H - 1 - Math.min(H - 1, Math.max(0, y | 0))) * W + Math.min(W - 1, Math.max(0, x | 0))) * 4;
    d[i]! += r;
    d[i + 1]! += g;
    d[i + 2]! += b;
    d[i + 3] = 255;
  };
  void size;
  if (kind.value === 'histogram') {
    const bins = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    for (let i = 0; i < pixels.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        bins[k]![pixels[i + k]!]!++;
      }
    }
    const top = [...bins].flatMap((b) => [...b.slice(2, 254)]).sort((a, b) => b - a)[6] || 1;
    bins.forEach((b, k) => {
      for (let x = 0; x < 256; x++) {
        for (let y = 0; y < Math.min(1, b[x]! / top) * (H - 4); y++) {
          add(x, y, k === 0 ? 200 : 26, k === 1 ? 190 : 26, k === 2 ? 220 : 26);
        }
      }
    });
  } else {
    for (let y = 0; y < 108; y++) {
      for (let x = 0; x < 192; x++) {
        const i = (y * 192 + x) * 4;
        const r = pixels[i]!;
        const g = pixels[i + 1]!;
        const b = pixels[i + 2]!;
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const k = (H - 5) / 255;
        if (kind.value === 'waveform') {
          add((x / 192) * W, 2 + l * k, 34, 46, 40);
        } else if (kind.value === 'parade') {
          const w = (W - 12) / 3;
          add((x / 192) * w, 2 + r * k, 80, 22, 22);
          add(w + 6 + (x / 192) * w, 2 + g * k, 18, 72, 30);
          add(2 * w + 12 + (x / 192) * w, 2 + b * k, 26, 38, 96);
        } else {
          add(
            W / 2 + ((b - l) / 1.8556) * 0.86 * (H / 255),
            H / 2 + ((r - l) / 1.5748) * 0.86 * (H / 255),
            14 + r * 0.16,
            14 + g * 0.16,
            14 + b * 0.16,
          );
        }
      }
    }
  }
  c.putImageData(image, 0, 0);
  c.strokeStyle = '#ffffff24';
  c.fillStyle = '#ffffff70';
  c.font = '9px sans-serif';
  c.lineWidth = 1;
  c.beginPath();
  if (kind.value === 'vector') {
    const m = W / 2;
    const n = H / 2;
    const r = n * 0.86;
    c.arc(m, n, r, 0, 7);
    c.moveTo(m - r, n);
    c.lineTo(m + r, n);
    c.moveTo(m, n - r);
    c.lineTo(m, n + r);
    c.stroke();
    // Skin of every tone falls near this line.
    c.beginPath();
    c.strokeStyle = '#ffb38a90';
    c.moveTo(m, n);
    c.lineTo(m - r * Math.cos((57 * Math.PI) / 180), n - r * Math.sin((57 * Math.PI) / 180));
    c.stroke();
    for (const [name, R, G, Bl] of [
      ['R', 1, 0, 0],
      ['Y', 1, 1, 0],
      ['G', 0, 1, 0],
      ['C', 0, 1, 1],
      ['B', 0, 0, 1],
      ['M', 1, 0, 1],
    ] as const) {
      const l = 0.2126 * R + 0.7152 * G + 0.0722 * Bl;
      c.fillText(name, m + ((Bl - l) / 1.8556) * 2 * r * 0.75 - 3, n - ((R - l) / 1.5748) * 2 * r * 0.75 + 3);
    }
  } else if (kind.value !== 'histogram') {
    for (const v of [0, 25, 50, 75, 100]) {
      const y = H - 3 - (v / 100) * (H - 5);
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.fillText(String(v), 2, Math.max(9, y - 2));
    }
    c.stroke();
  }
}
</script>
<template>
  <div class="scopes">
    <div class="picks" role="tablist">
      <button
        v-for="[k, label] in KINDS"
        :key="k"
        type="button"
        role="tab"
        :data-id="k"
        :aria-selected="kind === k"
        @click="kind = k"
      >
        {{ sdk.i18n.translate(label) }}
      </button>
    </div>
    <canvas ref="canvas" :width="W" :height="H" />
  </div>
</template>
