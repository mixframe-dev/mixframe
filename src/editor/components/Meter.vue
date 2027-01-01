<script setup lang="ts">
/** Left and right level of a track or the whole mix, with the last peak held and a light that stays on once it was too loud. */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { meterAt, toDb } from '../../media/audio/meter-scale';
import type { Mixframe } from '../sdk';
const { sdk, id, scale } = defineProps<{ sdk: Mixframe; id: number; scale?: boolean }>();
const root = ref<HTMLElement>();
const t = (s: string): string => sdk.i18n.translate(s);
const MARKS = [0, -6, -12, -24, -48];
let frame = 0;
let last = performance.now();
let wasPlaying = false;
const level = [0, 0];
const held = [0, 0];
const since = [0, 0];
function reset(): void {
  root.value?.querySelector('.light')?.classList.remove('on');
  held.fill(0);
}
function draw(at: number): void {
  frame = requestAnimationFrame(draw);
  const el = root.value;
  const seconds = Math.min(0.1, (at - last) / 1000);
  const playing = sdk.engine.runtime.isPlaying(sdk.engine.scene.getCurrentPage() ?? -1);
  last = at;
  if (!el) {
    return;
  }
  if (playing && !wasPlaying) {
    reset();
  }
  wasPlaying = playing;
  const now = playing ? sdk.engine.runtime.soundLevel(id) : [0, 0];
  for (const k of [0, 1] as const) {
    // Up at once, down 26 dB a second, the way hardware meters fall.
    level[k] = Math.max(now[k]!, level[k]! * 10 ** ((-26 * seconds) / 20));
    if (now[k]! >= held[k]!) {
      held[k] = now[k]!;
      since[k] = at;
    } else if (at - since[k]! > 1500) {
      held[k] = held[k]! * 10 ** ((-26 * seconds) / 20);
    }
    el.style.setProperty(`--l${k}`, String(meterAt(toDb(level[k]!))));
    el.style.setProperty(`--h${k}`, String(meterAt(toDb(held[k]!))));
  }
  if (Math.max(now[0]!, now[1]!) >= 0.9999) {
    el.querySelector('.light')!.classList.add('on');
  }
}
onMounted(() => {
  frame = requestAnimationFrame(draw);
});
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>
<template>
  <div ref="root" class="vu" :data-vu="id">
    <button
      type="button"
      class="light"
      :title="t('Lights up when the sound is too loud. Click to clear')"
      :aria-label="t('Clear the peak light')"
      @click.stop="reset"
    />
    <div class="bars">
      <i class="bar left" /><i class="bar right" /><template v-if="scale"
        ><small v-for="m in MARKS" :key="m" :style="{ bottom: `${meterAt(m) * 100}%` }">{{
          Math.abs(m)
        }}</small></template
      >
    </div>
  </div>
</template>
