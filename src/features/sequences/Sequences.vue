<script setup lang="ts">
/** The project's sequences as tabs over the timeline, and a list of all of them. Closing a tab keeps the sequence. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { Icon, report } from '../../editor/components/builder';
import { sequenceWindow } from './frame-formats';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui, edits: E } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const all = computed(() => {
  sdk.watchDocument();
  return E.sequences.list();
});
const closed = computed(() => ui.getGlobalStateValue<number[]>('nle.sequences.closed', []));
const tabs = computed(() => all.value.filter((s) => s.open || !closed.value.includes(s.id)));
const menu = ref<{ kind: 'all' | 'one'; id: number; x: number; y: number } | null>(null);
const editing = ref<number | null>(null);
const root = ref<HTMLElement>();
const box = ref<HTMLElement>();
const run = async (id: string, params = {}): Promise<unknown> => {
  menu.value = null;
  try {
    return await sdk.commands.run(id, params);
  } catch (e) {
    return report(sdk, e);
  }
};
const length = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function open(id: number): void {
  ui.setGlobalStateValue(
    'nle.sequences.closed',
    closed.value.filter((x) => x !== id),
  );
  void run('sequence.open', { sequence: id });
}
function close(id: number): void {
  const at = tabs.value.findIndex((s) => s.id === id);
  const next = tabs.value[at + 1] ?? tabs.value[at - 1];
  if (!next) {
    return;
  }
  if (tabs.value[at]!.open) {
    void run('sequence.open', { sequence: next.id });
  }
  ui.setGlobalStateValue('nle.sequences.closed', [...closed.value, id]);
}
async function rename(id: number): Promise<void> {
  menu.value = null;
  editing.value = id;
  await nextTick();
  const i = root.value?.querySelector<HTMLInputElement>('input');
  i?.focus();
  i?.select();
}
function named(e: Event): void {
  const id = editing.value;
  const name = (e.target as HTMLInputElement).value.trim();
  editing.value = null;
  if (id !== null && name && name !== E.sequences.name(id)) {
    void run('sequence.rename', { sequence: id, name });
  }
}
async function show(e: MouseEvent, kind: 'all' | 'one', id = -1): Promise<void> {
  e.preventDefault();
  e.stopPropagation();
  const host = root.value!.closest('.editor')!.getBoundingClientRect();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  menu.value = { kind, id, x: r.left - host.left, y: r.bottom - host.top + 4 };
  await nextTick();
  const b = box.value!;
  menu.value = {
    ...menu.value,
    x: Math.max(6, Math.min(menu.value.x, host.width - b.offsetWidth - 6)),
    y: r.top - host.top - b.offsetHeight - 4,
  };
  b.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
}
function remove(id: number): void {
  menu.value = null;
  const s = all.value.find((x) => x.id === id)!;
  if (!s.clips) {
    void run('sequence.delete', { sequence: id });
    return;
  }
  ui.showDialog({
    type: 'warning',
    content: {
      title: `${t('Delete')} “${s.name}”?`,
      message: t('Its clips go with it. The media stays in the library, and undo brings it back.'),
    },
    cancel: { label: 'Cancel', onClick: ({ id: d }: { id: string }) => ui.closeDialog(d) },
    actions: [
      {
        label: 'Delete',
        color: 'danger',
        onClick: ({ id: d }: { id: string }) => {
          ui.closeDialog(d);
          void run('sequence.delete', { sequence: id });
        },
      },
    ],
  } as never);
}
const away = (e: Event): void => {
  if (menu.value && !e.composedPath().includes(box.value!)) {
    menu.value = null;
  }
};
onMounted(() => window.addEventListener('pointerdown', away, true));
onBeforeUnmount(() => window.removeEventListener('pointerdown', away, true));
function key(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    menu.value = null;
    return;
  }
  const to = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!to) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const l = [...box.value!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  const i = l.indexOf((box.value!.getRootNode() as ShadowRoot).activeElement as HTMLElement);
  l[(i + to + l.length) % l.length]?.focus();
}
async function settings(id: number): Promise<void> {
  menu.value = null;
  if (!all.value.find((s) => s.id === id)?.open) {
    await run('sequence.open', { sequence: id });
  }
  sequenceWindow(sdk, 'edit');
}
let held: number | null = null;
function drop(to: number): void {
  if (held !== null && held !== to) {
    void run('sequence.move', { sequence: held, index: all.value.findIndex((s) => s.id === to) });
  }
  held = null;
}
</script>
<template>
  <div ref="root" class="sequences">
    <button
      type="button"
      class="every"
      :title="t('All sequences')"
      :aria-label="t('All sequences')"
      aria-haspopup="menu"
      @click="show($event, 'all')"
    >
      <Icon name="layer" :sdk="sdk" /><small>{{ all.length }}</small>
    </button>
    <div class="tabrow" role="tablist" :aria-label="t('Sequences')">
      <div
        v-for="s in tabs"
        :key="s.id"
        class="seq"
        :class="{ on: s.open }"
        :data-sequence="s.id"
        draggable="true"
        @dragstart="held = s.id"
        @dragover.prevent
        @drop.prevent.stop="drop(s.id)"
        @contextmenu="show($event, 'one', s.id)"
      >
        <input
          v-if="editing === s.id"
          type="text"
          :value="s.name"
          :aria-label="t('Name')"
          @keydown.stop="
            $event.key === 'Enter'
              ? ($event.target as HTMLElement).blur()
              : $event.key === 'Escape' && (editing = null)
          "
          @blur="named"
        />
        <button
          v-else
          type="button"
          role="tab"
          :aria-selected="s.open"
          :title="s.name"
          :data-about="`${s.main ? `${t('The main sequence')}. ` : ''}${length(s.duration)}, ${s.width} × ${s.height}. ${t('Double-click to rename')}`"
          @click="open(s.id)"
          @dblclick="rename(s.id)"
        >
          {{ s.name }}
        </button>
        <button
          v-if="s.open"
          type="button"
          class="more"
          :aria-label="t('What to do with this sequence')"
          :title="t('Rename, duplicate, delete')"
          @click="show($event, 'one', s.id)"
        >
          <Icon name="chevron" :sdk="sdk" />
        </button>
        <button
          v-else
          type="button"
          class="shut"
          :aria-label="`${t('Close')} ${s.name}`"
          :title="t('Close the tab. The sequence stays in the project')"
          @click="close(s.id)"
        >
          <Icon name="close" :sdk="sdk" />
        </button>
      </div>
    </div>
    <button
      type="button"
      class="new"
      :title="t('New sequence')"
      :aria-label="t('New sequence')"
      @click="
        menu = null;
        sequenceWindow(sdk, 'new');
      "
    >
      <Icon name="plus" :sdk="sdk" />
    </button>
    <Teleport v-if="menu" :to="root!.closest('.editor')!">
      <div
        ref="box"
        class="menu context sequence-menu"
        role="menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @keydown="key"
      >
        <template v-if="menu.kind === 'all'">
          <div v-for="s in all" :key="s.id" class="entry">
            <button
              type="button"
              role="menuitem"
              class="button plain left"
              :class="{ active: s.open }"
              @click="open(s.id)"
            >
              <span class="label">{{ s.name }}</span><kbd>{{ length(s.duration) }}</kbd></button
            ><button
              v-if="!s.open && s.clips"
              type="button"
              class="button plain bare"
              :title="t('Put a copy at the playhead, as one nested clip')"
              :aria-label="`${t('Add to this sequence')}: ${s.name}`"
              data-id="insert"
              @click="run('sequence.insert', { sequence: s.id })"
            >
              <Icon name="insert" :sdk="sdk" />
            </button>
          </div>
          <hr />
          <button
            type="button"
            role="menuitem"
            class="button plain left"
            @click="
              menu = null;
              sequenceWindow(sdk, 'new');
            "
          >
            <span class="label">{{ t('New sequence') }}</span>
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            role="menuitem"
            class="button plain left"
            data-id="duplicate"
            @click="run('sequence.duplicate', { sequence: menu.id })"
          >
            <span class="label">{{ t('Duplicate as a new version') }}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="button plain left"
            data-id="rename"
            @click="rename(menu.id)"
          >
            <span class="label">{{ t('Rename') }}</span>
          </button>
          <button
            v-if="ui.hasFeature('frameSize')"
            type="button"
            role="menuitem"
            class="button plain left"
            data-id="settings"
            @click="settings(menu!.id)"
          >
            <span class="label">{{ t('Sequence settings…') }}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="button plain left"
            data-id="main"
            :disabled="all[0]?.id === menu.id"
            @click="run('sequence.move', { sequence: menu.id, index: 0 })"
          >
            <span class="label">{{ t('Make it the main one') }}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="button plain left"
            data-id="close"
            :disabled="tabs.length < 2"
            @click="
              close(menu!.id);
              menu = null;
            "
          >
            <span class="label">{{ t('Close the tab') }}</span>
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            class="button plain left danger"
            data-id="delete"
            :disabled="all.length < 2"
            @click="remove(menu.id)"
          >
            <span class="label">{{ t('Delete') }}</span>
          </button>
        </template>
      </div>
    </Teleport>
  </div>
</template>
