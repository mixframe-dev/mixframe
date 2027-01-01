<script setup lang="ts">
/** What is left of a row that is folded away. A click anywhere on it opens the row again. */
import { Icon } from '../components/builder';
import type { Mixframe } from '../sdk';
defineProps<{ sdk: Mixframe; row: string; label: string }>();
defineEmits<{ open: [] }>();
/** Whether a control in the bar was meant. What was clicked may be gone by now, so go by the way the click took. */
const inside = (e: Event): boolean =>
  e
    .composedPath()
    .some((x) => x instanceof HTMLElement && x !== e.currentTarget && x.matches('button, input, .timecode'));
</script>
<template>
  <header class="rowbar" :data-bar="row" @click="inside($event) || $emit('open')">
    <button
      type="button"
      class="button plain bare"
      aria-expanded="false"
      :aria-label="sdk.i18n.translate(`Show the ${row}`)"
      :title="sdk.i18n.translate(`Show the ${row}`)"
      @click="$emit('open')"
    >
      <Icon name="chevron" :sdk="sdk" />
    </button>
    <b>{{ label }}</b><span class="with"><slot /></span>
  </header>
</template>
