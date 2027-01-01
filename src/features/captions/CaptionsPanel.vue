<script setup lang="ts">
/** Everything about captions in one place: getting them, reading them along with the video, and how they look. */
import { computed, ref, watch } from 'vue';
import { CAPTION_MOTIONS, type CaptionStyle } from '../../scene/captions/captions';
import { cssColor, Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const K = sdk.edits.captions;
const B = sdk.engine.block;
const ev = sdk.engine.runtime.evaluator;
const t = (s: string): string => sdk.i18n.translate(s);
const busy = ref<string | null>(null);
const list = ref<HTMLElement>();
const query = ref('');
const tracks = computed(() => {
  sdk.watchDocument();
  return K.tracks();
});
const track = computed(() => {
  sdk.watchDocument();
  return K.current();
});
const rows = computed(() => {
  sdk.watchDocument();
  return track.value === null
    ? []
    : K.list(track.value).map((id) => ({
        id,
        start: ev.start(id),
        end: ev.end(id),
        text: B.getString(id, 'text/text'),
      }));
});
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q ? rows.value.filter((r) => r.text.toLowerCase().includes(q)) : rows.value;
});
const now = computed(() => {
  const c = sdk.clock.value;
  return rows.value.find((r) => c >= r.start - 1e-3 && c < r.end - 1e-3)?.id ?? null;
});
const styleNow = computed(() => {
  sdk.watchDocument();
  return track.value === null ? null : K.styleOf(track.value);
});
const S = sdk.edits.spoken;
const L = sdk.listening;
const linked = computed(() => {
  sdk.watchDocument();
  return S.isLinked(track.value);
});
const hidden = computed(() => {
  sdk.watchDocument();
  return linked.value && !B.isVisible(track.value!);
});
const missing = computed(() => {
  sdk.watchDocument();
  return linked.value ? S.unheard().length : 0;
});
const motion = computed(() => {
  sdk.watchDocument();
  return track.value === null ? 'look' : K.motionOf(track.value);
});
const hearing = computed(() => {
  const u = L.state.now;
  const f = u === null ? undefined : L.state.files[u];
  return f ? { text: f.message ?? 'Listening', progress: f.progress } : null;
});
const speech = computed(() => {
  sdk.watchDocument();
  return sdk.providers.list('speech-to-text').length > 0;
});
const hasSound = computed(() => {
  sdk.watchDocument();
  const p = sdk.edits.page();
  return p !== null && B.getDuration(p) > 0;
});
/** Once the list shows the change. */
const later = (f: () => void): void => void setTimeout(f);
const step = (): void => sdk.engine.editor.addUndoStep();
function act(f: () => unknown): void {
  try {
    f();
    step();
  } catch (e) {
    report(sdk, e);
  }
}
const clock = (s: number): string => {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, '0')}`;
};

async function follow(): Promise<void> {
  try {
    S.show(true);
    step();
    if (L.missing().length) {
      await L.hear();
    }
    if (!S.placed().length) {
      sdk.ui.showNotification({ type: 'info', message: 'No speech was found' });
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      report(sdk, e);
    }
  }
}
async function again(): Promise<void> {
  try {
    for (const u of S.sources()) {
      S.put(u, null);
    }
    await L.hear(S.sources());
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      report(sdk, e);
    }
  }
}
watch(
  () => sdk.ui.getGlobalStateValue<number | null>('nle.captions.focus', null),
  (id) => {
    if (id === null) {
      return;
    }
    sdk.ui.setGlobalStateValue('nle.captions.focus', null);
    setTimeout(() => {
      field(id)?.scrollIntoView({ block: 'center' });
      field(id)?.focus();
    }, 60);
  },
  { immediate: true },
);
let abort: AbortController | null = null;
async function listen(): Promise<void> {
  abort = new AbortController();
  busy.value = t('Listening…');
  try {
    const old = track.value;
    const style = styleNow.value ?? undefined;
    const made = await sdk.generator.caption({ style, signal: abort.signal });
    if (old !== null && B.isValid(old)) {
      for (const id of K.list(old)) {
        B.destroy(id);
      }
      B.destroy(old);
    }
    sdk.engine.store.select([]);
    step();
    void made;
  } catch (e) {
    if (!abort.signal.aborted) {
      report(sdk, e);
    }
  } finally {
    busy.value = null;
  }
}
async function load(): Promise<void> {
  try {
    const text = await sdk.utils.loadFile({ accept: '.srt,.vtt', returnType: 'text' });
    const n = K.add(K.parse(text as string)).clips.length;
    step();
    sdk.ui.showNotification({ type: 'success', message: `${n} captions added` });
  } catch (e) {
    report(sdk, e);
  }
}
async function save(format: 'srt' | 'vtt'): Promise<void> {
  try {
    const f = await B.exportCaptions(track.value!, {
      mimeType: format === 'vtt' ? 'text/vtt' : 'application/x-subrip',
      words: true,
    });
    const scene = sdk.engine.scene.get();
    await sdk.utils.downloadFile(
      f,
      f.type as never,
      `${(scene !== null && B.getName(scene)) || 'captions'}.${format}`,
    );
  } catch (e) {
    report(sdk, e);
  }
}
function insert(): void {
  act(() => {
    const id = K.insert(sdk.edits.now());
    sdk.engine.store.select([id]);
    later(() => field(id)?.select());
  });
}
const field = (id: number): HTMLTextAreaElement | null =>
  list.value?.querySelector<HTMLTextAreaElement>(`[data-caption="${id}"] textarea`) ?? null;
function go(r: { id: number; start: number; end: number }): void {
  const p = sdk.edits.page()!;
  const c = sdk.edits.now();
  sdk.engine.store.select([r.id]);
  if (!B.isPlaying(p) && !(c >= r.start && c < r.end)) {
    B.setPlaybackTime(p, r.start + 0.001);
  }
}
let dirty = false;
function type(id: number, e: Event): void {
  dirty = true;
  try {
    K.text(id, (e.target as HTMLTextAreaElement).value);
  } catch (x) {
    report(sdk, x);
  }
}
const settle = (): void => {
  if (dirty) {
    dirty = false;
    step();
  }
};
function key(e: KeyboardEvent, i: number): void {
  e.stopPropagation();
  const el = e.target as HTMLTextAreaElement;
  const r = shown.value[i]!;
  const caret = el.selectionStart;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    settle();
    act(() => {
      const id = K.split(r.id, { letter: caret });
      later(() => {
        const f = field(id);
        f?.focus();
        f?.setSelectionRange(0, 0);
      });
    });
  } else if (e.key === 'Backspace' && caret === 0 && el.selectionEnd === 0 && i > 0) {
    e.preventDefault();
    settle();
    const before = shown.value[i - 1]!;
    act(() => {
      K.merge(r.id);
      later(() => {
        const f = field(before.id);
        f?.focus();
        f?.setSelectionRange(before.text.length, before.text.length);
      });
    });
  } else if (e.key === 'ArrowDown' && caret === el.value.length) {
    e.preventDefault();
    const n = shown.value[i + 1];
    if (n) {
      field(n.id)?.focus();
    }
  } else if (e.key === 'ArrowUp' && caret === 0) {
    e.preventDefault();
    const n = shown.value[i - 1];
    if (n) {
      field(n.id)?.focus();
    }
  } else if (e.key === 'Escape') {
    el.blur();
  }
}
function time(r: { id: number; start: number; end: number }, edge: 'start' | 'end', e: Event): void {
  const el = e.target as HTMLInputElement;
  const p = el.value.replace(',', '.').split(':').map(Number);
  const v = p.reduce((s, x) => s * 60 + x, 0);
  if (Number.isFinite(v)) {
    act(() => K.retime(r.id, edge === 'start' ? v : r.start, edge === 'end' ? v : r.end));
  }
  el.value = clock(edge === 'start' ? ev.start(r.id) : ev.end(r.id));
}
const remove = (id: number): void =>
  act(() => {
    if (linked.value) {
      S.remove(id);
      return;
    }
    B.destroy(id);
    sdk.edits.tidy();
  });
// The caption being spoken stays in view while the video plays.
watch(now, (id) => {
  const p = sdk.edits.page();
  if (id === null || p === null || !B.isPlaying(p)) {
    return;
  }
  list.value
    ?.querySelector(`[data-caption="${id}"]`)
    ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

const LENGTHS = [
  ['Long', { letters: 42 }],
  ['Medium', { words: 5, letters: 28 }],
  ['Short', { words: 3, letters: 20 }],
  ['One word', { words: 1 }],
] as const;
const SPOTS = [
  ['top', 'Top', { x: 0.5, y: 0.1, hold: 0 }],
  ['middle', 'Middle', { x: 0.5, y: 0.5, hold: 0.5 }],
  ['bottom', 'Bottom', { x: 0.5, y: 0.9, hold: 1 }],
] as const;
const spot = computed(() => {
  sdk.watchDocument();
  return track.value === null ? null : K.place(track.value);
});
/** The look as a small sample, its middle word being spoken. */
function sample(s: CaptionStyle): { box: Record<string, string>; word: Record<string, string> } {
  const v = s.values;
  const on = (k: string): boolean => v[k] === true;
  const c = (k: string): string => cssColor(v[k] as never);
  const mode = v['text/highlight/mode'];
  return {
    box: {
      fontFamily: (v['text/typeface'] as { name: string }).name,
      fontWeight:
        (
          { normal: '400', semiBold: '600', bold: '700', extraBold: '800', heavy: '900' } as Record<
            string,
            string
          >
        )[v['text/fontWeight'] as string] ?? '600',
      fontStyle: (v['text/fontStyle'] as string) ?? 'normal',
      textTransform: v['text/case'] === 'Uppercase' ? 'uppercase' : 'none',
      color: cssColor(s.color),
      ...(on('backgroundColor/enabled')
        ? { background: c('backgroundColor/color'), borderRadius: '4px', padding: '1px 6px' }
        : {}),
      ...(on('stroke/enabled')
        ? { WebkitTextStroke: `2.5px ${c('stroke/color')}`, paintOrder: 'stroke fill' }
        : {}),
      ...(on('dropShadow/enabled') ? { textShadow: `0 1px 5px ${c('dropShadow/color')}` } : {}),
    },
    word:
      mode && mode !== 'None'
        ? {
            color: c('text/highlight/color'),
            ...(on('text/highlight/box')
              ? { background: c('text/highlight/boxColor'), borderRadius: '3px', padding: '0 3px' }
              : {}),
          }
        : {},
  };
}
const narrate = (): void => {
  const p = sdk.dialogue.speakers[0]!;
  // eslint-disable-next-line vue/no-mutating-props
  sdk.dialogue.state.voices = {
    type: 'text-to-speech',
    provider: p.id,
    pick: (voice) =>
      void sdk.dialogue.narrate({ voice, provider: p.id, track: track.value! }).catch((e) => report(sdk, e)),
  };
};
</script>
<template>
  <div class="captions-panel">
    <div v-if="busy" class="listening" role="status">
      <span class="spinner" />{{ busy
      }}<button
        type="button"
        class="button plain"
        @click="
          abort?.abort();
          busy = null;
        "
      >
        {{ t('Cancel') }}
      </button>
    </div>
    <div v-else-if="track === null" class="caption-start">
      <p>{{ t('Show what is being said, word by word.') }}</p>
      <label v-if="L.models.length > 1" class="model"
        >{{ t('Model')
        }}<select
          data-id="transcriber"
          :value="L.model?.id"
          @change="L.use(($event.target as HTMLSelectElement).value)"
          @keydown.stop
        >
          <option v-for="m in L.models" :key="m.id" :value="m.id">{{ m.label ?? m.id }}</option>
        </select></label
      >
      <button
        v-if="speech"
        type="button"
        class="button accent large"
        data-id="listen"
        :disabled="!hasSound"
        @click="follow"
      >
        <Icon name="spark" :sdk="sdk" />{{ t('Caption automatically') }}
      </button>
      <small v-if="speech && !hasSound">{{ t('Add something with speech first') }}</small>
      <button type="button" class="button regular large" data-id="captions" @click="load">
        <Icon name="upload" :sdk="sdk" />{{ t('Open a subtitle file') }}
      </button>
      <button
        v-if="!speech && sdk.connections.covers('transcription')"
        type="button"
        class="button accent large"
        data-id="connect"
        @click="sdk.connections.show()"
      >
        <Icon name="spark" :sdk="sdk" />{{ t('Connect a model for automatic captions') }}
      </button>
      <button type="button" class="button plain" data-id="write" @click="insert">
        {{ t('Write them yourself') }}
      </button>
    </div>
    <template v-else>
      <label v-if="linked" class="check caption-show"
        ><input
          type="checkbox"
          data-id="caption-shown"
          :checked="!hidden"
          @change="act(() => S.show(hidden))"
        /><span>{{ t('Show captions on this sequence') }}</span></label
      >
      <div v-if="linked && hearing" class="hearing" role="status">
        <span class="spinner" />{{ t(hearing.text)
        }}<template v-if="hearing.progress">&nbsp;{{ Math.round(hearing.progress * 100) }}%</template
        ><i :style="{ width: `${(hearing.progress ?? 0) * 100}%` }" />
      </div>
      <p v-else-if="linked && missing && speech" class="note">
        {{ t('Some clips have not been listened to yet.') }}
        <button type="button" class="button plain" data-id="hear" @click="follow">
          {{ t('Listen now') }}
        </button>
      </p>
      <div class="caption-styles" role="radiogroup" :aria-label="t('Style')">
        <button
          v-for="s in (void sdk.tick.value, K.styles())"
          :key="s.id"
          type="button"
          role="radio"
          :aria-checked="styleNow === s.id"
          :data-style="s.id"
          :title="t(s.label)"
          @click="act(() => K.style(s.id, track))"
        >
          <span :style="sample(s).box">Say <b :style="sample(s).word">it</b></span
          ><small>{{ t(s.label) }}</small>
        </button>
      </div>
      <div class="caption-tools">
        <label
          >{{ t('Length')
          }}<select
            :value="''"
            data-id="length"
            @change="
              act(() => K.regroup(track!, LENGTHS[Number(($event.target as HTMLSelectElement).value)]![1]));
              ($event.target as HTMLSelectElement).value = '';
            "
            @keydown.stop
          >
            <option value="" disabled>{{ t('Choose…') }}</option>
            <option v-for="([l], i) in LENGTHS" :key="l" :value="i">{{ t(l) }}</option>
          </select></label
        >
        <label
          >{{ t('Place')
          }}<select
            :value="SPOTS.find(([, , s]) => spot && s.y === spot.y && s.x === spot.x)?.[0] ?? ''"
            data-id="place"
            @change="
              act(() =>
                K.place(track!, {
                  ...SPOTS.find(([id]) => id === ($event.target as HTMLSelectElement).value)![2],
                }),
              )
            "
            @keydown.stop
          >
            <option value="" disabled>{{ t('Your own') }}</option>
            <option v-for="[id, l] in SPOTS" :key="id" :value="id">{{ t(l) }}</option>
          </select></label
        >
        <label
          >{{ t('Animation')
          }}<select
            :value="motion"
            data-id="motion"
            @change="act(() => K.animate(($event.target as HTMLSelectElement).value, track))"
            @keydown.stop
          >
            <option v-for="m in CAPTION_MOTIONS" :key="m.id" :value="m.id">{{ t(m.label) }}</option>
          </select></label
        >
      </div>
      <input
        v-if="rows.length > 8"
        v-model="query"
        class="search"
        type="search"
        :placeholder="t('Search')"
        :aria-label="t('Search')"
        @keydown.stop
      />
      <ol ref="list" class="caption-list">
        <li
          v-for="(r, i) in shown"
          :key="r.id"
          :data-caption="r.id"
          :class="{ now: now === r.id, picked: (void sdk.tick.value, B.isSelected(r.id)) }"
          @pointerdown="go(r)"
        >
          <div class="when">
            <input
              type="text"
              :value="clock(r.start)"
              :aria-label="t('Start')"
              :readonly="linked"
              inputmode="decimal"
              @change="time(r, 'start', $event)"
              @keydown.stop
            /><input
              type="text"
              :value="clock(r.end)"
              :aria-label="t('End')"
              :readonly="linked"
              inputmode="decimal"
              @change="time(r, 'end', $event)"
              @keydown.stop
            />
          </div>
          <div class="grow" :data-text="r.text + ' '">
            <textarea
              rows="1"
              :value="r.text"
              :aria-label="t('Caption')"
              spellcheck="true"
              @focus="go(r)"
              @input="type(r.id, $event)"
              @blur="settle"
              @keydown="key($event, i)"
            />
          </div>
          <button
            type="button"
            class="button plain bare"
            :aria-label="t('Delete')"
            @click.stop="remove(r.id)"
            @pointerdown.stop
          >
            <Icon name="trash" :sdk="sdk" />
          </button>
        </li>
      </ol>
      <p class="note">
        {{
          t(
            linked
              ? 'These follow the sound. A corrected word is corrected wherever its clip is used. Enter splits a caption, Backspace at its start joins it to the one before.'
              : 'Enter splits a caption. Backspace at its start joins it to the one before.',
          )
        }}
      </p>
      <footer>
        <button
          v-if="linked"
          type="button"
          class="button plain"
          data-id="unlink"
          :title="t('Turn these into ordinary captions, timed by hand')"
          @click="act(() => S.unlink(track!))"
        >
          {{ t('Unlink') }}</button><button
          v-else
          type="button"
          class="button regular"
          data-id="insert"
          @click="insert"
        >
          <Icon name="plus" :sdk="sdk" />{{ t('Caption') }}</button
        ><button
          v-if="sdk.dialogue.speakers.length"
          type="button"
          class="button plain bare"
          data-id="narrate"
          :title="t('Read them out loud')"
          :aria-label="t('Read them out loud')"
          @click="narrate"
        >
          <Icon name="audio" :sdk="sdk" /></button
        ><button
          v-if="speech"
          type="button"
          class="button plain bare"
          data-id="listen"
          :title="t('Caption again from the sound')"
          :aria-label="t('Caption again from the sound')"
          @click="linked ? again() : listen()"
        >
          <Icon name="spark" :sdk="sdk" /></button
        ><span class="spacer" /><button
          type="button"
          class="button plain"
          data-id="srt"
          :title="t('Save as SubRip')"
          @click="save('srt')"
        >
          .srt</button
        ><button
          type="button"
          class="button plain"
          data-id="vtt"
          :title="t('Save as WebVTT, with word times')"
          @click="save('vtt')"
        >
          .vtt
        </button>
      </footer>
      <p v-if="tracks.length > 1" class="note">
        {{ t('Select a caption on another track to edit that track.') }}
      </p>
    </template>
  </div>
</template>
