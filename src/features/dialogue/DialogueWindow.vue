<script setup lang="ts">
/** A new line in the voice of what is selected, or other words in it. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { choices } from '../../core/schema/fields';
import { Icon, report } from '../../editor/components/builder';
import type { Where } from './dialogue';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const D = sdk.dialogue;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const clips = D.state.open!.clips;
const can = { say: D.speakers.length > 0, edit: D.editors.length > 0 };
const mode = ref(can[D.state.open!.mode] ? D.state.open!.mode : can.say ? 'say' : 'edit');
const source = clips.map((c) => sdk.utils.generateBlockName(c));
const seconds = D.seconds(clips);
const clip = clips[0]!;
const part = D.part(clip)?.of ?? 'clip';
const whole = sdk.generator.mediaOf(clip);
const length = whole ? (whole.end ?? 0) - (whole.start ?? 0) : 0;
const list = computed(() => (mode.value === 'say' ? D.speakers : D.editors));
const chosen = ref('');
const provider = computed(() => list.value.find((p) => p.id === chosen.value) ?? list.value[0]!);
const schema = computed(() =>
  sdk.providers.inputs(mode.value === 'say' ? 'text-to-speech' : 'speech-edit', provider.value.id),
);
const text = ref('');
const voice = ref<string | null>(null);
const where = ref<Where>('playhead');
const directions = ref('');
const language = ref('');
const original = ref(D.words(clip));
const changed = ref(original.value);
const touched = ref(false);
const listening = ref(false);
const agreed = ref(D.allowed);
const stop = new AbortController();
const copies = computed(() => D.copiers.some((p) => p.id === provider.value.id));
// Without a way to copy, it is one of the model's own voices.
watch(
  [provider, mode],
  async () => {
    if (mode.value === 'say' && !copies.value && voice.value === null) {
      voice.value = (await sdk.voices.for(provider.value))[0]?.id ?? '';
    }
  },
  { immediate: true },
);
const called = ref('');
watch(
  [voice, provider],
  async () => {
    called.value =
      voice.value === null
        ? ''
        : ((await sdk.voices.for(provider.value)).find((v) => v.id === voice.value)?.name ?? voice.value);
  },
  { immediate: true },
);
watch(original, (v) => {
  if (!touched.value) {
    changed.value = v;
  }
});
const long = computed(
  () => mode.value === 'edit' && length > (provider.value.limits?.maxDuration ?? Infinity),
);
const short = computed(() => mode.value === 'say' && voice.value === null && seconds < 3);
const ok = computed(
  () =>
    (agreed.value || (mode.value === 'say' && voice.value !== null)) &&
    !long.value &&
    (mode.value === 'say'
      ? !!text.value.trim()
      : !!original.value.trim() && !!changed.value.trim() && original.value.trim() !== changed.value.trim()),
);
/** Words that are new, for the line that shows what will be spoken. */
const news = computed(() => {
  const clean = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  const a = original.value.split(/\s+/).filter(Boolean);
  const b = changed.value.split(/\s+/).filter(Boolean);
  const n = a.length;
  const m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i]![j] =
        clean(a[i]!) === clean(b[j]!) ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
    }
  }
  const out: { w: string; is: '' | 'new' | 'gone' }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && clean(a[i]!) === clean(b[j]!)) {
      out.push({ w: b[j]!, is: '' });
      i++;
      j++;
    } else if (j < m && (i >= n || L[i]![j + 1]! >= L[i + 1]![j]!)) {
      out.push({ w: b[j++]!, is: 'new' });
    } else {
      out.push({ w: a[i++]!, is: 'gone' });
    }
  }
  return out;
});
const close = (): void => {
  D.state.open = null;
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
};
const playing = computed(
  () =>
    sdk.voices.state.playing ===
    (mode.value === 'say' && voice.value !== null ? voice.value : `clips-${clips.join()}`),
);
const warmth = computed(() => {
  sdk.watchDocument();
  return sdk.providers.warmth(mode.value === 'say' ? 'text-to-speech' : 'speech-edit', provider.value.id);
});
const speakIt = async (): Promise<void> => {
  const v = (await sdk.voices.for(provider.value)).find((x) => x.id === voice.value);
  if (v) {
    await sdk.voices.play(v);
  }
};
async function listen(): Promise<void> {
  listening.value = true;
  try {
    original.value = await D.listen(clip, stop.signal);
  } catch (e) {
    report(sdk, e);
  } finally {
    listening.value = false;
  }
}
async function go(): Promise<void> {
  if (!ok.value) {
    return;
  }
  const m = mode.value;
  if (agreed.value) {
    D.allow();
  }
  if (!(await sdk.consent.download(m === 'say' ? 'text-to-speech' : 'speech-edit', provider.value))) {
    return;
  }
  close();
  try {
    if (m === 'say') {
      await D.say({
        text: text.value,
        clips,
        where: where.value,
        provider: provider.value.id,
        directions: directions.value,
        language: language.value,
        ...(voice.value !== null ? { voice: voice.value } : {}),
      });
    } else {
      await D.edit({
        clip,
        original: original.value,
        text: changed.value,
        provider: provider.value.id,
        language: language.value,
      });
    }
  } catch (e) {
    report(sdk, e);
  }
}
const other = (): void => {
  D.state.voices = {
    type: 'text-to-speech',
    provider: provider.value.id,
    value: voice.value ?? undefined,
    from: clips,
    pick: (id) => {
      voice.value = id;
    },
  };
};
const focus = (): void =>
  void nextTick(() =>
    root.value
      ?.querySelector<HTMLElement>(
        mode.value === 'say'
          ? '[data-id="text"]'
          : original.value
            ? '[data-id="changed"]'
            : '[data-id="original"]',
      )
      ?.focus(),
  );
