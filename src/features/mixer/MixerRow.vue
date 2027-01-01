<script setup lang="ts">
/** The mixer beside the timeline: a channel for every audio track, in timeline order, and the master. A picture track gets one only while its clips still carry their own sound. */
import { roleOf } from '../../scene/sound/ducking';
import { computed, reactive, watch } from 'vue';
import type { Peak } from '../../render/audio/peaks';
import { dbAt, faderAt, showDb, split, toDb } from '../../media/audio/meter-scale';
import { Icon, report } from '../../editor/components/builder';
import Meter from '../../editor/components/Meter.vue';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { engine, ui } = sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
const t = (s: string): string => sdk.i18n.translate(s);
const page = computed(() => {
  sdk.watchDocument();
  return engine.scene.getCurrentPage();
});
const peaks = computed(() => ui.getGlobalStateValue<readonly Peak[]>('nle.peaks', []));
interface Channel {
  id: number;
  /** A1, A2… */
  tag: string;
  name: string;
  db: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  /** Null where it has no say: dialogue. */
  duck: boolean | null;
  master: boolean;
  shaped: boolean;
  over: Peak[];
}
const make = (id: number, tag: string, name: string, master: boolean): Channel => ({
  id,
  tag,
  name,
  master,
  db: toDb(B.getFloat(id, 'playback/volume')) + B.getFloat(id, 'sound/gain'),
  pan: B.getFloat(id, 'sound/pan'),
  muted: B.isMuted(id),
  solo: !master && B.getBool(id, 'playback/solo'),
  duck:
    !ui.hasFeature('ducking') || (!master && roleOf(ev, id) === 'Dialogue')
      ? null
      : B.getBool(id, 'duck/enabled'),
  shaped: B.getBool(id, 'sound/eq/enabled') || B.getBool(id, 'sound/compressor/enabled'),
  over: peaks.value.filter((p) => p.id === id),
});
/** Whether a file has sound, once it has been looked at. */
const heard = reactive(new Map<string, boolean>());
const files = (id: number): string[] => {
  const m = B.getType(id).endsWith('/track') ? null : ev.media(id);
  const own =
    m === null || B.getType(id).endsWith('/audio') || B.isMuted(m)
      ? []
      : [B.getString(m, 'fill/video/fileURI')];
  return [
    ...own,
    ...B.getChildren(id).flatMap((c) => (B.getType(c).endsWith('/audio') ? ['sound'] : files(c))),
  ];
};
const tracks = computed(() => {
  sdk.watchDocument();
  return page.value === null ? [] : ev.paintOrder(page.value).filter((t) => B.getType(t).endsWith('/track'));
});
const carried = computed(() =>
  tracks.value
    .filter((t) => B.trackKind(t) !== 'audio')
    .map((id, i) => ({ id, tag: `V${i + 1}`, files: [...new Set(files(id))].filter(Boolean) })),
);
watch(
  carried,
  (l) => {
    for (const f of l.flatMap((x) => x.files)) {
      if (f !== 'sound' && !f.startsWith('offline:') && !heard.has(f)) {
        heard.set(f, false);
        engine.runtime.probe(f).then(
          (x) => heard.set(f, x.hasAudio),
          () => {},
        );
      }
    }
  },
  { immediate: true },
);
const channels = computed<Channel[]>(() => {
  sdk.watchDocument();
  if (page.value === null) {
    return [];
  }
  const audio = tracks.value
    .filter((t) => B.trackKind(t) === 'audio')
    .map((id, i) => make(id, `A${i + 1}`, B.getName(id), false));
  const video = carried.value
    .filter((v) => v.files.some((f) => f === 'sound' || heard.get(f)))
    .map((v) => make(v.id, v.tag, B.getName(v.id), false));
  return [...audio, ...video, make(page.value, t('Master'), '', true)];
});
const add = async (): Promise<void> => {
  try {
    await sdk.commands.run('track.add', { kind: 'audio' });
  } catch (e) {
    report(sdk, e);
  }
};
const done = (): void => engine.editor.addUndoStep();
function level(id: number, db: number): void {
  const { volume, gain } = split(db);
  B.setFloat(id, 'playback/volume', volume);
  B.setFloat(id, 'sound/gain', gain);
}
const flip = (id: number, k: string): void => {
  B.setBool(id, k, !B.getBool(id, k));
  done();
};
function grab(e: PointerEvent, c: Channel): void {
  if (e.button !== 0) {
    return;
  }
  const el = e.currentTarget as HTMLElement;
  const h = el.clientHeight;
  const y = e.clientY;
  const knob = (e.target as HTMLElement).tagName === 'B';
  const box = el.getBoundingClientRect();
  const from = knob ? faderAt(c.db) : 1 - (y - box.top) / h;
  el.setPointerCapture(e.pointerId);
  if (!knob) {
    level(c.id, dbAt(from));
  }
  const move = (n: PointerEvent): void => {
    const db = dbAt(Math.max(0, Math.min(1, from + ((y - n.clientY) / h) * (n.shiftKey ? 0.25 : 1))));
    level(c.id, Math.abs(db) < 0.4 ? 0 : db);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener(
    'lostpointercapture',
    () => {
      el.removeEventListener('pointermove', move);
      done();
    },
    { once: true },
  );
}
function key(e: KeyboardEvent, c: Channel): void {
  const by = ({ ArrowUp: 1, ArrowDown: -1, PageUp: 6, PageDown: -6 } as Record<string, number>)[e.key];
  if (by === undefined) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  level(
    c.id,
    Math.max(-60, Math.min(12, (Number.isFinite(c.db) ? c.db : -60) + by * (e.shiftKey ? 0.1 : 1))),
  );
  done();
}
const reset = (c: Channel, k: 'level' | 'pan'): void => {
  if (k === 'level') {
    level(c.id, 0);
  } else {
    B.setFloat(c.id, 'sound/pan', 0);
  }
  done();
};
const worst = (c: Channel): number => Math.max(...c.over.map((p) => p.over));
/** Go to the next place that is too loud, and around to the first. */
function next(c: Channel): void {
  if (page.value === null) {
    return;
  }
  const now = B.getPlaybackTime(page.value);
  B.setPlaybackTime(page.value, (c.over.find((p) => p.start > now + 0.01) ?? c.over[0]!).start);
}
function tame(c: Channel): void {
  level(c.id, c.db - worst(c) - 0.3);
  done();
}
function details(c: Channel): void {
  const open = ui.isPanelOpen('nle.panel.mixer', { payload: { track: c.id } });
  if (open) {
    ui.closePanel('nle.panel.mixer');
  } else {
    ui.setGlobalStateValue('nle.mixer.open', c.id);
    ui.openPanel('nle.panel.mixer', {
      position: 'left',
      payload: { title: c.master ? 'Master' : `${c.tag}${c.name ? `  ${c.name}` : ''}`, track: c.id },
    });
  }
}
</script>
<template>
  <section class="desk" :aria-label="t('Mixer')">
    <div
      v-for="c in channels"
      :key="c.id"
      class="channel"
      :class="{ master: c.master, muted: c.muted }"
      :data-channel="c.id"
    >
      <header>
        <b>{{ c.tag }}</b><span :title="c.name || undefined">{{ c.name }}</span>
      </header>
      <input
        v-if="!c.master"
        type="range"
        class="pan"
        min="-1"
        max="1"
        step="0.02"
        :value="c.pan"
        :aria-label="`${c.tag} ${t('pan')}`"
        :title="t('Pan: left or right. Double-click for the middle')"
        :style="{ '--at': `${(c.pan + 1) * 50}%`, '--zero': '50%' }"
        @input="B.setFloat(c.id, 'sound/pan', Number(($event.target as HTMLInputElement).value))"
        @change="done"
        @dblclick="reset(c, 'pan')"
      />
      <span v-else class="pan" />
      <div class="throw">
        <div
          class="slot"
          role="slider"
          tabindex="0"
          aria-orientation="vertical"
          :aria-label="`${c.tag} ${t('level')}`"
          aria-valuemin="-60"
          aria-valuemax="12"
          :aria-valuenow="Math.max(-60, c.db)"
          :aria-valuetext="`${showDb(c.db)} dB`"
          :title="t('Drag for the level. Double-click for 0 dB')"
          @pointerdown="grab($event, c)"
          @keydown="key($event, c)"
          @dblclick="reset(c, 'level')"
        >
          <i :style="{ bottom: `${faderAt(0) * 100}%` }" /><b
            :style="{ bottom: `${faderAt(c.db) * 100}%` }"
          />
        </div>
        <Meter :sdk :id="c.id" />
      </div>
      <output>{{ showDb(c.db) }}</output>
      <div v-if="channels.some((x) => x.over.length)" class="loudest">
        <button
          v-if="c.over.length"
          type="button"
          class="jump"
          :title="t('Go to the next place that is too loud')"
          @click="next(c)"
        >
          +{{ worst(c).toFixed(1) }}</button
        ><button
          v-if="c.over.length"
          type="button"
          class="tame"
          :title="t('Turn this down until nothing is too loud')"
          @click="tame(c)"
        >
          {{ t('Fix') }}
        </button>
      </div>
      <footer>
        <button
          type="button"
          class="mute"
          :class="{ on: c.muted }"
          :aria-pressed="c.muted"
          :title="t('Mute')"
          @click="flip(c.id, 'playback/muted')"
        >
          M
        </button>
        <button
          v-if="!c.master"
          type="button"
          class="solo"
          :class="{ on: c.solo }"
          :aria-pressed="c.solo"
          :title="t('Solo: hear only this')"
          @click="flip(c.id, 'playback/solo')"
        >
          S
        </button>
        <button
          v-if="c.duck !== null"
          type="button"
          class="duck"
          :class="{ on: c.duck }"
          :aria-pressed="c.duck"
          :title="
            t(
              c.master
                ? 'Ducking for the whole mix'
                : 'Duck: make room for dialogue and other sound that leads',
            )
          "
          @click="flip(c.id, 'duck/enabled')"
        >
          D
        </button>
        <button
          type="button"
          class="more"
          :class="{ on: c.shaped }"
          :aria-label="t('Equalizer, compressor and ducking')"
          :title="
            t(c.master ? 'Loudness, ducking and tone for the whole mix' : 'Equalizer, compressor and ducking')
          "
          @click="details(c)"
        >
          <Icon name="adjust" :sdk="sdk" />
        </button>
      </footer>
    </div>
    <button
      type="button"
      class="plus"
      :title="t('Add an audio track')"
      :aria-label="t('Add an audio track')"
      @click="add"
    >
      <Icon name="plus" :sdk="sdk" />
    </button>
  </section>
</template>
