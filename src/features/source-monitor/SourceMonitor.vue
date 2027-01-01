<script setup lang="ts">
/** The source side: watch footage before it goes on the timeline and mark the part to use. It keeps its place and marks while the record side shows. */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { report } from '../../editor/components/builder';
import { carry, type Carried } from '../timeline/drag-to-timeline';
import EditBar from '../playback/EditBar.vue';
import Deck from '../playback/Deck.vue';
import { markAt, type Take } from '../timeline/marks';
import type { Mixframe } from '../../editor/sdk';
import Overlay from '../viewer/Overlay.vue';
import OverlayMenu from '../viewer/OverlayMenu.vue';
import { overlaysOf } from '../viewer/overlays';
import Zoom from '../../editor/components/Zoom.vue';

export interface SourceClip {
  uri: string;
  kind: 'video' | 'audio';
  name: string;
  at?: number;
  /** Opened from the timeline: marking in and out trims this clip. */
  clip?: number;
  from?: number;
  to?: number;
  width?: number;
  height?: number;
  duration?: number;
}
export interface Marks {
  from: number | null;
  to: number | null;
  length: number;
}
const {
  sdk,
  clip,
  active,
  face = 'picture',
} = defineProps<{
  sdk: Mixframe;
  clip: SourceClip;
  active: boolean;
  /** Look at the picture or at the sound. */
  face?: 'picture' | 'wave';
}>();
const t = (s: string): string => sdk.i18n.translate(s);
const media = ref<HTMLVideoElement>();
const root = ref<HTMLElement>();
const now = ref(0);
const length = ref(clip.duration ?? 0);
const playing = ref(false);
const book = sdk.edits.interchange.media;
const known = book.record(clip.uri);
const from = ref<number | null>(clip.from ?? known.in ?? null);
const to = ref<number | null>(clip.to ?? known.out ?? null);
const start = computed(() => from.value ?? 0);
const end = computed(() => to.value ?? length.value);
const src = computed(() => sdk.engine.editor.getAbsoluteURI(clip.uri));
const fps = computed(() => {
  const s = (sdk.tick.value, sdk.engine.scene.get());
  return s === null ? 30 : sdk.engine.block.getFloat(s, 'scene/frameRate');
});
watch(
  [from, to, length],
  () =>
    sdk.ui.setGlobalStateValue<Marks>('nle.source.marks', {
      from: from.value,
      to: to.value,
      length: length.value,
    }),
  { immediate: true },
);
// The project remembers where each clip was left, and shows that frame as its picture.
let parking: ReturnType<typeof setTimeout> | undefined;
const park = (): void => {
  clearTimeout(parking);
  if (clip.clip !== undefined) {
    return;
  }
  const r = book.record(clip.uri);
  const at = Math.round(now.value * 1000) / 1000;
  if (Math.abs((r.at ?? 0) - at) > 0.001 || (r.in ?? null) !== from.value || (r.out ?? null) !== to.value) {
    book.note(clip.uri, { at, in: from.value, out: to.value });
  }
};
watch([now, from, to], () => {
  clearTimeout(parking);
  if (!playing.value) {
    parking = setTimeout(park, 250);
  }
});
onBeforeUnmount(park);
// In and out of a clip opened from the timeline are that clip's own.
const used = clip.clip;
if (used !== undefined) {
  watch([from, to], ([a, z], [wasA, wasZ]) => {
    const B = sdk.engine.block;
    if (!B.isValid(used) || (a === null && z === null)) {
      return;
    }
    try {
      sdk.edits.cuts.showPart(used, a !== wasA ? (a ?? 0) : null, z !== wasZ ? (z ?? length.value) : null);
      sdk.engine.editor.addUndoStep();
    } catch (e) {
      report(sdk, e);
    }
  });
}
let frame = 0;
let back: ReturnType<typeof setInterval> | undefined;
const follow = (): void => {
  frame = requestAnimationFrame(follow);
  if (media.value) {
    now.value = media.value.currentTime;
  }
};
onMounted(() => {
  follow();
  root.value?.focus();
});
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  clearInterval(back);
});
watch(
  () => active,
  (on) => {
    if (on) {
      requestAnimationFrame(() => root.value?.focus());
    } else {
      stop();
      sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
    }
  },
  { flush: 'post' },
);
function ready(): void {
  const m = media.value;
  if (!m) {
    return;
  }
  /* Another clip was opened meanwhile. */ if (Number.isFinite(m.duration)) {
    length.value = m.duration;
  }
  measure();
  m.currentTime = Math.min(length.value, clip.at ?? known.at ?? 0);
}
const go = (s: number): void => {
  if (media.value) {
    now.value = media.value.currentTime = Math.min(length.value, Math.max(0, s));
  }
};
function stop(): void {
  clearInterval(back);
  back = undefined;
  media.value?.pause();
  if (media.value) {
    media.value.playbackRate = 1;
  }
}
const play = (rate = 1): void => {
  const m = media.value;
  if (!m) {
    return;
  }
  clearInterval(back);
  back = undefined;
  m.playbackRate = rate;
  void m.play().catch((e) => report(sdk, e));
};
const toggle = (): void => {
  if (playing.value || back) {
    stop();
  } else {
    play();
  }
};
/** J, K and L. A video element can't play backwards, so J steps back through the frames. */
let rewind = 1;
const forward = (): void => play(playing.value ? Math.min(8, media.value!.playbackRate * 2) : 1);
const reverse = (): void => {
  rewind = back ? Math.min(8, rewind * 2) : 1;
  const speed = rewind;
  stop();
  rewind = speed;
  back = setInterval(() => {
    if (now.value <= 0) {
      stop();
    } else {
      go(media.value!.currentTime - speed / 12);
    }
  }, 1000 / 12);
};
const markIn = (): void => {
  from.value = now.value;
  if (to.value !== null && to.value <= now.value) {
    to.value = null;
  }
};
const markOut = (): void => {
  to.value = now.value;
  if (from.value !== null && from.value >= now.value) {
    from.value = null;
  }
};
const deck = ref<InstanceType<typeof Deck>>();
const view = ref({ from: 0, to: clip.duration || 1 });
// --- what the file has ---
const audio = clip.kind === 'audio';
const sound = ref(audio);
const wave = computed(
  () => audio || (sound.value && (face === 'wave' || sdk.ui.getGlobalStateValue('nle.source.wave', false))),
);
const only = computed(() => audio || (face === 'wave' && sound.value));
watch(sound, (v) => sdk.ui.setGlobalStateValue('nle.source.sound', !audio && v), { immediate: true });
onMounted(() => {
  if (!audio) {
    sdk.engine.runtime.probe(clip.uri).then(
      (i) => {
        sound.value = i.hasAudio;
      },
      () => {},
    );
  }
});
const take = computed<Take>(() =>
  audio ? 'sound' : !sound.value ? 'picture' : sdk.ui.getGlobalStateValue<Take>('nle.source.take', 'both'),
);
const item = (which: Take = take.value): Carried | null =>
  length.value && end.value > start.value
    ? {
        uri: clip.uri,
        kind: clip.kind,
        name: clip.name,
        from: start.value,
        duration: end.value - start.value,
        length: length.value,
        width: clip.width,
        height: clip.height,
        take: which,
        sound: sound.value,
      }
    : null;
