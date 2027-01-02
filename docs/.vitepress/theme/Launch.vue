<script setup lang="ts">
import { withBase } from 'vitepress';
import { systems, SYSTEMS } from './downloads';
defineProps<{ editor?: 'video' | 'image' }>();
</script>
<template>
  <div class="acts">
    <a class="act main" :href="withBase(editor ? '/app/?app=' + editor : '/app/')" target="_self"
      >Launch {{ editor === 'video' ? 'Video Editor' : editor === 'image' ? 'Image Editor' : 'Mixframe' }}
      <span class="go" aria-hidden="true"></span
    ></a>
    <a v-if="systems.length" class="act" :href="withBase('/#download')"
      >Download{{
        systems.length === 1 ? ' for ' + SYSTEMS[systems[0]] : systems.includes('macos') ? ' for Mac' : ''
      }}
      ↓</a
    >
  </div>
</template>
