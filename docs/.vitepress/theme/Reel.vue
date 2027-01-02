<script setup lang="ts">
import { withBase } from 'vitepress';
import { computed, onUnmounted, ref } from 'vue';

const shots = [
  ['ridge', 'An explorer in a red jacket looks across the mountains'],
  ['ice', 'Glacial ice in a mountain lake'],
  ['portrait', 'A close-up of the explorer in the mist'],
];
const fps = 24;
const duration = fps * 4;
const length = duration * shots.length;
const frame = ref(29);
const current = computed(() => Math.floor(frame.value / duration));
const timecode = computed(() =>
  [0, 0, Math.floor(frame.value / fps), frame.value % fps].map((n) => String(n).padStart(2, '0')).join(':'),
);
const playing = ref(false);
let handle = 0;
function stop() {
  cancelAnimationFrame(handle);
  playing.value = false;
}
function toggle() {
  if (playing.value) return stop();
  const first = frame.value === length - 1 ? 0 : frame.value;
  const start = performance.now();
  playing.value = true;
  function tick(t: number) {
    frame.value = Math.min(length - 1, first + Math.floor((Math.max(0, t - start) * fps) / 1000));
    if (frame.value === length - 1) stop();
    else handle = requestAnimationFrame(tick);
  }
  tick(start);
}
onUnmounted(stop);
</script>
<template>
  <div class="footage">
    <img
      v-for="([id, alt], i) in shots"
      :key="id"
      :src="withBase('/studio/' + id + '.webp')"
      :alt="alt"
      :aria-hidden="i !== current"
      :fetchpriority="i === 0 ? 'high' : 'low'"
      :class="{ visible: i === current }"
      :style="{ '--zoom': 1 + ((frame % duration) / duration) * 0.09 }"
    />
  </div>
  <div class="transport wrap">
    <div class="transport-info">
      <button type="button" :aria-label="playing ? 'Pause preview' : 'Play preview'" @click="toggle">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path v-if="playing" d="M2 1h4v14H2zM10 1h4v14h-4z" />
          <path v-else d="M3 1 15 8 3 15z" />
        </svg>
      </button>
      <span>{{ timecode }}</span><span class="reel-label">Ridgeline &nbsp; / &nbsp; 0{{ current + 1 }}</span>
    </div>
    <div class="film">
      <div v-for="([id], i) in shots" :key="id" class="frames" :class="{ selected: i === current }">
        <div v-for="n in 6" :key="n">
          <img
            alt=""
            :src="withBase('/studio/' + id + '.webp')"
            :style="{ transform: 'scale(' + (1 + n * 0.04) + ')' }"
          />
        </div>
      </div>
      <div class="needle" :style="{ left: (frame / (length - 1)) * 100 + '%' }"></div>
      <input
        v-model.number="frame"
        type="range"
        aria-label="Scrub the Ridgeline preview"
        :aria-valuetext="timecode"
        min="0"
        :max="length - 1"
        @input="stop"
        @pointerdown="stop"
      />
    </div>
  </div>
</template>
