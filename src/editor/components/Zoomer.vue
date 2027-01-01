<script setup lang="ts">
/** The bar that shows which part is on screen: drag it to look elsewhere, or an end to zoom. */
import type { Mixframe } from '../sdk';
const { sdk, length, least = 0.02 } = defineProps<{ sdk: Mixframe; length: number; least?: number }>();
const view = defineModel<{ from: number; to: number }>('view', { required: true });
const t = (s: string): string => sdk.i18n.translate(s);
const share = (s: number): string => `${(100 * s) / (length || 1)}%`;
function look(from: number, span: number): void {
  const w = Math.min(length || 1, Math.max(least, span));
  const a = Math.min(Math.max(0, from), (length || 1) - w);
  view.value = { from: a, to: a + w };
}
function pan(e: PointerEvent, part: 'all' | 'left' | 'right'): void {
  if (e.button !== 0) {
    return;
  }
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  const w = el.closest('.zoomer')!.clientWidth;
  const was = { ...view.value };
  const on = (n: PointerEvent): void => {
    const d = ((n.clientX - e.clientX) / w) * length;
    if (part === 'all') {
      look(was.from + d, was.to - was.from);
    } else if (part === 'left') {
      const a = Math.max(0, Math.min(was.to - least, was.from + d));
      look(a, was.to - a);
    } else {
      look(was.from, Math.min(length, was.to + d) - was.from);
    }
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', on);
  el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', on), { once: true });
}
</script>
<template>
  <div
    class="zoomer"
    :title="t('Zoom')"
    :data-about="t('Drag an end to zoom in, the middle to move. Double-click shows everything')"
    @dblclick="look(0, length)"
  >
    <i
      :style="{ left: share(view.from), width: share(view.to - view.from) }"
      @pointerdown="pan($event, 'all')"
      ><b class="left" @pointerdown="pan($event, 'left')" /><b
        class="right"
        @pointerdown="pan($event, 'right')"
    /></i>
  </div>
</template>
