<script setup lang="ts">
/** The keyboard shortcut editor: pick a set, change any key, see what it replaces. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Icon } from '../../editor/components/builder';
import Keyboard from './Keyboard.vue';
import { chordsOf, isMac, type KeyId, type KeyPreset, showKeys, taken } from '../../editor/state/keymap';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const { shortcuts } = sdk;
const map = shortcuts.keymap;
const query = ref('');
const pressed = ref<string | null>(null);
const listening = ref<{ id: KeyId; index: number } | 'find' | null>(null);
const note = ref<{ text: string; bad?: boolean } | null>(null);
const box = ref<HTMLElement>();
const rows = computed(() => {
  sdk.watchDocument();
  return sdk.shortcuts.keymap.set.groups
    .map(([title, list]) => ({
      title,
      items: (list as readonly (readonly [KeyId, string])[])
        .map(([id, name]) => ({ id, name, keys: map.keys(id), changed: map.changed(id) }))
        .filter((r) =>
          pressed.value
            ? r.keys.includes(pressed.value)
            : `${t(r.name)} ${r.keys.map((k) => showKeys(k)).join(' ')}`
                .toLowerCase()
                .includes(query.value.toLowerCase()),
        ),
    }))
    .filter((g) => g.items.length);
});
const preset = computed(() => {
  sdk.watchDocument();
  return map.preset;
});
const changed = computed(() => {
  sdk.watchDocument();
  return Object.keys(map.own).some((id) => map.changed(id as KeyId));
});
// --- the drawn keyboard ---
const drawn = computed({
  get: () =>
    sdk.ui.getGlobalStateValue<boolean>(
      'nle.keys.drawn',
      !sdk.ui.model.phone && (sdk.root?.clientWidth ?? 0) >= 860,
    ),
  set: (v) => sdk.ui.setGlobalStateValue('nle.keys.drawn', v),
});
/** Held on the real keyboard, or clicked on the drawn one. */
const held = ref<string[]>([]);
const stuck = ref<string[]>([]);
const mods = computed(() => new Set([...stuck.value, ...held.value]));
const cap = ref<string | null>(null);
const command = ref<KeyId | null>(null);
const flags = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): void => {
  const now = [e.altKey && 'alt', e.ctrlKey && 'ctrl', e.metaKey && 'meta', e.shiftKey && 'shift'].filter(
    Boolean,
  ) as string[];
  if (now.join() !== held.value.join()) {
    held.value = now;
  }
};
const stick = (m: string): void => {
  stuck.value = stuck.value.includes(m) ? stuck.value.filter((x) => x !== m) : [...stuck.value, m];
};
const written = (list: Iterable<string>, key: string): string =>
  [...[...new Set(list)].sort(), key].join('+');
const COMBOS = isMac
  ? [
      [],
      ['shift'],
      ['meta'],
      ['alt'],
      ['ctrl'],
      ['meta', 'shift'],
      ['alt', 'shift'],
      ['ctrl', 'shift'],
      ['alt', 'meta'],
      ['ctrl', 'meta'],
      ['alt', 'meta', 'shift'],
    ]
  : [
      [],
      ['shift'],
      ['ctrl'],
      ['alt'],
      ['ctrl', 'shift'],
      ['alt', 'shift'],
      ['alt', 'ctrl'],
      ['alt', 'ctrl', 'shift'],
    ];