// --- size of the picture ---
const screen = ref<HTMLElement>();
const zoom = ref(0);
const natural = ref(clip.width || 1920);
const tallness = ref(clip.height || 1080);
const fit = ref(1);
let sized: ResizeObserver | undefined;
const measure = (): void => {
  const m = media.value;
  const el = screen.value;
  if (m?.videoWidth) {
    natural.value = m.videoWidth;
    tallness.value = m.videoHeight;
  }
  if (el?.clientWidth && m?.videoWidth) {
    fit.value = Math.min(el.clientWidth / m.videoWidth, el.clientHeight / m.videoHeight);
  }
};
onMounted(() => {
  sized = new ResizeObserver(measure);
  sized.observe(screen.value!);
});
onBeforeUnmount(() => sized?.disconnect());
function wheel(e: WheelEvent): void {
  if (!e.ctrlKey && !e.metaKey) {
    return;
  }
  e.preventDefault();
  zoom.value = Math.min(8, Math.max(0.1, (zoom.value || fit.value) * Math.exp(-e.deltaY * 0.004)));
}
// --- markers ---
const M = sdk.edits.markers;
const marks = computed(() => {
  sdk.watchDocument();
  return sdk.ui.hasFeature('markers') ? M.list(clip.uri) : [];
});
const mark = (): void => {
  if (sdk.ui.hasFeature('markers')) {
    markAt(sdk, now.value, clip.uri);
  }
};
const hop = (way: 1 | -1) => (): void => {
  const next = marks.value.map((m) => m.time).filter((s) => (s - now.value) * way > 0.002);
  if (next.length) {
    go(way > 0 ? Math.min(...next) : Math.max(...next));
  }
};
const run = (id: string) => (): unknown => sdk.actions.run(id);
/** The same keys as the timeline, applied to the source. Keys it has no use for go on to the editor. */
function key(e: KeyboardEvent): void {
  const f = 1 / fps.value;
  const far = sdk.shortcuts.getPreset() === 'premiere' ? 5 : 10;
  const id = sdk.shortcuts.match(e);
  const act =
    id &&
    (
      {
        'video.playPause': toggle,
        'timeline.mark-in': markIn,
        'timeline.mark-out': markOut,
        'mark.clip': () => {
          from.value = 0;
          to.value = length.value;
        },
        'timeline.clear-range': () => {
          from.value = to.value = null;
        },
        'mark.clear-in': () => {
          from.value = null;
        },
        'mark.clear-out': () => {
          to.value = null;
        },
        'play.back': reverse,
        'play.stop': stop,
        'play.forward': forward,
        'source.insert': run('source.insert'),
        'source.overwrite': run('source.overwrite'),
        'source.toggle': run('source.toggle'),
        'step.back': () => go(now.value - f),
        'step.forward': () => go(now.value + f),
        'step.back-many': () => go(now.value - far * f),
        'step.forward-many': () => go(now.value + far * f),
        'marker.add': mark,
        'marker.next': hop(1),
        'marker.previous': hop(-1),
        'timeline.zoom.in': () => deck.value?.zoom(1.6),
        'timeline.zoom.out': () => deck.value?.zoom(1 / 1.6),
        'timeline.zoom.fit': () => deck.value?.all(),
        'go.start': () => go(0),
        'go.end': () => go(length.value),
        'go.in': () => go(start.value),
        'go.out': () => go(end.value),
      } as Partial<Record<string, () => unknown>>
    )[id];
  if (!act) {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  void act();
}
</script>
<template>
  <section
    ref="root"
    class="source"
    :class="{ hears: only }"
    tabindex="0"
    :aria-label="t('Source')"
    @keydown="key"
  >
    <div v-show="!only" class="framed" :class="{ ruled: overlaysOf(sdk, 'source').includes('rulers') }">
      <div
        ref="screen"
        class="screen"
        :class="{ zoomed: zoom > 0 }"
        @wheel="wheel"
        @pointerdown="carry(sdk, $event, () => item())"
        @click="toggle"
      >
        <video
          ref="media"
          :style="zoom ? { width: `${natural * zoom}px` } : {}"
          :src="src"
          playsinline
          draggable="false"
          @loadedmetadata="ready"
          @play="playing = true"
          @pause="playing = false"
        />
      </div>
      <Overlay
        v-if="!audio && !sdk.ui.model.phone && overlaysOf(sdk, 'source').length"
        :sdk
        viewer="source"
        :target="media"
        :width="natural"
        :height="tallness"
      />
    </div>
    <Deck
      ref="deck"
      v-model:view="view"
      :sdk
      :length
      :now
      :from
      :to
      :playing
      :uri="clip.uri"
      :wave
      :tall="only"
      :fps
      :start="known.start ?? 0"
      @go="go"
      @from="from = $event"
      @to="to = $event"
    />
    <EditBar
      :sdk
      :now="now"
      :length="end - start"
      :marked="from !== null || to !== null"
      :playing="playing"
      :item
      :video="!audio"
      :sound
      :wave="wave && !only"
      :can-mark="sdk.ui.hasFeature('markers')"
      @play="toggle"
      @in="markIn"
      @out="markOut"
      @clear="from = to = null"
      @wave="sdk.ui.setGlobalStateValue('nle.source.wave', !wave)"
      @mark="mark"
      @back="go(now - 1 / fps)"
      @forward="go(now + 1 / fps)"
      @start="go(start)"
      @end="go(end)"
      ><template #zoom
        ><Zoom
          v-if="!audio && !only && sdk.ui.hasFeature('zoom')"
          :sdk
          :level="zoom || fit"
          :fitted="!zoom"
          @set="zoom = $event" /><OverlayMenu
          v-if="!audio && !only && sdk.ui.hasFeature('overlays') && !sdk.ui.model.phone"
          :sdk
          viewer="source" /></template
    ></EditBar>
  </section>
</template>
