<script setup lang="ts">
import type { Carried } from '../timeline/drag-to-timeline';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { CompleteAssetResult } from '../../scene/api/asset';
import { Area, Icon, report } from '../../editor/components/builder';
import { uploadTo } from './uploads';
import type { Mixframe } from '../../editor/sdk';
import type { AssetLibraryEntry } from '../../editor/api/types';
import { type CardArt, labelOf } from '../../editor/library';

const props = defineProps<{
  sdk: Mixframe;
  entries: (AssetLibraryEntry | string)[];
  onSelect?: (a: CompleteAssetResult) => Promise<void>;
  searchable?: boolean;
}>();
const { sdk } = props;
const { asset } = sdk.engine;
const t = (s: string | string[]): string => sdk.i18n.translate(s);
interface Shelf {
  entry: AssetLibraryEntry;
  sourceId: string;
  title: string;
  assets: CompleteAssetResult[];
  next?: number;
  groups: string[];
}
const shelves = ref<Shelf[]>([]);
const query = ref('');
const group = ref('');
const loading = ref(true);
const busy = ref<string | null>(null);
const list = computed(() =>
  props.entries
    .map((e) => (typeof e === 'string' ? sdk.ui.getAssetLibraryEntry(e) : e))
    .filter((e): e is AssetLibraryEntry => !!e),
);
let run = 0;
const wanted = (l: CompleteAssetResult[]): CompleteAssetResult[] =>
  sdk.ui.hasFeature('extraEffects') ? l : l.filter((a) => !a.meta?.extra);
async function load(): Promise<void> {
  const mine = ++run;
  loading.value = true;
  const jobs = list.value.flatMap((entry) =>
    (typeof entry.sourceIds === 'function' ? entry.sourceIds({}) : entry.sourceIds)
      .filter((s) => asset.findAllSources().includes(s))
      .map(async (sourceId): Promise<Shelf> => {
        const [r, groups] = await Promise.all([
          asset.findAssets(sourceId, {
            query: query.value,
            page: 0,
            perPage: 100,
            ...(group.value ? { groups: [group.value] } : {}),
          }),
          asset.getGroups(sourceId),
        ]);
        const named =
          typeof entry.title === 'function'
            ? entry.title({ sourceId })
            : list.value.length > 1
              ? entry.title
              : undefined;
        return {
          entry,
          sourceId,
          title: named ?? '',
          assets: wanted(r.assets),
          next: r.nextPage,
          groups: sdk.ui.hasFeature('extraEffects') ? groups : groups.filter((g) => g !== 'Extra'),
        };
      }),
  );
  const done = await Promise.allSettled(jobs);
  if (mine !== run) {
    return;
  }
  shelves.value = done.flatMap((d) => {
    if (d.status === 'fulfilled') {
      return [d.value];
    }
    report(sdk, d.reason);
    return [];
  });
  loading.value = false;
}
async function more(s: Shelf): Promise<void> {
  const r = await asset.findAssets(s.sourceId, { query: query.value, page: s.next!, perPage: 100 });
  s.assets.push(...wanted(r.assets));
  s.next = r.nextPage;
}
let timer = 0;
watch(query, () => {
  clearTimeout(timer);
  timer = window.setTimeout(load, 180);
});
watch([group, list, () => sdk.ui.hasFeature('extraEffects'), () => sdk.ui.hasFeature('shaders')], load);
const off = [
  asset.onAssetSourceUpdated(() => void load()),
  asset.onAssetSourceAdded(() => void load()),
  asset.onAssetSourceRemoved(() => void load()),
];
onMounted(load);
onBeforeUnmount(() => {
  run++;
  off.forEach((f) => f());
});
const groups = computed(() => [...new Set(shelves.value.flatMap((s) => s.groups))]);
const allows = (v: AssetLibraryEntry['canAdd'], s: Shelf): boolean =>
  !!(typeof v === 'function' ? v(s.sourceId) : v);