/** Everything the picked key does. */
const uses = computed(() => {
  sdk.watchDocument();
  return cap.value === null
    ? []
    : COMBOS.map((m) => {
        const chord = written(m, cap.value!);
        return { mods: m, chord, id: map.find(chord) };
      });
});
const wants = computed(
  () =>
    new Set<string>([
      ...(command.value ? [command.value] : []),
      ...(query.value.trim() ? rows.value.flatMap((g) => g.items.map((i) => i.id)) : []),
    ]),
);
function give(id: KeyId, chord: string, from?: string): void {
  const keys = map.keys(id).filter((k) => k !== from && k !== chord);
  const lost = shortcuts.bind(id, [...keys, chord]);
  note.value = taken(chord)
    ? {
        text: `${showKeys(chord)}: ${t('most browsers keep this key for themselves, so it may never reach the editor')}`,
        bad: true,
      }
    : {
        text: `${showKeys(chord)}: ${t(sdk.shortcuts.keymap.nameOf(id))}${lost.length ? `. ${t('It was')} ${lost.map((x) => t(sdk.shortcuts.keymap.nameOf(x))).join(', ')}` : ''}`,
      };
}
/** Carry a command to a key, or a key's command to another key. Off the keyboard, it comes off the key. */
const carried = ref<{ id: KeyId; x: number; y: number; from: string | null; over: string | null } | null>(
  null,
);
const aimed = computed(() => {
  const o = carried.value?.over;
  return o ? o.split('+').pop() || '+' : null;
});
function lift(e: PointerEvent, id: KeyId, key: string | null): void {
  if (e.button !== 0 || listening.value) {
    return;
  }
  const el = e.currentTarget as HTMLElement;
  const root = el.getRootNode() as ShadowRoot;
  const from = key === null ? null : written(mods.value, key);
  let on = false;
  const at = (n: PointerEvent | { clientX: number; clientY: number }): void => {
    const hit = root
      .elementsFromPoint(n.clientX, n.clientY)
      .map((x) => (x as HTMLElement).closest<HTMLElement>('[data-cap], [data-chord]'))
      .find(Boolean);
    const frame = root.querySelector('.editor')!.getBoundingClientRect();
    carried.value = {
      id,
      from,
      x: n.clientX - frame.left,
      y: n.clientY - frame.top,
      over:
        hit?.dataset.chord ??
        (hit?.dataset.cap && !(hit as HTMLButtonElement).disabled
          ? written(mods.value, hit.dataset.cap)
          : null),
    };
  };
  let last: { clientX: number; clientY: number } = e;
  const move = (n: PointerEvent): void => {
    if (!on && Math.hypot(n.clientX - e.clientX, n.clientY - e.clientY) < 5) {
      return;
    }
    on = true;
    last = n;
    flags(n);
    at(n);
  };
  // Modifiers can change on the way.
  const again = (k: KeyboardEvent): void => {
    flags(k);
    if (on) {
      at(last);
    }
    if (k.key === 'Escape') {
      k.preventDefault();
      k.stopPropagation();
      on = false;
      carried.value = null;
      el.releasePointerCapture(e.pointerId);
    }
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  addEventListener('keydown', again, true);
  addEventListener('keyup', again, true);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      removeEventListener('keydown', again, true);
      removeEventListener('keyup', again, true);
      const c = carried.value;
      carried.value = null;
      if (!on || !c) {
        return;
      }
      const still = (x: Event): void => {
        x.stopPropagation();
        x.preventDefault();
      };
      el.addEventListener('click', still, true);
      setTimeout(() => el.removeEventListener('click', still, true), 0);
      if (c.over) {
        if (c.over !== c.from) {
          give(id, c.over, c.from ?? undefined);
        }
        cap.value = c.over.split('+').pop() || '+';
        command.value = id;
      } else if (
        c.from &&
        !root.elementsFromPoint(last.clientX, last.clientY).some((x) => x.closest('.keycaps'))
      ) {
        shortcuts.bind(
          id,
          map.keys(id).filter((k) => k !== c.from),
        );
        note.value = { text: `${t(sdk.shortcuts.keymap.nameOf(id))}: ${t('taken off')} ${showKeys(c.from)}` };
      }
    },
    { once: true },
  );
}
const close = (): void => {
  sdk.ui.setGlobalStateValue('nle.keys', false);
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus();
};
function choose(e: Event): void {
  shortcuts.setPreset((e.target as HTMLSelectElement).value as KeyPreset);
  note.value = null;
}
function listen(id: KeyId, index: number): void {
  listening.value = { id, index };
  note.value = null;
  box.value?.focus();
}
function remove(id: KeyId, index: number): void {
  shortcuts.bind(
    id,
    map.keys(id).filter((_, i) => i !== index),
  );
}
function key(e: KeyboardEvent): void {
  const l = listening.value;
  if (!l) {
    e.stopPropagation();
    flags(e);
    if (e.key === 'Escape') {
      close();
      return;
    }
    // Pressing a real key shows it on the drawn one.
    if (
      drawn.value &&
      !/^(INPUT|SELECT)$/.test((e.target as HTMLElement).tagName) &&
      !['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key) &&
      !(e.key === 'Enter' && (e.target as HTMLElement).tagName === 'BUTTON')
    ) {
      e.preventDefault();
      const all = chordsOf(e);
      cap.value = all[all.length - 1]!.split('+').pop() || '+';
      const id = all.map((c) => map.find(c)).find(Boolean);
      if (id) {
        command.value = id;
      }
    }
    return;
  }
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) {
    e.stopPropagation();
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const all = chordsOf(e);
  const chord = all[all.length - 1]!;
  if (l === 'find') {
    pressed.value = all.find((c) => map.find(c)) ?? chord;
    query.value = '';
    listening.value = null;
    return;
  }
  listening.value = null;
  const keys = [...map.keys(l.id)];
  keys[l.index] = chord;
  const lost = shortcuts.bind(l.id, keys);
  note.value = taken(chord)
    ? {
        text: `${showKeys(chord)}: ${t('most browsers keep this key for themselves, so it may never reach the editor')}`,
        bad: true,
      }
    : lost.length
      ? {
          text: `${showKeys(chord)} ${t('was')} ${lost.map((x) => t(sdk.shortcuts.keymap.nameOf(x))).join(', ')}`,
        }
      : null;
}
const quiet = (): void => {
  held.value = [];
};
onMounted(() => {
  addEventListener('blur', quiet);
  box.value?.focus();
  shortcuts.setEnabled(false);
});
onBeforeUnmount(() => {
  removeEventListener('blur', quiet);
  shortcuts.setEnabled(true);
});
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <div
      ref="box"
      class="dialog keyboard"
      :class="{ drawn }"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Keyboard shortcuts')"
      tabindex="-1"
      @keydown="key"
      @keyup="flags"
    >
      <header>
        <h2>{{ t('Keyboard shortcuts') }}</h2>
        <div v-if="!sdk.ui.model.phone" class="switch" role="tablist">
          <button
            type="button"
            role="tab"
            :aria-selected="drawn"
            data-id="view-keyboard"
            @click="drawn = true"
          >
            {{ t('Keyboard') }}</button><button
            type="button"
            role="tab"
            :aria-selected="!drawn"
            data-id="view-list"
            @click="drawn = false"
          >
            {{ t('List') }}
          </button>
        </div>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <div class="bar">
        <select :value="preset" :aria-label="t('Key set')" data-id="preset" @change="choose">
          <option v-for="p in sdk.shortcuts.keymap.set.presets" :key="p.id" :value="p.id">
            {{ p.label }}
          </option>
        </select>
        <input
          v-if="!pressed"
          v-model="query"
          type="search"
          :placeholder="t('Find a command')"
          :aria-label="t('Find a command')"
        />
        <button v-else type="button" class="button regular found" data-id="clear" @click="pressed = null">
          <kbd>{{ showKeys(pressed) }}</kbd><Icon name="close" :sdk="sdk" />
        </button>
        <button
          type="button"
          class="button regular"
          data-id="find"
          :class="{ active: listening === 'find' }"
          @click="
            listening = 'find';
            box?.focus();
          "
        >
          {{ t(listening === 'find' ? 'Press a key…' : 'Find by key') }}
        </button>
      </div>
      <template v-if="drawn">
        <Keyboard :sdk :mods :picked="cap" :aimed :wants @mod="stick" @pick="cap = $event" @lift="lift" />
        <p class="legend">
          <span v-for="([title], i) in sdk.shortcuts.keymap.set.groups" :key="title" :class="`g${i}`">{{
            t(title)
          }}</span>
        </p>
      </template>
      <div class="lists">
        <div class="scroll">
          <section v-for="g in rows" :key="g.title">
            <h3>{{ t(g.title) }}</h3>
            <div
              v-for="r in g.items"
              :key="r.id"
              class="line"
              :class="{ on: drawn && command === r.id }"
              :data-key="r.id"
            >
              <span
                :class="[`g${sdk.shortcuts.keymap.groupOf(r.id)}`, { grab: drawn }]"
                :title="drawn ? t('Drag it onto a key') : undefined"
                @click="command = r.id"
                @pointerdown="drawn && lift($event, r.id, null)"
                >{{ t(r.name) }}</span
              >
              <span class="chords">
                <template v-for="(k, i) in r.keys" :key="k"
                  ><button
                    v-if="typeof listening === 'object' && listening?.id === r.id && listening.index === i"
                    type="button"
                    class="chord active"
                  >
                    {{ t('Press a key…') }}</button
                  ><span
                    v-else
                    class="chord"
                    :class="{ bad: taken(k) }"
                    :title="taken(k) ? t('Most browsers keep this key for themselves') : undefined"
                    ><button type="button" :title="t('Click to change')" @click="listen(r.id, i)">
                      {{ showKeys(k) }}</button
                    ><button type="button" class="off" :aria-label="t('Remove')" @click="remove(r.id, i)">
                      <Icon name="close" :sdk="sdk" /></button></span
                ></template>
                <button
                  v-if="
                    typeof listening === 'object' &&
                    listening?.id === r.id &&
                    listening.index === r.keys.length
                  "
                  type="button"
                  class="chord active"
                >
                  {{ t('Press a key…') }}</button><button
                  v-else
                  type="button"
                  class="plus"
                  :title="t('Add a key')"
                  :aria-label="`${t('Add a key')}: ${t(r.name)}`"
                  @click="listen(r.id, r.keys.length)"
                >
                  <Icon name="plus" :sdk="sdk" />
                </button>
                <button
                  v-if="r.changed"
                  type="button"
                  class="back"
                  :title="t('Back to the set’s own key')"
                  :aria-label="t('Back to the set’s own key')"
                  @click="shortcuts.reset(r.id)"
                >
                  <Icon name="undo" :sdk="sdk" />
                </button>
              </span>
            </div>
          </section>
          <p v-if="!rows.length" class="note">
            {{ t(pressed ? 'Nothing uses this key' : 'No command matches') }}
          </p>
        </div>
        <aside v-if="drawn" class="uses">
          <h3>{{ cap === null ? t('Key') : `${t('Key')}: ${showKeys(cap)}` }}</h3>
          <p v-if="cap === null" class="note">
            {{
              t(
                'Click a key to see everything it does. Drag commands from the list onto keys, with modifiers held or clicked. Drag a command off the keyboard to free its key.',
              )
            }}
          </p>
          <div
            v-for="u in uses"
            :key="u.chord"
            class="use"
            :class="{ now: written(mods, cap!) === u.chord, aimed: carried?.over === u.chord }"
            :data-chord="u.chord"
          >
            <kbd>{{ showKeys(u.chord) }}</kbd><span
              v-if="u.id"
              :class="`g${sdk.shortcuts.keymap.groupOf(u.id)}`"
              @click="command = u.id"
              >{{ t(sdk.shortcuts.keymap.nameOf(u.id)) }}</span
            ><em v-else>{{ t('Nothing') }}</em
            ><button
              v-if="u.id"
              type="button"
              class="off"
              :aria-label="t('Remove')"
              @click="
                shortcuts.bind(
                  u.id,
                  map.keys(u.id).filter((k) => k !== u.chord),
                )
              "
            >
              <Icon name="close" :sdk="sdk" />
            </button>
          </div>
        </aside>
      </div>
      <Teleport v-if="carried && box" :to="box.closest('.editor')!"
        ><div class="carried" :style="{ left: `${carried.x}px`, top: `${carried.y}px` }">
          <span>{{ t(sdk.shortcuts.keymap.nameOf(carried.id)) }}</span><small>{{
            carried.over
              ? showKeys(carried.over)
              : t(carried.from ? 'Let go to free the key' : 'Drop it on a key')
          }}</small>
        </div></Teleport
      >
      <footer>
        <p class="note" :class="{ error: note?.bad }" role="status">{{ note?.text ?? '' }}</p>
        <button
          type="button"
          class="button regular"
          data-id="reset"
          :disabled="!changed"
          @click="shortcuts.reset()"
        >
          {{ t('Reset all') }}</button><button type="button" class="button regular accent" @click="close">
          {{ t('Done') }}
        </button>
      </footer>
    </div>
  </div>
</template>
