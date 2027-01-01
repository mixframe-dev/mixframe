<script setup lang="ts">
/** Quick tooltips for anything with a `title`: the name, its shortcut, and what it does where that isn't obvious. */
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { Mixframe } from '../sdk';
const { host } = defineProps<{ sdk: Mixframe; host: HTMLElement }>();
const tip = ref<{ text: string; key: string; about: string; x: number; y: number } | null>(null);
const box = ref<HTMLElement>();
let on: HTMLElement | null = null;
let title = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let last = 0;
function hide(): void {
  clearTimeout(timer);
  // The browser's own tooltip would come up as well, so the title is away while ours shows.
  if (on && title && !on.hasAttribute('title')) {
    on.setAttribute('title', title);
  }
  if (tip.value) {
    last = performance.now();
  }
  on = null;
  tip.value = null;
}
async function show(el: HTMLElement): Promise<void> {
  if (!el.isConnected) {
    return;
  }
  const [text, key = ''] = title.split('  ');
  const r = el.getBoundingClientRect();
  const o = host.getBoundingClientRect();
  tip.value = { text: text!, key, about: el.dataset.about ?? '', x: 0, y: 0 };
  await nextTick();
  const b = box.value;
  if (!b || !tip.value) {
    return;
  }
  const below = r.bottom - o.top + 8;
  const above = r.top - o.top - b.offsetHeight - 8;
  tip.value = {
    ...tip.value,
    x: Math.max(6, Math.min(o.width - b.offsetWidth - 6, r.left - o.left + r.width / 2 - b.offsetWidth / 2)),
    y: below + b.offsetHeight > o.height - 4 || (above > 0 && el.closest('.controls')) ? above : below,
  };
}
function over(e: Event): void {
  if ((e as PointerEvent).pointerType === 'touch') {
    return;
  }
  const el =
    (e.composedPath() as HTMLElement[]).find(
      (x) => x === on || (x instanceof HTMLElement && x.title && host.contains(x)),
    ) ?? null;
  if (el === on) {
    return;
  }
  hide();
  if (!el || !(e.type === 'pointerover' || el.matches(':focus-visible'))) {
    return;
  }
  on = el;
  title = el.title;
  el.removeAttribute('title');
  timer = setTimeout(() => void show(el), performance.now() - last < 400 ? 40 : 350);
}
const names = ['pointerover', 'focusin'] as const;
const off = ['pointerdown', 'pointerleave', 'focusout', 'wheel', 'keydown'] as const;
onMounted(() => {
  for (const n of names) {
    host.addEventListener(n, over);
  }
  for (const n of off) {
    host.addEventListener(n, hide, { capture: true, passive: true });
  }
});
onBeforeUnmount(() => {
  hide();
  for (const n of names) {
    host.removeEventListener(n, over);
  }
  for (const n of off) {
    host.removeEventListener(n, hide, true);
  }
});
</script>
<template>
  <div v-if="tip" ref="box" class="tip" role="tooltip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">
    <span
      ><strong>{{ tip.text }}</strong
      ><kbd v-if="tip.key">{{ tip.key }}</kbd></span
    ><small v-if="tip.about">{{ tip.about }}</small>
  </div>
</template>
