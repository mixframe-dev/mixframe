<script setup lang="ts">
/** The first page of a suite: its editors, and the latest work in all of them. */
import { computed, onBeforeUnmount, ref } from 'vue';
import { InternationalizationAPI } from '../../editor/api/i18n';
import { readTheme, variablesOf } from '../../editor/theme/theme';
import type { SuiteApp } from './apps';
import type { Suite } from './index';
import type { Recent } from './recents';

const { suite } = defineProps<{ suite: Suite }>();
const { config, apps, state, recents } = suite;
const i18n = new InternationalizationAPI();
if (config.i18n) {
  i18n.setTranslations(config.i18n);
}
if (config.locale) {
  i18n.setLocale(config.locale);
}
const t = (s: string): string => i18n.translate(s);

const theme = readTheme(config.theme ?? 'dark');
const system = matchMedia('(prefers-color-scheme: light)');
const bright = ref(system.matches);
const follow = (): void => {
  bright.value = system.matches;
};
system.addEventListener('change', follow);
onBeforeUnmount(() => system.removeEventListener('change', follow));
const mode = computed(() =>
  theme.mode === 'system' ? (bright.value ? 'light' : 'dark') : (theme.mode ?? 'dark'),
);
const colors = computed(() => variablesOf(theme, mode.value.startsWith('light')));

const appOf = (id: string): SuiteApp => apps.find((a) => a.id === id)!;
// What went wrong shows on the page.
const open = (id: string, r?: Recent): void =>
  void suite.open(id, r && { place: r.place, id: r.project.id }).catch(() => {});
const over = ref(false);
function drop(e: DragEvent): void {
  over.value = false;
  void suite.drop([...(e.dataTransfer?.files ?? [])]).catch(() => {});
}
const when = (p: Recent['project']): string =>
  p.updatedAt
    ? new Date(p.updatedAt).toLocaleDateString(i18n.getLocale(), { day: 'numeric', month: 'short' })
    : '';
</script>

<template>
  <div
    class="editor suite"
    :style="colors"
    :data-theme="mode"
    @dragover="$event.dataTransfer?.types.includes('Files') && ($event.preventDefault(), (over = true))"
    @dragleave.self="over = false"
    @drop.prevent="drop"
  >
    <div v-if="over" class="dropzone">{{ t('Drop to open') }}</div>
    <main :inert="state.opening !== null">
      <h1>{{ config.title ?? t('What do you want to make?') }}</h1>
      <p v-if="state.message" class="suite-problem" role="alert">{{ t(state.message) }}</p>
      <div class="suite-apps">
        <button
          v-for="app in apps"
          :key="app.id"
          type="button"
          class="suite-app"
          :class="{ opening: state.opening === app.id }"
          :data-app="app.id"
          @click="open(app.id)"
        >
          <!-- eslint-disable-next-line vue/no-v-html -- drawings come with the app or from the host, never from people -->
          <svg v-if="app.art" viewBox="0 0 320 180" aria-hidden="true" v-html="app.art" />
          <span class="suite-words"
            ><b>{{ t(app.label) }}</b
            ><small>{{ t(app.about) }}</small></span
          >
          <span v-if="state.opening === app.id" class="spinner" />
        </button>
      </div>
      <section v-if="recents.state.list.length">
        <h2>{{ t('Recent') }}</h2>
        <div class="suite-recents">
          <button
            v-for="r in recents.state.list"
            :key="`${r.app}/${r.place}/${r.project.id}`"
            type="button"
            :data-recent="r.project.id"
            @click="open(r.app, r)"
          >
            <span class="suite-shot"><img v-if="r.project.thumbUri" :src="r.project.thumbUri" alt="" /></span>
            <b :title="r.project.name">{{ r.project.name }}</b>
            <small>{{ [t(appOf(r.app).label), when(r.project)].filter(Boolean).join(', ') }}</small>
          </button>
        </div>
      </section>
    </main>
  </div>
</template>
