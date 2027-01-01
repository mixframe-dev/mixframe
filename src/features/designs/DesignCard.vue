<script setup lang="ts">
/** A design in small, drawn from the same description that makes it. */
import type { Design, Layer } from './designs';
import { CSS_WEIGHT, FACES } from './faces';
import { STICKERS } from './stickers';

const { design } = defineProps<{ design: Design }>();
const x = (n: number): string => `${(n / design.width) * 100}%`;
const y = (n: number): string => `${(n / design.height) * 100}%`;
const em = (n: number): string => `${(n / design.width) * 100}cqw`;
const place = (l: Layer): Record<string, string | number> => ({
  left: x(l.x),
  top: y(l.y),
  width: x(l.w),
  ...(l.h === undefined ? {} : { height: y(l.h) }),
  ...(l.turn ? { transform: `rotate(${l.turn}deg)` } : {}),
});
const type = (l: Extract<Layer, { is: 'text' }>): Record<string, string | number> => ({
  color: l.color,
  fontFamily: `"${FACES[l.face].name}", sans-serif`,
  fontSize: em(l.size),
  fontWeight: CSS_WEIGHT[l.weight ?? 'normal']!,
  fontStyle: l.italic ? 'italic' : 'normal',
  lineHeight: l.line ?? 1.2,
  letterSpacing: `${l.spacing ?? 0}em`,
  textAlign: (l.align ?? 'Left').toLowerCase(),
});
const clip = (l: Extract<Layer, { is: 'photo' }>): Record<string, string> =>
  l.mask === 'circle'
    ? { borderRadius: '50%' }
    : l.mask
      ? {
          maskImage: `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'><path d='${STICKERS[l.mask][1]}'/></svg>`)}")`,
          maskSize: '100% 100%',
        }
      : { borderRadius: em(l.radius ?? 0) };
</script>

<template>
  <div
    class="design-card"
    :style="{ aspectRatio: `${design.width} / ${design.height}`, background: design.color }"
  >
    <template v-for="(l, i) in design.layers" :key="i">
      <span v-if="l.is === 'text'" class="words" :style="{ ...place(l), ...type(l) }">{{ l.text }}</span>
      <svg v-else-if="l.is === 'sticker'" viewBox="0 0 100 100" preserveAspectRatio="none" :style="place(l)">
        <path :d="STICKERS[l.sticker][1]" :fill="l.color" fill-rule="evenodd" />
      </svg>
      <span v-else-if="l.is === 'photo'" class="photo" :style="{ ...place(l), ...clip(l) }" />
      <span
        v-else
        :style="{
          ...place(l),
          background: l.color,
          borderRadius: l.is === 'ellipse' ? '50%' : em(l.radius ?? 0),
        }"
      />
    </template>
  </div>
</template>
