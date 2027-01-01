<script setup lang="ts">
/** Clips too narrow to show anything on: painted together instead of being an element each. */
import { onMounted, ref, watch } from 'vue';
import type { Span } from './visible-clips';
const props = defineProps<{
  spans: readonly Span[];
  kindOf(id: number): string;
  scale: number;
  from: number;
  to: number;
}>();
const canvas = ref<HTMLCanvasElement>();
function draw(): void {
  const el = canvas.value;
  if (!el) {
    return;
  }
  const at = props.from * props.scale;
  const w = Math.max(1, (props.to - props.from) * props.scale);
  const h = el.parentElement!.clientHeight - 6;
  const r = devicePixelRatio || 1;
  const style = getComputedStyle(el);
  const tones = new Map<string, string>();
  el.style.left = `${at}px`;
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.width = Math.round(w * r);
  el.height = Math.round(h * r);
  const g = el.getContext('2d')!;
  g.scale(r, r);
  g.globalAlpha = 0.8;
  for (const s of props.spans) {
    const kind = props.kindOf(s.id);
    let tone = tones.get(kind);
    if (!tone) {
      tones.set(
        kind,
        (tone =
          style.getPropertyValue(`--clip-${kind}`).trim() ||
          style.getPropertyValue('--clip-shape').trim() ||
          '#888'),
      );
    }
    g.fillStyle = tone;
    g.fillRect(s.start * props.scale - at, 0, Math.max(0.75, s.duration * props.scale - 0.5), h);
  }
}
onMounted(draw);
watch(() => [props.spans, props.scale, props.from, props.to], draw, { flush: 'post' });
</script>
<template><canvas ref="canvas" class="slivers" aria-hidden="true" /></template>
