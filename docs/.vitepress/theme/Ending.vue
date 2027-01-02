<script setup lang="ts">
import { withBase } from 'vitepress';
import { downloads } from './downloads';

const SOURCE = 'https://github.com/mixframe-dev/mixframe';
const COLUMNS: [string, [string, string][]][] = [
  [
    'Product',
    [
      ['Open the app', '/app/'],
      ...(downloads.length ? ([['Download', '/#download']] as [string, string][]) : []),
      ['Video editing', '/video-editor/'],
      ['Image editing', '/image-editor/'],
    ],
  ],
  [
    'Developers',
    [
      ['SDK', '/sdk/'],
      ['Getting started', '/start'],
      ['AI models', '/models'],
      ['GitHub', SOURCE],
    ],
  ],
  [
    'About',
    [
      ['License', `${SOURCE}/blob/main/LICENSE`],
      ['Third-party notices', `${SOURCE}/blob/main/THIRD_PARTY_NOTICES.md`],
    ],
  ],
];
const to = (link: string): string => (link.startsWith('http') ? link : withBase(link));
</script>

<template>
  <footer class="ending">
    <div class="columns">
      <p class="brand"><img :src="withBase('/mark.svg')" alt="" width="28" height="28" />Mixframe</p>
      <nav v-for="[name, links] in COLUMNS" :key="name" :aria-label="name">
        <h2>{{ name }}</h2>
        <a
          v-for="[label, link] in links"
          :key="label"
          :href="to(link)"
          :target="link === '/app/' ? '_self' : undefined"
          >{{ label }}</a
        >
      </nav>
    </div>
    <p class="fine">
      © 2026 Mixframe. Footage from <i>Sprite Fright</i>, (CC) Blender Foundation,
      <a href="https://studio.blender.org/films/sprite-fright/">studio.blender.org</a>, used and adapted under
      <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
    </p>
  </footer>
</template>
