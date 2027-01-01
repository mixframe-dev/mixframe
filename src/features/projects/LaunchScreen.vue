<script setup lang="ts">
/** The first screen: the work on the right, ways to start on the left. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { fleeting } from '../../editor/components/fleeting';
import type { ProjectInfo } from '../../storage/storage';
import { Icon, report } from '../../editor/components/builder';
import type { Shelf } from './home';
import { PRESETS } from '../../editor/state/presets';
import type { Mixframe } from '../../editor/sdk';
interface Entry {
  shelf: Shelf;
  p: ProjectInfo;
}
const { sdk } = defineProps<{ sdk: Mixframe }>();
const { home, ui } = sdk;
const S = home.state;
const VIEW = 'nle.home';
const t = (s: string): string => sdk.i18n.translate(s);
const go = async (f: () => Promise<unknown>): Promise<void> => {
  try {
    await f();
  } catch (e) {
    report(sdk, e);
  }
};
const kept = ((): { list?: boolean; by?: 'date' | 'name' } => {
  try {
    return JSON.parse(localStorage.getItem(VIEW) ?? '{}');
  } catch {
    return {};
  }
})();
const list = ref(!!kept.list);
const by = ref<'date' | 'name'>(kept.by ?? 'date');
const at = ref<string | null>(null);
const query = ref('');
const root = ref<HTMLElement>();
const over = fleeting(false);
const keep = (): void => {
  try {
    localStorage.setItem(VIEW, JSON.stringify({ list: list.value, by: by.value }));
  } catch {
    /* Storage is off here. */
  }
};
const starters = computed(() => home.options.starters ?? []);
const title = computed(() => home.options.title ?? t('Projects'));
const many = computed(() => S.shelves.length > 1);
const all = computed<Entry[]>(() =>
  S.shelves.flatMap((shelf) => (shelf.access === 'ready' ? shelf.projects.map((p) => ({ shelf, p })) : [])),
);
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return all.value
    .filter((e) => (!at.value || e.shelf.place.id === at.value) && e.p.name.toLowerCase().includes(q))
    .sort((a, b) =>
      list.value && by.value === 'name'
        ? a.p.name.localeCompare(b.p.name, undefined, { numeric: true })
        : (b.p.updatedAt ?? '').localeCompare(a.p.updatedAt ?? ''),
    );
});
const place = computed(() => S.shelves.find((s) => s.place.id === at.value));
const failed = computed(() =>
  S.shelves.filter((s) => s.state === 'failed' && (!at.value || s.place.id === at.value)),
);
const looking = computed(() => S.shelves.some((s) => s.state === 'loading'));
/** Nothing of their own yet: the example gets the room. */
const first = computed(() => !all.value.length && !at.value && !looking.value && !failed.value.length);
const hero = computed(() => (first.value ? starters.value[0] : undefined));
const rest = computed(() =>
  at.value || query.value ? [] : first.value ? starters.value.slice(1) : starters.value,
);
const level = computed(() => {
  void ui.model.preset;
  return ui.getPreset();
});
const aboutLevel = (p: (typeof PRESETS)[number]): string => sdk.product.modes?.[p.id] ?? p.about;
const about = computed(() => aboutLevel(PRESETS.find((p) => p.id === level.value)!));
const when = (p: ProjectInfo): string => {
  if (!p.updatedAt) {
    return '';
  }
  const d = new Date(p.updatedAt);
  const ago = (Date.now() - d.getTime()) / 6e4;
  const where = sdk.i18n.getLocale?.() ?? 'en';
  const f = new Intl.RelativeTimeFormat(where, { numeric: 'auto' });
  return ago < 1
    ? t('Just now')
    : ago < 60
      ? f.format(-Math.round(ago), 'minute')
      : ago < 1440
        ? f.format(-Math.round(ago / 60), 'hour')
        : ago < 10080
          ? f.format(-Math.round(ago / 1440), 'day')
          : d.toLocaleDateString(where, { day: 'numeric', month: 'short', year: 'numeric' });
};
const visit = (s: Shelf): Promise<void> =>
  go(async () => {
    await home.choose(s);
    if (s.access === 'ready') {
      at.value = s.place.id;
    }
  });

