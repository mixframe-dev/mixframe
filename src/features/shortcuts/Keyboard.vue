<script setup lang="ts">
/** The keyboard, drawn: what every key does with the modifiers held, and a place to drop commands. */
import { computed } from 'vue';
import { isMac, type KeyId, taken } from '../../editor/state/keymap';
import type { Mixframe } from '../../editor/sdk';
const { sdk, mods, picked, aimed, wants } = defineProps<{
  sdk: Mixframe;
  /** Modifiers held or clicked. */
  mods: ReadonlySet<string>;
  picked: string | null;
  /** The key a command is being dragged over. */
  aimed: string | null;
  /** Commands to point out. */
  wants: ReadonlySet<string>;
}>();
defineEmits<{ mod: [string]; pick: [string]; lift: [PointerEvent, KeyId, string] }>();
const t = (s: string): string => sdk.i18n.translate(s);
const map = sdk.shortcuts.keymap;
interface Cap {
  key: string;
  label: string;
  /** In quarters of a normal key. */
  wide: number;
  mod?: boolean;
  gap?: boolean;
}
const caps = (keys: string): Cap[] =>
  keys.split(' ').map((key) => ({ key, label: key.toUpperCase(), wide: 4 }));
const one = (key: string, label: string, wide = 4): Cap => ({ key, label, wide });
const hold = (key: string, label: string, wide: number): Cap => ({ key, label, wide, mod: true });
const gap = (wide: number): Cap => ({ key: '', label: '', wide, gap: true });
const alt = hold('alt', isMac ? '⌥' : 'Alt', 5);
const ctrl = hold('ctrl', isMac ? '⌃' : 'Ctrl', 5);
const meta = hold('meta', isMac ? '⌘' : 'Win', 5);
const ROWS: Cap[][] = [
  [
    one('escape', 'Esc'),
    gap(4),
    ...caps('f1 f2 f3 f4'),
    gap(2),
    ...caps('f5 f6 f7 f8'),
    gap(2),
    ...caps('f9 f10 f11 f12'),
    gap(1),
    one('insert', 'Ins'),
    one('home', 'Home'),
    one('pageup', 'PgUp'),
  ],
  [
    ...caps('` 1 2 3 4 5 6 7 8 9 0 - ='),
    one('backspace', isMac ? '⌫' : 'Back', 8),
    gap(1),
    one('delete', 'Del'),
    one('end', 'End'),
    one('pagedown', 'PgDn'),
  ],
  [one('tab', 'Tab', 6), ...caps('q w e r t y u i o p [ ]'), one('\\', '\\', 6), gap(13)],
  [
    { ...one('capslock', 'Caps', 7), gap: false },
    ...caps("a s d f g h j k l ; '"),
    one('enter', isMac ? '↩' : 'Enter', 9),
    gap(13),
  ],
  [
    hold('shift', isMac ? '⇧' : 'Shift', 9),
    ...caps('z x c v b n m , . /'),
    hold('shift', isMac ? '⇧' : 'Shift', 11),
    gap(5),
    one('arrowup', '↑'),
    gap(4),
  ],
  [
    ...(isMac ? [ctrl, alt, meta] : [ctrl, meta, alt]),
    one('space', t('Space'), 25),
    ...(isMac ? [meta, alt, gap(5), ctrl] : [alt, meta, gap(5), ctrl]).filter((c) => !c.gap),
    gap(6),
    one('arrowleft', '←'),
    one('arrowdown', '↓'),
    one('arrowright', '→'),
  ],
];
const chord = (key: string): string => [...[...mods].sort(), key].join('+');
const board = computed(() => {
  sdk.watchDocument();
  return ROWS.map((r) =>
    r.map((c) => {
      const id = c.gap || c.mod || c.key === 'capslock' ? undefined : map.find(chord(c.key));
      return {
        ...c,
        id,
        name: id ? t(sdk.shortcuts.keymap.nameOf(id)) : '',
        kept: !c.gap && !c.mod && taken(chord(c.key)),
        more: !c.gap && !c.mod && !id && map.uses(c.key),
      };
    }),
  );
});
</script>
<template>
  <div class="keycaps" :aria-label="t('Keyboard')" role="group">
    <div v-for="(r, n) in board" :key="n" class="keyrow" :class="{ first: n === 0 }">
      <template v-for="(c, i) in r" :key="i"
        ><i v-if="c.gap" :style="{ '--w': c.wide }" />
        <button
          v-else-if="c.mod"
          type="button"
          class="keycap mod"
          :class="{ down: mods.has(c.key) }"
          :style="{ '--w': c.wide }"
          :aria-pressed="mods.has(c.key)"
          :data-mod="c.key"
          @click="$emit('mod', c.key)"
        >
          {{ c.label }}
        </button>
        <button
          v-else
          type="button"
          class="keycap"
          :class="[
            c.id && `g${sdk.shortcuts.keymap.groupOf(c.id)}`,
            {
              used: c.id,
              picked: picked === c.key,
              aimed: aimed === c.key,
              kept: c.kept,
              wanted: c.id && wants.has(c.id),
              more: c.more,
            },
          ]"
          :style="{ '--w': c.wide }"
          :data-cap="c.key"
          :disabled="c.key === 'capslock'"
          :title="c.kept ? t('Most browsers keep this key for themselves') : c.name || undefined"
          @click="$emit('pick', c.key)"
          @pointerdown="c.id && $emit('lift', $event, c.id, c.key)"
        >
          <b>{{ c.label }}</b><span>{{ c.name }}</span>
        </button>
      </template>
    </div>
  </div>
</template>
