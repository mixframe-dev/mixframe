<script setup lang="ts">
/** A strip per track that makes sound, and one for the whole mix. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { duckModeOf, roleOf, soundTracks } from '../../scene/sound/ducking';
import { Built, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
const { sdk, track } = defineProps<{
  sdk: Mixframe;
  /** Only this one; the page for the mix. */
  track?: number;
}>();
const { engine } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
const t = (s: string): string => sdk.i18n.translate(s);
const page = computed(() => {
  sdk.watchDocument();
  return engine.scene.getCurrentPage();
});
const ROLES = [
  ['Auto', 'Automatic'],
  ['Dialogue', 'Dialogue'],
  ['Music', 'Music'],
  ['Effects', 'Effects'],
  ['Ambience', 'Ambience'],
] as const;
const strips = computed(() => {
  sdk.watchDocument();
  if (page.value === null) {
    return [];
  }
  const list = soundTracks(ev, page.value).filter((x) => x.clips.length);
  return list.map(({ id }) => ({
    id,
    name: B.getName(id) || (B.trackKind(id) === 'audio' ? 'Audio' : 'Video'),
    role: B.getEnum(id, 'track/role'),
    read: roleOf(ev, id),
    volume: B.getFloat(id, 'playback/volume'),
    gain: B.getFloat(id, 'sound/gain'),
    pan: B.getFloat(id, 'sound/pan'),
    muted: B.isMuted(id),
    solo: B.getBool(id, 'playback/solo'),
    duck: B.getBool(id, 'duck/enabled'),
    eq: B.getBool(id, 'sound/eq/enabled'),
    comp: B.getBool(id, 'sound/compressor/enabled'),
  }));
});
const master = computed(() => {
  sdk.watchDocument();
  return page.value === null
    ? null
    : {
        volume: B.getFloat(page.value, 'playback/volume'),
        gain: B.getFloat(page.value, 'sound/gain'),
        duck: B.getBool(page.value, 'duck/enabled'),
      };
});
const speaker = computed(() => {
  sdk.watchDocument();
  return (
    page.value !== null &&
    soundTracks(ev, page.value).some((x) => x.clips.some((c) => duckModeOf(ev, c, x.id) === 'Lead'))
  );
});
const done = (): void => engine.editor.addUndoStep();
const open = computed({
  get: () => sdk.ui.getGlobalStateValue<number | null>('nle.mixer.open', null),
  set: (v) => sdk.ui.setGlobalStateValue('nle.mixer.open', v),
});
const set = (id: number, k: string, v: number | boolean | string): void => {
  if (typeof v === 'boolean') {
    B.setBool(id, k, v);
  } else if (typeof v === 'string') {
    B.setEnum(id, k, v);
  } else {
    B.setFloat(id, k, v);
  }
};
const flip = (id: number, k: string, v: boolean): void => {
  set(id, k, !v);
  done();
};
const num = (e: Event): number => Number((e.target as HTMLInputElement).value);
const db = (volume: number, gain: number): string =>
  volume <= 0 ? '−∞' : (20 * Math.log10(volume) + gain).toFixed(1).replace('-', '−');
