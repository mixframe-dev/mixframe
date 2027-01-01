<script setup lang="ts">
/** The two small windows editors open from the keyboard all day: speed and duration, and audio gain. */
import { computed, onMounted, ref, watch } from 'vue';
import { canDrop, fromTimecode, rateOf, toTimecode } from '../../scene/interchange/time';
import { Icon, report } from '../../editor/components/builder';
import { fpsOf } from './marks';
import type { Mixframe } from '../../editor/sdk';

const { sdk, what } = defineProps<{ sdk: Mixframe; what: 'speed' | 'gain' }>();
const { ui, engine, edits: E } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const ids = B.findAllSelected().filter((c) => E.mediaOf(c) !== null);
const first = ids[0]!;
const media = ids.length ? E.mediaOf(first)! : 0;
const rate = rateOf(fpsOf(sdk));
const code = (s: number): string => toTimecode(Math.max(1, Math.round(s * rate.fps)), rate);
const close = (): void => {
  ui.setGlobalStateValue('nle.quick', null);
  sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
};
// --- speed ---
const was = ids.length
  ? (ev.remap(media).constant ?? ev.remap(media).at(ev.duration(first)) / ev.duration(first))
  : 1;
const source = ids.length ? was * ev.duration(first) : 0;
const percent = ref(String(Math.round(was * 10000) / 100));
const length = ref(code(source / was));
const reverse = ref(ids.length ? B.isReversed(media) : false);
const pitch = ref(ids.length ? B.isKeepPitch(media) : true);
const ripple = ref(ui.getGlobalStateValue('nle.quick.ripple', false));
const speed = computed(() => Number(percent.value.replace(',', '.').replace('%', '')) / 100);
const good = computed(() => Number.isFinite(speed.value) && speed.value >= 0.01 && speed.value <= 100);
let typing = 'percent' as 'percent' | 'length';
const seconds = (v: string): number => {
  const s = v.trim();
  if (/^\d*([.,]\d+)?$/.test(s)) {
    return Number(s.replace(',', '.'));
  }
  const p = s.split(/[:;]/).map(Number);
  while (p.length < 4) {
    p.unshift(0);
  }
  return p.some((x) => !Number.isFinite(x)) || p.length > 4
    ? NaN
    : fromTimecode(p.map((x) => String(x).padStart(2, '0')).join(':'), rate, canDrop(rate)) / rate.fps;
};
watch(percent, () => {
  if (typing === 'percent' && good.value) {
    length.value = code(source / speed.value);
  }
});
watch(length, () => {
  if (typing !== 'length') {
    return;
  }
  const s = seconds(length.value);
  if (s > 0) {
    percent.value = String(Math.round((source / s) * 10000) / 100);
  }
});
// --- gain ---
const heard = [
  ...new Set(
    ids
      .flatMap((c) => E.cuts.linked(c))
      .map((c) => E.mediaOf(c))
      .filter((m): m is number => m !== null && !B.isMuted(m)),
  ),
];
const gain = ref(heard.length ? String(Math.round(B.getFloat(heard[0]!, 'sound/gain') * 10) / 10) : '0');
const how = ref<'set' | 'by'>('set');
const level = computed(() => Number(gain.value.replace(',', '.').replace('−', '-')));
const ok = computed(() =>
  what === 'speed' ? ids.length > 0 && good.value : heard.length > 0 && Number.isFinite(level.value),
);
async function apply(): Promise<void> {
  if (!ok.value) {
    return;
  }
  close();
  try {
    if (what === 'speed') {
      ui.setGlobalStateValue('nle.quick.ripple', ripple.value);
      await sdk.commands.run('clip.retime', {
        clips: ids,
        speed: speed.value,
        reverse: reverse.value,
        keepPitch: pitch.value,
        ripple: ripple.value,
      });
    } else {
      for (const m of heard) {
        B.setFloat(
          m,
          'sound/gain',
          Math.max(-60, Math.min(24, (how.value === 'by' ? B.getFloat(m, 'sound/gain') : 0) + level.value)),
        );
      }
    }
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
watch(how, (h) => {
  gain.value =
    h === 'by' ? '0' : String(heard.length ? Math.round(B.getFloat(heard[0]!, 'sound/gain') * 10) / 10 : 0);
});
onMounted(() => {
  const i = root.value?.querySelector<HTMLInputElement>('input[type="text"]');
  i?.focus();
  i?.select();
});
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  }
}
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <form
      ref="root"
      class="dialog quick"
      role="dialog"
      aria-modal="true"
      :aria-label="t(what === 'speed' ? 'Speed and duration' : 'Audio gain')"
      @keydown="key"
      @submit.prevent="apply"
    >
      <header>
        <h2>{{ t(what === 'speed' ? 'Speed and duration' : 'Audio gain') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <template v-if="what === 'speed'">
        <div class="pair">
          <label
            >{{ t('Speed, %')
            }}<input
              v-model="percent"
              type="text"
              data-id="speed"
              inputmode="decimal"
              @focus="typing = 'percent'" /></label
          ><label
            >{{ t('Duration')
            }}<input
              v-model="length"
              type="text"
              data-id="duration"
              spellcheck="false"
              @focus="typing = 'length'"
          /></label>
        </div>
        <label class="check"
          ><span>{{ t('Play backwards') }}</span
          ><input v-model="reverse" type="checkbox" data-id="reverse"
        /></label>
        <label class="check"
          ><span>{{ t('Keep the pitch') }}</span
          ><input v-model="pitch" type="checkbox" data-id="pitch"
        /></label>
        <label class="check"
          ><span>{{ t('Ripple: move what comes after along') }}</span
          ><input v-model="ripple" type="checkbox" data-id="ripple"
        /></label>
      </template>
      <template v-else-if="heard.length">
        <div class="switch" role="radiogroup">
          <button type="button" role="tab" :aria-selected="how === 'set'" data-id="set" @click="how = 'set'">
            {{ t('Set to') }}</button><button
            type="button"
            role="tab"
            :aria-selected="how === 'by'"
            data-id="by"
            @click="how = 'by'"
          >
            {{ t('Change by') }}
          </button>
        </div>
        <label
          >{{ t('Gain, dB') }}<input v-model="gain" type="text" data-id="gain" inputmode="decimal"
        /></label>
      </template>
      <p v-else>{{ t('These clips have no sound.') }}</p>
      <footer>
        <button type="button" class="button regular" @click="close">{{ t('Cancel') }}</button><button
          type="submit"
          class="button regular accent"
          :disabled="!ok"
        >
          {{ t('OK') }}
        </button>
      </footer>
    </form>
  </div>
</template>