const menu = ref<(Entry & { x: number; y: number }) | null>(null);
const box = ref<HTMLElement>();
const naming = ref<string | null>(null);
const id = (e: Entry): string => `${e.shelf.place.id}/${e.p.id}`;
async function options(ev: MouseEvent, e: Entry): Promise<void> {
  ev.preventDefault();
  const host = root.value!.closest('.editor')!.getBoundingClientRect();
  const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  const hand = ev.type === 'contextmenu';
  menu.value = {
    ...e,
    x: (hand ? ev.clientX : r.right) - host.left,
    y: (hand ? ev.clientY : r.bottom + 4) - host.top,
  };
  await nextTick();
  const b = box.value!;
  menu.value = {
    ...menu.value,
    x: Math.max(6, Math.min(menu.value.x - (hand ? 0 : b.offsetWidth), host.width - b.offsetWidth - 6)),
    y: Math.min(menu.value.y, host.height - b.offsetHeight - 6),
  };
  b.querySelector('button')?.focus();
}
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === 'Escape') {
    menu.value = null;
    return;
  }
  const to = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!to) {
    return;
  }
  e.preventDefault();
  const l = [...box.value!.querySelectorAll('button')];
  const i = l.indexOf((box.value!.getRootNode() as ShadowRoot).activeElement as HTMLButtonElement);
  l[(i + to + l.length) % l.length]?.focus();
}
async function rename(e: Entry): Promise<void> {
  menu.value = null;
  naming.value = id(e);
  await nextTick();
  const i = root.value?.querySelector<HTMLInputElement>('.item input');
  i?.focus();
  i?.select();
}
function named(ev: Event, e: Entry): void {
  if (naming.value === null) {
    return;
  }
  naming.value = null;
  void go(() => home.rename(e.shelf, e.p, (ev.target as HTMLInputElement).value));
}
function drop(e: DragEvent): void {
  over.value = false;
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) {
    void go(() => home.drop(files));
  }
}
const away = (e: Event): void => {
  if (menu.value && !e.composedPath().includes(box.value!)) {
    menu.value = null;
  }
};
onMounted(() => {
  root.value?.focus({ preventScroll: true });
  window.addEventListener('pointerdown', away, true);
});
onBeforeUnmount(() => window.removeEventListener('pointerdown', away, true));
</script>
<template>
  <div
    ref="root"
    class="launch"
    :class="{ over }"
    role="region"
    :aria-label="title"
    :aria-busy="!!S.busy"
    tabindex="-1"
    @keydown.stop
    @dragover.prevent.stop="over = !!$event.dataTransfer?.types.includes('Files')"
    @dragleave.self="over = false"
    @drop.prevent.stop="drop"
  >
    <template v-if="S.ready">
      <aside class="side" :inert="!!S.busy">
        <button
          v-if="sdk.config.suite"
          type="button"
          class="button plain suite-back"
          data-id="suite-home"
          @click="go(() => sdk.actions.run('suite.home'))"
        >
          <Icon name="back" :sdk="sdk" />{{ t('All apps') }}
        </button>
        <h1>{{ title }}</h1>
        <div class="start">
          <button
            type="button"
            class="button accent"
            data-id="launch-new"
            @click="go(() => sdk.actions.run('project.setup'))"
          >
            {{ t('New project') }}
          </button>
          <button type="button" class="button regular" data-id="launch-file" @click="go(() => home.read())">
            {{ t('Open project') }}
          </button>
          <button
            v-if="sdk.actions.get('image.open')"
            type="button"
            class="button regular"
            data-id="launch-picture"
            @click="go(() => sdk.actions.run('image.open'))"
          >
            {{ t('Open a picture') }}
          </button>
        </div>
        <nav v-if="many" :aria-label="t('Projects')">
          <button type="button" :aria-current="at === null" @click="at = null">
            <Icon name="watch" :sdk="sdk" /><span>{{ t('Recent') }}</span>
          </button>
          <button
            v-for="s in S.shelves"
            :key="s.place.id"
            type="button"
            :data-place="s.place.id"
            :aria-current="at === s.place.id"
            :title="t(s.place.about ?? '')"
            @click="visit(s)"
          >
            <Icon :name="s.place.icon ?? 'save'" :sdk="sdk" /><span>{{ s.where ?? t(s.place.label) }}</span>
          </button>
        </nav>
        <div v-if="home.options.interfaces !== false" class="levels">
          <h2 id="launch-levels">{{ t('Interface') }}</h2>
          <div class="switch" role="tablist" aria-labelledby="launch-levels">
            <button
              v-for="p in PRESETS"
              :key="p.id"
              type="button"
              role="tab"
              :aria-selected="level === p.id"
              :data-level="p.id"
              :title="t(aboutLevel(p))"
              @click="home.level(p.id)"
            >
              {{ t(p.label) }}
            </button>
          </div>
          <p>{{ t(about) }}</p>
        </div>
      </aside>
      <main :inert="!!S.busy">
        <div class="stage" :class="{ first }">
          <template v-if="hero">
            <button type="button" class="hero" :data-starter="hero.id" @click="go(() => home.begin(hero))">
              <span class="shot"
                ><img v-if="hero.thumbUri" :src="hero.thumbUri" alt="" /><Icon v-else name="play" :sdk="sdk"
              /></span>
              <span class="caption"
                ><span
                  ><b>{{ t(hero.name) }}</b
                  ><small v-if="hero.about">{{ t(hero.about) }}</small></span
                ><span class="button regular">{{ t('Open demo project') }}</span></span
              >
            </button>
          </template>
          <template v-else>
            <header>
              <h2>{{ place ? (place.where ?? t(place.place.label)) : t('Recent') }}</h2>
              <template v-if="all.length">
                <input
                  v-model="query"
                  class="search"
                  type="search"
                  :placeholder="t('Search')"
                  :aria-label="t('Search projects')"
                />
                <div class="views" role="group" :aria-label="t('View')">
                  <button
                    type="button"
                    class="button plain bare"
                    :aria-pressed="!list"
                    :title="t('Grid')"
                    :aria-label="t('Grid')"
                    data-id="view-grid"
                    @click="
                      list = false;
                      keep();
                    "
                  >
                    <Icon name="grid" :sdk="sdk" /></button
                  ><button
                    type="button"
                    class="button plain bare"
                    :aria-pressed="list"
                    :title="t('List')"
                    :aria-label="t('List')"
                    data-id="view-list"
                    @click="
                      list = true;
                      keep();
                    "
                  >
                    <Icon name="rows" :sdk="sdk" />
                  </button>
                </div>
              </template>
            </header>
            <p v-for="s in failed" :key="s.place.id" class="note bad">
              {{ t(s.place.label) }}: {{ s.message }}
              <button type="button" class="link" @click="home.refresh(s)">{{ t('Try again') }}</button>
            </p>
            <div v-if="shown.length" class="entries" :class="{ list, many }">
              <div v-if="list" class="columns">
                <button
                  type="button"
                  :aria-pressed="by === 'name'"
                  @click="
                    by = 'name';
                    keep();
                  "
                >
                  {{ t('Name') }}</button><span v-if="many">{{ t('Location') }}</span
                ><button
                  type="button"
                  :aria-pressed="by === 'date'"
                  @click="
                    by = 'date';
                    keep();
                  "
                >
                  {{ t('Last edited') }}
                </button>
              </div>
              <div
                v-for="e in shown"
                :key="id(e)"
                class="item"
                :data-project="e.p.id"
                @contextmenu="options($event, e)"
              >
                <button
                  type="button"
                  class="open"
                  :aria-label="`${t('Open')} ${e.p.name}`"
                  @click="go(() => home.open(e.shelf, e.p.id))"
                >
                  <span class="shot"
                    ><img v-if="e.p.thumbUri" :src="e.p.thumbUri" alt="" /><Icon
                      v-else
                      name="media"
                      :sdk="sdk"
                  /></span>
                </button>
                <input
                  v-if="naming === id(e)"
                  type="text"
                  :value="e.p.name"
                  :aria-label="t('Name')"
                  spellcheck="false"
                  @keydown.stop="
                    $event.key === 'Enter'
                      ? ($event.target as HTMLElement).blur()
                      : $event.key === 'Escape' && (naming = null)
                  "
                  @blur="named($event, e)"
                />
                <b v-else :title="e.p.name">{{ e.p.name }}</b>
                <small v-if="many" class="where"
                  ><Icon :name="e.shelf.place.icon ?? 'save'" :sdk="sdk" /><span>{{
                    e.shelf.where ?? t(e.shelf.place.label)
                  }}</span></small
                >
                <small class="when">{{ when(e.p) }}</small>
                <button
                  type="button"
                  class="button plain bare more"
                  :title="t('Rename or delete')"
                  :aria-label="`${t('Options for')} ${e.p.name}`"
                  aria-haspopup="menu"
                  @click="options($event, e)"
                >
                  <Icon name="more" :sdk="sdk" />
                </button>
              </div>
            </div>
            <p v-else-if="looking" class="note"><span class="spinner" />{{ t('Looking for projects') }}</p>
            <p v-else-if="query" class="note">{{ t('No project has that in its name.') }}</p>
            <p v-else-if="!failed.length" class="note">
              {{ t(at ? 'Nothing here yet. New projects you save here will show up.' : 'No projects yet.') }}
            </p>
          </template>
          <template v-if="rest.length">
            <h2 class="examples">{{ t('Examples') }}</h2>
            <div class="entries">
              <div v-for="s in rest" :key="s.id" class="item">
                <button
                  type="button"
                  class="open"
                  :data-starter="s.id"
                  :aria-label="`${t('Open')} ${t(s.name)}`"
                  @click="go(() => home.begin(s))"
                >
                  <span class="shot"
                    ><img v-if="s.thumbUri" :src="s.thumbUri" alt="" /><Icon v-else name="play" :sdk="sdk"
                  /></span></button
                ><b>{{ t(s.name) }}</b
                ><small class="when">{{ t(s.about ?? '') }}</small>
              </div>
            </div>
          </template>
          <p v-if="first" class="note tip-line">
            {{
              t(
                sdk.product.media
                  ? 'Or drop a picture or a project file here to start with your own.'
                  : 'Or drop video, sound or a project file here to start with your own.',
              )
            }}
          </p>
          <p v-if="!S.shelves.length" class="note" data-id="unkept">
            {{
              t(
                'Projects can’t be kept on this page. To keep your work, use Project, Save with media inside.',
              )
            }}
          </p>
        </div>
      </main>
    </template>
    <div v-if="S.busy || !S.ready" class="wait" role="status">
      <span class="spinner" />{{ t(S.busy || 'Loading') }}
    </div>
    <Teleport v-if="menu" :to="root!.closest('.editor')!">
      <div
        ref="box"
        class="menu context sequence-menu"
        role="menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @keydown="key"
        @contextmenu.prevent
      >
        <button
          type="button"
          role="menuitem"
          class="button plain left"
          data-id="open"
          @click="
            (({ shelf, p }) => {
              menu = null;
              go(() => home.open(shelf, p.id));
            })(menu)
          "
        >
          <span class="label">{{ t('Open') }}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          class="button plain left"
          data-id="rename"
          @click="rename(menu)"
        >
          <span class="label">{{ t('Rename') }}</span>
        </button>
        <hr />
        <button
          type="button"
          role="menuitem"
          class="button plain left danger"
          data-id="delete"
          @click="
            (({ shelf, p }) => {
              menu = null;
              go(() => home.remove(shelf, p));
            })(menu)
          "
        >
          <span class="label">{{ t('Delete') }}</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>