onMounted(focus);
watch(mode, focus);
onBeforeUnmount(() => {
  stop.abort();
  sdk.voices.stop();
});
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void go();
  }
}
</script>
<template>
  <div class="backdrop clear" @pointerdown.self="close">
    <form
      ref="root"
      class="dialog quick speak"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Dialogue')"
      @keydown="key"
      @submit.prevent="go"
    >
      <header>
        <h2>{{ t('Dialogue') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <div v-if="can.say && can.edit" class="switch" role="tablist">
        <button
          v-for="[id, l] in [
            ['say', 'New line'],
            ['edit', 'Change words'],
          ] as const"
          :key="id"
          type="button"
          role="tab"
          :aria-selected="mode === id"
          :data-id="id"
          @click="mode = id"
        >
          {{ t(l) }}
        </button>
      </div>
      <div class="whose">
        <button
          type="button"
          class="button regular bare"
          :aria-label="t(playing ? 'Stop' : 'Play')"
          data-id="play-source"
          @click="(mode === 'say' && voice !== null ? speakIt() : D.play(clips)).catch((e) => report(sdk, e))"
        >
          <Icon :name="playing ? 'stop' : 'play'" :sdk="sdk" />
        </button>
        <span
          ><b>{{
            voice === null || mode === 'edit'
              ? `${t(mode === 'say' ? 'Voice from' : 'Recording')} ${source[0]}${source.length > 1 ? ` +${source.length - 1}` : ''}`
              : called
          }}</b
          ><small>{{
            mode === 'edit'
              ? `${length.toFixed(1)} s`
              : voice !== null
                ? t(copies ? 'From the library' : 'One of the model’s voices')
                : `${seconds.toFixed(1)} s${clips.length > 1 || part === 'clip' ? '' : part === 'range' ? `, ${t('between In and Out')}` : `, ${t('around the playhead')}`}`
          }}</small></span
        >
        <button
          v-if="mode === 'say'"
          type="button"
          class="button plain"
          data-id="other"
          @click="voice === null || !copies ? other() : (voice = null)"
        >
          {{ t(voice === null || !copies ? 'Another voice' : 'Use the clip’s') }}
        </button>
      </div>
      <p v-if="mode === 'say' && voice === null && part === 'playhead'" class="note">
        {{ t('This clip is long. Mark In and Out around one person’s words to choose the part to copy.') }}
      </p>
      <p v-if="short" class="note">
        {{ t('A few seconds more would copy the voice better. Select several clips of the same person.') }}
      </p>
      <template v-if="mode === 'say'">
        <label
          >{{ t('New line')
          }}<textarea v-model="text" rows="3" data-id="text" :placeholder="t('What should they say?')" />
        </label>
        <label v-if="schema.directions"
          >{{ t('Delivery')
          }}<input
            v-model="directions"
            type="text"
            data-id="directions"
            :placeholder="schema.directions.placeholder"
        /></label>
        <div class="field-row">
          <span>{{ t('Put it') }}</span>
          <div class="switch" role="tablist">
            <button
              v-for="[id, l] in [
                ['playhead', 'At the playhead'],
                ['after', 'After it'],
                ['over', 'Over it'],
              ] as const"
              :key="id"
              type="button"
              role="tab"
              :aria-selected="where === id"
              :data-where="id"
              :title="
                id === 'over' ? t('Starts where the old line starts, and mutes the old one') : undefined
              "
              @click="where = id"
            >
              {{ t(l) }}
            </button>
          </div>
        </div>
      </template>
      <template v-else>
        <label
          >{{ t('What is said now')
          }}<textarea v-model="original" rows="2" data-id="original" :placeholder="t('Word for word')" />
        </label>
        <button
          v-if="D.listens"
          type="button"
          class="button regular listen"
          data-id="listen"
          :disabled="listening"
          @click="listen"
        >
          <span v-if="listening" class="spinner" />{{
            t(listening ? 'Listening' : original ? 'Listen again' : 'Write it down for me')
          }}
        </button>
        <label
          >{{ t('What it should say')
          }}<textarea v-model="changed" rows="2" data-id="changed" @input="touched = true" />
        </label>
        <p v-if="news.some((x) => x.is)" class="diff" :aria-label="t('Changes')">
          <template v-for="(x, i) in news" :key="i"
            ><ins v-if="x.is === 'new'">{{ x.w }}</ins
            ><del v-else-if="x.is === 'gone'">{{ x.w }}</del
            ><span v-else>{{ x.w }}</span
            >{{ ' ' }}</template
          >
        </p>
        <p v-if="long" class="note error">
          {{
            t('This model takes up to {n} seconds at a time. Cut the clip around the words first.').replace(
              '{n}',
              String(provider.limits?.maxDuration),
            )
          }}
        </p>
      </template>
      <div v-if="schema.language?.enum || list.length > 1" class="pair">
        <label v-if="schema.language?.enum"
          >{{ t('Language')
          }}<select v-model="language" data-id="language">
            <option v-for="c in choices(schema.language)" :key="c.id" :value="c.id">{{ t(c.label) }}</option>
          </select></label
        >
        <label v-if="list.length > 1"
          >{{ t('Model')
          }}<select
            :value="provider.id"
            data-id="provider"
            @change="chosen = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="p in list" :key="p.id" :value="p.id">{{ p.label ?? p.id }}</option>
          </select></label
        >
      </div>
      <p v-if="warmth" class="note" data-id="warm" role="status">
        {{ t(warmth.message ?? 'Getting ready')
        }}{{ warmth.progress !== undefined ? ` (${Math.round(warmth.progress * 100)}%)` : '' }}
      </p>
      <label v-if="!D.allowed && (mode === 'edit' || voice === null)" class="check"
        ><span>{{ t('The person speaking agreed to this') }}</span
        ><input v-model="agreed" type="checkbox" data-id="consent"
      /></label>
      <footer>
        <button
          v-if="mode === 'say' && voice === null"
          type="button"
          class="button plain keep"
          data-id="save-voice"
          @click="D.state.voices = { type: 'text-to-speech', provider: provider.id, from: clips }"
        >
          {{ t('Save this voice…') }}</button><button
          type="submit"
          class="button regular accent"
          data-id="go"
          :disabled="!ok"
        >
          {{ t(mode === 'say' ? 'Speak it' : 'Change it') }}
        </button>
      </footer>
    </form>
  </div>
</template>