async function choose(s: Shelf, a: CompleteAssetResult): Promise<void> {
  busy.value = a.id;
  try {
    const added = props.onSelect ? await props.onSelect(a) : await asset.apply(s.sourceId, a);
    sdk.engine.editor.addUndoStep();
    // On a phone the sheet covers the timeline, so step aside once there is something new on it.
    if (added !== undefined && sdk.ui.model.phone) {
      sdk.ui.closePanel('ly.img.panel.assetLibrary');
    }
  } catch (e) {
    report(sdk, e);
  } finally {
    busy.value = null;
  }
}
/** One click adds, two open it as the source. Footage waits a moment to tell which it is. */
let waiting: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;
function press(e: MouseEvent, s: Shelf, a: CompleteAssetResult): void {
  const twice = waiting?.id === a.id;
  if (waiting) {
    clearTimeout(waiting.timer);
  }
  waiting = null;
  if (
    props.onSelect ||
    e.detail === 0 ||
    !sdk.ui.hasFeature('sourceMonitor') ||
    (a.meta?.kind !== 'video' && a.meta?.kind !== 'audio')
  ) {
    void choose(s, a);
    return;
  }
  if (twice) {
    open(s, a);
    return;
  }
  waiting = {
    id: a.id,
    timer: setTimeout(() => {
      waiting = null;
      void choose(s, a);
    }, 260),
  };
}
const open = (s: Shelf, a: CompleteAssetResult): void => {
  const m = a.meta!;
  sdk.ui.setGlobalStateValue('nle.viewer', 'source');
  sdk.ui.setGlobalStateValue('nle.source', {
    uri: m.uri,
    kind: m.kind,
    name: label(s, a),
    width: m.width,
    height: m.height,
    duration: Number(m.duration) || undefined,
  });
  if (sdk.ui.model.phone) {
    sdk.ui.closePanel('ly.img.panel.assetLibrary');
  }
};
/** Entries that take uploads share one button; each file goes to the source that accepts its type. */
const uploads = computed(() => shelves.value.filter((s) => allows(s.entry.canAdd, s)));
async function add(): Promise<void> {
  const custom = uploads.value.find((s) => s.entry.onAdd);
  try {
    if (custom) {
      await custom.entry.onAdd!(custom.sourceId);
      return;
    }
    const types = (s: Shelf): string[] => asset.getSupportedMimeTypes(s.sourceId);
    const files = await sdk.utils.pickFiles(uploads.value.flatMap(types).join(','));
    for (const f of files) {
      const s =
        uploads.value.find((u) => types(u).includes(f.type)) ??
        uploads.value.find((u) => types(u).some((m) => m.split('/')[0] === f.type.split('/')[0])) ??
        uploads.value[0]!;
      await uploadTo(sdk, s.sourceId, [f]);
    }
  } catch (e) {
    report(sdk, e);
  }
}
const cardArt = (a: CompleteAssetResult): CardArt | null => sdk.cardOf(a);
const label = (s: Shelf, a: CompleteAssetResult): string => t(s.entry.cardLabel?.(a) ?? labelOf(a));
const length = (a: CompleteAssetResult): string => {
  const d = Number(a.meta?.duration);
  return d ? `${Math.floor(d / 60)}:${String(Math.floor(d % 60)).padStart(2, '0')}` : '';
};
/** Lets the timeline draw what is coming at its real length. */
function lift(a: CompleteAssetResult): void {
  const kind = String(a.meta?.kind ?? '');
  if (!/^(video|audio|image|text|shape)$/.test(kind)) {
    sdk.ui.setGlobalStateValue('nle.lifted', null);
    return;
  }
  const media = /^(video|audio|image)$/.test(kind);
  const what: Carried = {
    kind,
    name: labelOf(a),
    from: 0,
    duration: Number(a.meta?.duration) || (kind === 'video' || kind === 'audio' ? 0 : 5),
    take: 'both',
    sound: kind === 'video',
    safe: !media || sdk.ui.level < 2,
  };
  sdk.ui.setGlobalStateValue('nle.lifted', what);
  if ((kind === 'video' || kind === 'audio') && a.meta?.uri) {
    void sdk.engine.runtime.probe(a.meta.uri).then(
      (i) => {
        if (sdk.ui.getGlobalStateValue('nle.lifted', null) !== null) {
          sdk.ui.setGlobalStateValue('nle.lifted', {
            ...what,
            duration: what.duration || i.duration,
            sound: i.hasAudio,
          });
        }
      },
      () => {},
    );
  }
}
const drag = (e: DragEvent, a: CompleteAssetResult): void => {
  lift(a);
  e.dataTransfer!.setData('application/x-nle-asset', JSON.stringify(a));
  if (a.context.sourceId === 'ly.img.transition') {
    e.dataTransfer!.setData('application/x-nle-cut', '1');
  }
  e.dataTransfer!.effectAllowed = 'all';
};
</script>

