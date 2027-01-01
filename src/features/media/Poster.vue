<script setup lang="ts">
/** A small picture of a project item: the frame its playhead is parked on. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Icon } from '../../editor/components/builder';
import type { ProjectItem } from './project-items';
import type { Mixframe } from '../../editor/sdk';
const props = defineProps<{ sdk: Mixframe; item: ProjectItem; icon: string }>();
const { engine } = props.sdk;
const B = engine.block;
const canvas = ref<HTMLCanvasElement>();
const root = ref<HTMLElement>();
const drawn = ref(false);
const HEIGHT = 144;
/** Shared by every place that shows an item. One picture is made at a time. */
interface Shop {
  made: Map<string, CanvasImageSource & { width: number; height: number }>;
  last: Map<string, string>;
  line: Promise<void>;
}
const holder = props.sdk as unknown as { posters?: Shop };
const shop = (holder.posters ??= { made: new Map(), last: new Map(), line: Promise.resolve() });
let seen = false;
let eye: IntersectionObserver;
let timer: ReturnType<typeof setTimeout> | undefined;
let gone = false;
function want(): {
  id: string;
  wait: number;
  make: () => Promise<(CanvasImageSource & { width: number; height: number }) | null>;
} | null {
  const i = props.item;
  if (i.offline) {
    return null;
  }
  if (i.kind === 'video') {
    const at = i.record.at ?? 0;
    return {
      id: `${i.key}@${at.toFixed(3)}`,
      wait: 60,
      make: async () => {
        const d = await engine.runtime.frameAt(i.uri!, at, HEIGHT);
        if (!d) {
          return null;
        }
        const c = new OffscreenCanvas(d.width, d.height);
        c.getContext('2d')!.putImageData(d, 0, 0);
        return c;
      },
    };
  }
  if (i.kind !== 'sequence' || !i.duration) {
    return null;
  }
  const page = i.sequence!;
  const open = engine.scene.getCurrentPage() === page;
  const old = shop.last.get(i.key);
  // Only the open sequence changes. It waits until playing and editing pause.
  if (!open && old) {
    return { id: old, wait: 0, make: async () => null };
  }
  const time = Math.max(0, Math.min(B.getPlaybackTime(page), i.duration - 0.02));
  return {
    id: `${i.key}@${time.toFixed(3)}:${open ? engine.store.version : 0}`,
    wait: old ? 900 : 300,
    make: async () => {
      if (B.isPlaying(page)) {
        return null;
      }
      return createImageBitmap(
        await engine.runtime.exportImage(page, { time, targetHeight: HEIGHT, mimeType: 'image/png' }),
      );
    },
  };
}
function paint(p: CanvasImageSource & { width: number; height: number }): void {
  const el = canvas.value;
  if (!el) {
    return;
  }
  el.width = p.width;
  el.height = p.height;
  el.getContext('2d')!.drawImage(p, 0, 0);
  drawn.value = true;
}
function update(): void {
  clearTimeout(timer);
  if (!seen || props.item.kind === 'image') {
    return;
  }
  const w = want();
  if (!w) {
    drawn.value = false;
    return;
  }
  const have =
    shop.made.get(w.id) ?? (drawn.value ? undefined : shop.made.get(shop.last.get(props.item.key) ?? ''));
  if (have) {
    paint(have);
    if (shop.made.has(w.id)) {
      return;
    }
  }
  timer = setTimeout(() => {
    shop.line = shop.line.then(async () => {
      if (gone || want()?.id !== w.id) {
        return;
      }
      const ready = shop.made.get(w.id);
      if (ready) {
        paint(ready);
        return;
      }
      try {
        const p = await w.make();
        if (!p) {
          return;
        }
        const old = shop.last.get(props.item.key);
        if (old && old !== w.id) {
          shop.made.delete(old);
        }
        shop.made.set(w.id, p);
        shop.last.set(props.item.key, w.id);
        if (!gone) {
          paint(p);
        }
      } catch (e) {
        if (!/already running|offline/i.test((e as Error).message)) {
          console.warn(`No picture for ${props.item.name}`, e);
        }
      }
    });
  }, w.wait);
}
onMounted(() => {
  eye = new IntersectionObserver(([e]) => {
    seen = e!.isIntersecting;
    if (seen) {
      update();
    }
  });
  eye.observe(root.value!);
});
watch(
  () =>
    props.item.kind === 'sequence'
      ? [props.sdk.tick.value, props.sdk.clock.value, props.item.duration]
      : [props.item.uri, props.item.record.at, props.item.offline],
  update,
);
onBeforeUnmount(() => {
  gone = true;
  clearTimeout(timer);
  eye.disconnect();
});
</script>
<template>
  <span ref="root" class="poster" :data-drawn="drawn"
    ><img
      v-if="item.kind === 'image' && !item.offline"
      :src="engine.editor.getAbsoluteURI((item.thumb ?? item.uri)!)"
      alt=""
      loading="lazy"
      draggable="false" /><canvas v-else v-show="drawn" ref="canvas" /><Icon
      v-if="item.kind !== 'image' && !drawn"
      :name="icon"
      :sdk="sdk"
  /></span>
</template>