const root = ref<HTMLElement>();
const held = new Map<number, number>();
let frame = 0;
function meters(): void {
  frame = requestAnimationFrame(meters);
  for (const el of root.value?.querySelectorAll<HTMLElement>('[data-meter]') ?? []) {
    const id = Number(el.dataset.meter);
    const top = Math.max(...engine.runtime.soundLevel(id));
    const now = Math.max(top, (held.get(id) ?? 0) * 0.92);
    held.set(id, now);
    el.style.setProperty(
      '--level',
      `${Math.max(0, Math.min(1, 1 + (20 * Math.log10(now + 1e-6)) / 60)) * 100}%`,
    );
    el.classList.toggle('over', now >= 0.99);
  }
}
onMounted(meters);
onBeforeUnmount(() => cancelAnimationFrame(frame));
const result = ref<{ integrated: number; shortTerm: number; peak: number } | null>(null);
const busy = ref(false);
const target = ref(-14);
async function measure(fix: boolean): Promise<void> {
  busy.value = true;
  try {
    result.value = await sdk.commands.run(
      fix ? 'audio.normalize' : 'audio.loudness',
      fix ? { target: target.value } : {},
    );
    if (fix) {
      done();
      result.value = await sdk.commands.run('audio.loudness');
    }
  } catch (e) {
    report(sdk, e);
  } finally {
    busy.value = false;
  }
}
const show = (v: number): string => (Number.isFinite(v) ? v.toFixed(1).replace('-', '−') : '−∞');
</script>
<template>
  <div ref="root" class="mixer">
    <p v-if="!strips.length" class="note">{{ t('Add something with sound to mix it here.') }}</p>
    <section
      v-for="s in strips.filter((x) => track === undefined || x.id === track)"
      :key="s.id"
      class="strip"
      :data-track="s.id"
    >
      <header>
        <b :title="s.name">{{ t(s.name) }}</b>
        <select
          :value="s.role"
          :aria-label="t('What this track is')"
          @keydown.stop
          @change="
            set(s.id, 'track/role', ($event.target as HTMLSelectElement).value);
            done();
          "
        >
          <option v-for="[v, l] in ROLES" :key="v" :value="v">
            {{ v === 'Auto' && s.read ? t(s.read) : t(l) }}
          </option>
        </select>
      </header>
      <div class="fader">
        <span class="meter" :data-meter="s.id" /><input
          type="range"
          min="0"
          max="1"
          step="0.01"
          :value="s.volume"
          :aria-label="`${s.name} ${t('volume')}`"
          :style="{ '--at': `${s.volume * 100}%` }"
          @input="set(s.id, 'playback/volume', num($event))"
          @change="done"
        /><output>{{ db(s.volume, s.gain) }}</output>
      </div>
      <footer>
        <button
          type="button"
          :class="{ on: s.muted }"
          :aria-pressed="s.muted"
          :title="t('Mute')"
          @click="flip(s.id, 'playback/muted', s.muted)"
        >
          M</button
        ><button
          type="button"
          :class="{ on: s.solo }"
          :aria-pressed="s.solo"
          :title="t('Solo')"
          @click="flip(s.id, 'playback/solo', s.solo)"
        >
          S
        </button>
        <button
          v-if="s.read !== 'Dialogue'"
          type="button"
          class="wide"
          data-id="duck"
          :class="{ on: s.duck && master?.duck }"
          :aria-pressed="s.duck"
          :title="
            t(
              speaker
                ? 'Dips under dialogue, as far as it needs to'
                : 'Works once a track is marked as dialogue, or a clip ducks others',
            )
          "
          @click="flip(s.id, 'duck/enabled', s.duck)"
        >
          {{ t('Duck') }}
        </button>
        <button
          type="button"
          class="wide"
          :class="{ on: s.eq || s.comp }"
          :aria-expanded="open === s.id"
          @click="open = open === s.id ? null : s.id"
        >
          {{ t('Tone') }}
        </button>
        <label :title="t('Pan')"
          ><input
            type="range"
            min="-1"
            max="1"
            step="0.02"
            :value="s.pan"
            :aria-label="t('Pan')"
            :style="{ '--at': `${(s.pan + 1) * 50}%`, '--zero': '50%' }"
            @input="set(s.id, 'sound/pan', num($event))"
            @change="done"
            @dblclick="
              set(s.id, 'sound/pan', 0);
              done();
            "
        /></label>
      </footer>
      <Built v-if="open === s.id" id="nle.sound.tone" :sdk="sdk" :payload="{ id: s.id }" />
    </section>
    <section
      v-if="page !== null && strips.length && master && (track === undefined || track === page)"
      class="strip master"
    >
      <header>
        <b>{{ t('Mix') }}</b><label class="check"
          ><input
            type="checkbox"
            :checked="master.duck"
            @change="flip(page, 'duck/enabled', master!.duck)"
          /><span>{{ t('Ducking') }}</span></label
        >
      </header>
      <div class="fader">
        <span class="meter" :data-meter="page" /><input
          type="range"
          min="0"
          max="1"
          step="0.01"
          :value="master.volume"
          :aria-label="t('Mix volume')"
          :style="{ '--at': `${master.volume * 100}%` }"
          @input="set(page, 'playback/volume', num($event))"
          @change="done"
        /><output>{{ db(master.volume, master.gain) }}</output>
      </div>
      <p v-if="!speaker" class="note">
        {{
          t(
            'Mark a track as Dialogue and the others dip under it. Right-click any clip to have others duck under it too.',
          )
        }}
      </p>
      <div class="loudness">
        <button
          type="button"
          class="button regular"
          data-id="measure"
          :disabled="busy"
          @click="measure(false)"
        >
          <span v-if="busy" class="spinner" /><span class="label">{{ t('Measure loudness') }}</span>
        </button>
        <select v-model.number="target" :aria-label="t('Target')" @keydown.stop>
          <option :value="-14">−14 LUFS · {{ t('streaming') }}</option>
          <option :value="-16">−16 LUFS · {{ t('podcast') }}</option>
          <option :value="-23">−23 LUFS · EBU R128</option>
          <option :value="-24">−24 LUFS · ATSC A/85</option>
        </select>
        <button
          type="button"
          class="button regular"
          data-id="normalize"
          :disabled="busy"
          @click="measure(true)"
        >
          <span class="label">{{ t('Match') }}</span>
        </button>
      </div>
      <p v-if="result" class="measured">
        <span
          ><b>{{ show(result.integrated) }}</b> LUFS</span
        ><span
          >{{ t('loudest') }} <b>{{ show(result.shortTerm) }}</b></span
        ><span
          >{{ t('peak') }} <b>{{ show(result.peak) }}</b> dB</span
        >
      </p>
    </section>
  </div>
</template>