<template>
  <div class="library">
    <input
      v-if="searchable"
      v-model="query"
      class="search"
      type="search"
      :placeholder="t('Search')"
      :aria-label="t('Search')"
      @keydown.stop
    />
    <div v-if="groups.length > 1" class="chips">
      <button type="button" :aria-pressed="group === ''" @click="group = ''">{{ t('All') }}</button><button
        v-for="g in groups"
        :key="g"
        type="button"
        :aria-pressed="group === g"
        @click="group = g"
      >
        {{ t(g) }}
      </button>
    </div>
    <button v-if="uploads.length" type="button" class="add" @click="add">
      <Icon name="upload" :sdk="sdk" /><span>{{ t('Upload') }}</span
      ><small>{{ t('or drop files anywhere') }}</small>
    </button>
    <section v-for="s in shelves" :key="s.sourceId" class="shelf">
      <h3 v-if="s.title && shelves.length > 1 && s.assets.length">{{ t(s.title) }}</h3>
      <div class="cards" :style="{ '--columns': s.entry.gridColumns ?? 2 }">
        <Area
          v-for="a in s.assets"
          :key="a.id"
          :sdk
          name="library-card"
          :data="{ asset: a, sourceId: s.sourceId, select: () => choose(s, a) }"
        >
          <div class="card" :class="[a.meta?.kind, s.entry.gridBackgroundType]">
            <button
              type="button"
              draggable="true"
              :disabled="busy === a.id"
              :aria-label="label(s, a)"
              :title="a.meta?.kind === 'video' || a.meta?.kind === 'audio' ? label(s, a) : undefined"
              :data-about="
                sdk.ui.hasFeature('sourceMonitor') && (a.meta?.kind === 'video' || a.meta?.kind === 'audio')
                  ? t('Click to add it. Double-click to open it as the source and pick a part')
                  : undefined
              "
              @click="press($event, s, a)"
              @dragstart="drag($event, a)"
              @dragend="sdk.ui.setGlobalStateValue('nle.lifted', null)"
            >
              <img
                v-if="a.meta?.thumbUri || a.meta?.kind === 'image'"
                :src="sdk.engine.editor.getAbsoluteURI((a.meta?.thumbUri ?? a.meta?.uri)!)"
                alt=""
                loading="lazy"
                draggable="false"
              />
              <video
                v-else-if="a.meta?.kind === 'video'"
                :src="`${sdk.engine.editor.getAbsoluteURI(a.meta.uri!)}#t=0.5`"
                muted
                preload="metadata"
                playsinline
                @mouseenter="($event.target as HTMLVideoElement).play().catch(() => {})"
                @mouseleave="($event.target as HTMLVideoElement).pause()"
              />
              <span v-else-if="cardArt(a)" class="art" :class="cardArt(a)!.class" :style="cardArt(a)!.style"
                ><i /><b />{{ cardArt(a)!.text }}</span
              >
              <Icon v-else :name="a.meta?.kind === 'audio' ? 'audio' : 'media'" :sdk="sdk" />
              <em v-if="length(a)">{{ length(a) }}</em><span v-if="busy === a.id" class="spinner" />
            </button>
            <span v-if="a.meta?.kind !== 'text'" class="name" :title="label(s, a)">{{ label(s, a) }}</span>
            <button
              v-if="
                sdk.ui.hasFeature('sourceMonitor') && (a.meta?.kind === 'video' || a.meta?.kind === 'audio')
              "
              type="button"
              class="open"
              :aria-label="t('Open in source')"
              :title="t('Open in source to pick a part')"
              @click="open(s, a)"
            >
              <Icon name="film" :sdk="sdk" />
            </button>
            <button
              v-if="allows(s.entry.canRemove, s)"
              type="button"
              class="remove"
              :aria-label="t('Remove')"
              @click="asset.removeAssetFromSource(s.sourceId, a.id)"
            >
              <Icon name="close" :sdk="sdk" />
            </button>
          </div>
        </Area>
      </div>
      <button v-if="s.next !== undefined" type="button" class="button regular" @click="more(s)">
        {{ t('Show more') }}
      </button>
    </section>
    <p v-if="!loading && query && shelves.every((s) => !s.assets.length)" class="note">
      {{ t('Nothing matches “{query}”').replace('{query}', query) }}
    </p>
  </div>
</template>
