<script setup lang="ts">
/** A time as timecode. Click to type another one: digits fill from the right, `+10` or `-10` moves by frames. */
import { computed, nextTick, ref } from 'vue';
import { canDrop, fromTimecode, rateOf, toTimecode } from '../../scene/interchange/time';
const props = defineProps<{
  value: number;
  fps: number;
  label: string;
  /** Seconds on the clock at zero. */
  start?: number;
  fixed?: boolean;
}>();
const emit = defineEmits<{ set: [number] }>();
const rate = computed(() => rateOf(props.fps));
const text = computed(() =>
  toTimecode(Math.round(((props.start ?? 0) + props.value) * rate.value.fps + 1e-4), rate.value),
);
const editing = ref(false);
const box = ref<HTMLInputElement>();
async function edit(): Promise<void> {
  if (props.fixed) {
    return;
  }
  editing.value = true;
  await nextTick();
  box.value?.focus();
  box.value?.select();
}
function done(keep: boolean): void {
  if (!editing.value) {
    return;
  }
  editing.value = false;
  const v = box.value!.value.trim();
  const r = rate.value;
  if (!keep || !v || v === text.value) {
    return;
  }
  const by = /^([+-])\s*(\d+)$/.exec(v);
  if (by) {
    emit('set', props.value + (Number(by[2]) * (by[1] === '-' ? -1 : 1)) / r.fps);
    return;
  }
  const parts = /[:;.]/.test(v)
    ? v.split(/[:;.]/)
    : (v.replace(/\D/g, '').padStart(8, '0').slice(-8).match(/../g) ?? []);
  while (parts.length < 4) {
    parts.unshift('0');
  }
  const s =
    fromTimecode(parts.map((p) => (p || '0').padStart(2, '0')).join(':'), r, canDrop(r)) / r.fps -
    (props.start ?? 0);
  if (Number.isFinite(s)) {
    emit('set', Math.max(0, s));
  }
}
</script>
<template>
  <input
    v-if="editing"
    ref="box"
    class="timecode"
    type="text"
    :value="text"
    :aria-label="label"
    spellcheck="false"
    @keydown.stop="$event.key === 'Enter' ? done(true) : $event.key === 'Escape' && done(false)"
    @blur="done(true)"
    @pointerdown.stop
  /><button v-else-if="!fixed" type="button" class="timecode" :title="label" @click="edit">{{ text }}</button
  ><span v-else class="timecode" :title="label">{{ text }}</span>
</template>
