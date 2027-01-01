<script setup lang="ts">
/** The voices to choose from, and the ones people make. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { LANGUAGES } from '../../ai/voices/library';
import type { Voice } from '../../ai/voices/voices';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { Voiceover } from '../mixer/voiceover';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const D = sdk.dialogue;
const V = sdk.voices;
const ask = D.state.voices!;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const provider =
  sdk.providers.list('text-to-speech').find((p) => p.id === ask.provider) ??
  sdk.providers.list('text-to-speech')[0];
const list = ref<Voice[]>([]);
const query = ref('');
const language = ref('');
const adding = ref(!!ask.from && !ask.pick);
const ready = ref(false);
const naming = ref<string | null>(null);
const load = async (): Promise<void> => {
  if (provider) {
    list.value = await V.for(provider);
  }
  ready.value = true;
};
void load();
const languages = computed(() => [
  ...new Set(list.value.map((v) => v.language).filter((l): l is string => !!l)),
]);
const tongue = (l?: string): string => (l ? (LANGUAGES[l] ?? l) : '');
const about = (v: Voice): string =>
  [v.about, tongue(v.language), v.gender === 'female' ? t('Female') : v.gender === 'male' ? t('Male') : '']
    .filter(Boolean)
    .join(', ');
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return list.value.filter(
    (v) =>
      (!language.value || v.language === language.value) && `${v.name} ${about(v)}`.toLowerCase().includes(q),
  );
});
const mine = computed(() => shown.value.filter((v) => v.mine));
const rest = computed(() => shown.value.filter((v) => !v.mine));
const close = (): void => {
  D.state.voices = null;
};
const go = async (f: () => Promise<unknown>): Promise<void> => {
  try {
    await f();
  } catch (e) {
    report(sdk, e);
  }
};
const pick = (v: Voice): void => {
  if (!ask.pick) {
    void go(() => V.play(v));
    return;
  }
  ask.pick(v.id);
  close();
};
const playable = (v: Voice): boolean => !!v.mine || !!v.preview || V.name(v.id) !== undefined;
async function rename(v: Voice): Promise<void> {
  naming.value = v.id;
  await nextTick();
  const i = root.value?.querySelector<HTMLInputElement>('.voice input');
  i?.focus();
  i?.select();
}
const named = (e: Event, v: Voice): void => {
  if (naming.value === null) {
    return;
  }
  naming.value = null;
  void go(async () => {
    await V.rename(v.id, (e.target as HTMLInputElement).value);
    await load();
  });
};
const remove = (v: Voice): void => {
  const { ui } = sdk;
  ui.showDialog({
    type: 'warning',
    content: {
      title: `${t('Delete')} “${v.name}”?`,
      message: t('Lines already made with it stay as they are.'),
    },
    cancel: { label: 'Cancel', onClick: ({ id }) => ui.closeDialog(id) },
    actions: {
      label: 'Delete',
      color: 'danger',
      onClick: ({ id }) => {
        ui.closeDialog(id);
        void go(async () => {
          await V.remove(v.id);
          await load();
        });
      },
    },
  });
};
// --- a new one ---
const clips = ask.from ?? D.heard();
const name = ref('');
const from = ref<{ kind: 'clips' } | { kind: 'file'; file: Blob; label: string } | null>(
  clips.length ? { kind: 'clips' } : null,
);
const consent = ref(false);
const saving = ref(false);
const recording = ref<{ recorder: MediaRecorder; stream: MediaStream; since: number } | null>(null);
const clock = ref(0);
const spoken = ref('');
let timer: ReturnType<typeof setInterval> | undefined;
async function record(): Promise<void> {
  const r = recording.value;
  if (r) {
    r.recorder.stop();
    return;
  }
  await go(async () => {
    const stream = await navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .catch((e: Error) => {
        throw new Error(
          e.name === 'NotAllowedError'
            ? 'This page may not use the microphone. Allow it in the browser and try again.'
            : 'No microphone was found.',
        );
      });
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach((x) => x.stop());
      clearInterval(timer);
      recording.value = null;
      if (root.value) {
        from.value = {
          kind: 'file',
          file: new Blob(parts, { type: recorder.mimeType }),
          label: `${t('Recording')}, ${clock.value} s`,
        };
      }
    };
    recorder.start();
    clock.value = 0;
    recording.value = { recorder, stream, since: Date.now() };
    timer = setInterval(() => {
      clock.value++;
      if (clock.value >= 30) {
        recorder.stop();
      }
    }, 1000);
  });
}
const file = (): Promise<void> =>
  go(async () => {
    const [f] = await sdk.utils.pickFiles('audio/*,video/*', false);
    if (f) {
      from.value = { kind: 'file', file: f, label: f.name };
      name.value ||= f.name.replace(/\.\w+$/, '');
    }
  });
const hear = (): Promise<void> =>
  go(() =>
    from.value?.kind === 'clips'
      ? D.play(clips)
      : V.play({ id: 'new', from: { uri: '', blob: (from.value as { file: Blob }).file } }),
  );
async function save(): Promise<void> {
  if (!from.value || !name.value.trim() || !consent.value || saving.value) {
    return;
  }
  saving.value = true;
  await go(async () => {
    const v = await V.add({
      name: name.value,
      from:
        from.value!.kind === 'clips' ? clips.map((c) => D.part(c)!.ref) : (from.value as { file: Blob }).file,
      consent: true,
      ...(spoken.value ? { language: spoken.value } : {}),
    });
    V.stop();
    await load();
    adding.value = false;
    sdk.ui.showNotification({ type: 'success', message: `“${v.name}” is in your voices` });
    if (!ask.pick && ask.from) {
      close();
    }
  });
  saving.value = false;
}
onMounted(() =>
  root.value?.querySelector<HTMLElement>(adding.value ? '[data-id="voice-name"]' : 'input')?.focus(),
);
onBeforeUnmount(() => {
  recording.value?.recorder.stop();
  clearInterval(timer);
  V.stop();
});
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    if (adding.value && !(ask.from && !ask.pick)) {
      adding.value = false;
    } else {
      close();
    }
  }
}
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <section
      ref="root"
      class="dialog voices"
      :class="{ adding }"
      role="dialog"
      aria-modal="true"
      :aria-label="t('Voices')"
      tabindex="-1"
      @keydown="key"
    >
      <header>
        <button
          v-if="adding && !(ask.from && !ask.pick)"
          type="button"
          class="button plain bare"
          :aria-label="t('Back')"
          @click="adding = false"
        >
          <Icon name="back" :sdk="sdk" />
        </button>
        <h2>{{ t(adding ? 'New voice' : 'Voices') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <form v-if="adding" @submit.prevent="save">
        <label
          >{{ t('Name')
          }}<input
            v-model="name"
            type="text"
            data-id="voice-name"
            spellcheck="false"
            :placeholder="t('Who is it?')"
        /></label>
        <p class="lead">
          {{ t('Learn it from 5 to 30 seconds of one person speaking clearly, without music.') }}
        </p>
        <div class="sources">
          <button
            v-if="clips.length"
            type="button"
            class="button regular"
            :class="{ active: from?.kind === 'clips' }"
            data-id="from-clips"
            @click="from = { kind: 'clips' }"
          >
            {{ t(clips.length > 1 ? 'The selected clips' : 'The selected clip') }}</button><button
            type="button"
            class="button regular"
            data-id="from-file"
            @click="file"
          >
            {{ t('A file…') }}</button
          ><button
            v-if="Voiceover.possible"
            type="button"
            class="button regular"
            data-id="from-mic"
            @click="record"
          >
            <i v-if="recording" class="dot" />{{ recording ? `${t('Stop')}, ${clock} s` : t('Record') }}
          </button>
        </div>
        <div v-if="from" class="whose">
          <button type="button" class="button regular bare" :aria-label="t('Play')" @click="hear">
            <Icon :name="V.state.playing ? 'stop' : 'play'" :sdk="sdk" /></button
          ><span
            ><b>{{
              from.kind === 'clips'
                ? sdk.utils.generateBlockName(clips[0]!) + (clips.length > 1 ? ` +${clips.length - 1}` : '')
                : from.label
            }}</b
            ><small v-if="from.kind === 'clips'">{{ D.seconds(clips).toFixed(1) }} s</small></span
          >
        </div>
        <label
          >{{ t('Language')
          }}<select v-model="spoken" data-id="voice-language">
            <option value="">{{ t('Not set') }}</option>
            <option v-for="(l, id) in LANGUAGES" :key="id" :value="id">{{ t(l) }}</option>
          </select></label
        >
        <label class="check"
          ><span>{{ t('This is my voice, or the person agreed to have it copied') }}</span
          ><input v-model="consent" type="checkbox" data-id="voice-consent"
        /></label>
        <footer>
          <button
            type="submit"
            class="button regular accent"
            data-id="voice-save"
            :disabled="!from || !name.trim() || !consent || saving || !!recording"
          >
            {{ t('Save voice') }}
          </button>
        </footer>
      </form>
      <template v-else>
        <div class="find">
          <input
            v-model="query"
            class="search"
            type="search"
            :placeholder="t('Search')"
            :aria-label="t('Search voices')"
          /><select
            v-if="languages.length > 1"
            v-model="language"
            :aria-label="t('Language')"
            data-id="voice-filter"
          >
            <option value="">{{ t('Every language') }}</option>
            <option v-for="l in languages" :key="l" :value="l">{{ t(tongue(l)) }}</option></select
          ><button
            v-if="V.cloning && provider?.clones"
            type="button"
            class="button regular"
            data-id="voice-add"
            @click="adding = true"
          >
            <Icon name="plus" :sdk="sdk" />{{ t('New voice') }}
          </button>
        </div>
        <div class="voice-list">
          <template
            v-for="[title, group] in [
              ['Your voices', mine],
              [mine.length ? 'Library' : '', rest],
            ] as const"
            :key="title"
          >
            <h3 v-if="title && group.length">{{ t(title) }}</h3>
            <div v-if="group.length" class="voice-grid">
              <div
                v-for="v in group"
                :key="v.id"
                class="voice"
                :class="{ on: ask.value === v.id, playing: V.state.playing === v.id }"
                :data-voice="v.id"
              >
                <button
                  v-if="playable(v)"
                  type="button"
                  class="button regular bare"
                  :aria-label="`${t(V.state.playing === v.id ? 'Stop' : 'Play')} ${v.name}`"
                  @click="go(() => V.play(v))"
                >
                  <Icon :name="V.state.playing === v.id ? 'stop' : 'play'" :sdk="sdk" />
                </button>
                <input
                  v-if="naming === v.id"
                  type="text"
                  :value="v.name"
                  :aria-label="t('Name')"
                  @keydown.stop="
                    $event.key === 'Enter'
                      ? ($event.target as HTMLElement).blur()
                      : $event.key === 'Escape' && (naming = null)
                  "
                  @blur="named($event, v)"
                />
                <button v-else type="button" class="who" :data-pick="v.id" @click="pick(v)">
                  <b>{{ v.name }}</b><small>{{ about(v) || (v.mine ? t('Your voice') : '') }}</small>
                </button>
                <template v-if="v.mine && naming !== v.id"
                  ><button
                    type="button"
                    class="button plain bare"
                    :aria-label="`${t('Rename')} ${v.name}`"
                    data-id="voice-rename"
                    @click="rename(v)"
                  >
                    <Icon name="pencil" :sdk="sdk" /></button
                  ><button
                    type="button"
                    class="button plain bare"
                    :aria-label="`${t('Delete')} ${v.name}`"
                    data-id="voice-delete"
                    @click="remove(v)"
                  >
                    <Icon name="trash" :sdk="sdk" /></button
                ></template>
                <Icon v-else-if="ask.value === v.id" name="check" :sdk="sdk" />
              </div>
            </div>
          </template>
          <p v-if="!ready" class="note"><span class="spinner" /></p>
          <p v-else-if="!shown.length" class="note">
            {{ t(list.length ? 'No voice matches that.' : 'This model has no list of voices.') }}
          </p>
        </div>
      </template>
    </section>
  </div>
</template>
