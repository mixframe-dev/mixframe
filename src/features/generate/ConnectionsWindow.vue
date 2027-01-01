<script setup lang="ts">
/** Connect a cloud service with one key, then choose what to use it for. */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { type CloudId, CLOUDS, type Purpose } from '../../ai/services/cloud';
import type { Found } from '../../ai/inference';
import { Icon } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const C = sdk.connections;
const S = C.state;
const t = (s: string): string => sdk.i18n.translate(s);
const root = ref<HTMLElement>();
const at = ref<CloudId | null>(
  S.at ? S.at : S.list.length === 1 ? S.list[0]!.service : C.services.length === 1 ? C.services[0]! : null,
);
const cloud = computed(() => (at.value ? CLOUDS[at.value] : null));
const now = computed(() => (at.value ? C.get(at.value) : undefined));
const key = ref('');
const address = ref('');
const wrong = ref('');
const busy = ref(false);
const changing = ref(false);
const asking = computed(() => !now.value || changing.value);
async function open(id: CloudId): Promise<void> {
  at.value = id;
  key.value = '';
  wrong.value = '';
  changing.value = false;
  address.value = C.get(id)?.baseURL ?? '';
  await nextTick();
  root.value?.querySelector<HTMLInputElement>('form input')?.focus();
  if (C.get(id)) {
    look();
  }
}
const look = (): void => {
  for (const id of scope.value) {
    for (const p of C.purposesOf(id)) {
      void C.offers(id, p.id).catch((e: Error) => {
        wrong.value = e.message;
      });
    }
  }
};
async function connect(): Promise<void> {
  if (!at.value || busy.value) {
    return;
  }
  busy.value = true;
  wrong.value = '';
  try {
    await C.connect(at.value, key.value, address.value);
    key.value = '';
    changing.value = false;
    look();
  } catch (e) {
    wrong.value = (e as Error).name === 'TimeoutError' ? 'The service did not answer' : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
/** One service, or everything that is connected. */
const scope = computed<CloudId[]>(() => (at.value ? [at.value] : S.list.map((c) => c.service)));
const jobs = computed(() =>
  C.purposes.filter((p) => scope.value.some((id) => C.purposesOf(id).some((x) => x.id === p.id))),
);
const used = (p: Purpose): Found | undefined => {
  if (!at.value) {
    return C.using(p);
  }
  const m = now.value?.models?.[p]?.[0];
  return m === undefined
    ? undefined
    : { ...(typeof m === 'string' ? { id: m, label: m } : m), service: at.value };
};
/** Whoever runs it, it is the same model. */
const same = (a: Found | undefined, b: Found): boolean =>
  !!a &&
  a.service === b.service &&
  (a.id === b.id || (a.service === 'huggingface' && a.id.split(':')[0] === b.id));
const offered = (p: Purpose): number =>
  scope.value.reduce((n, id) => n + (S.offers[`${id}/${p}`]?.length ?? 0), 0);
const looking = (p: Purpose): boolean => scope.value.some((id) => S.busy[`${id}/${p}`]);
/** Several hundred models are found by typing, not by scrolling. Services with more than that are asked as someone types. */
const finding = ref<Purpose | null>(null);
const query = ref('');
const found = ref<Found[]>([]);
const seeking = ref(false);
const picking = ref('');
let stop: AbortController | undefined;
watch([finding, query], ([p, text], _, done) => {
  stop?.abort();
  if (!p) {
    return;
  }
  const mine = (stop = new AbortController());
  seeking.value = true;
  const show = (l: Found[]): void => {
    if (!mine.signal.aborted) {
      const u = used(p);
      found.value = (u && !text.trim() && !l.some((m) => same(u, m)) ? [u, ...l] : l).slice(0, 100);
      seeking.value = false;
    }
  };
  const wait = setTimeout(
    () =>
      void C.search(p, text, { ...(at.value ? { service: at.value } : {}), signal: mine.signal }).then(
        show,
        () => show([]),
      ),
    text ? 250 : 0,
  );
  done(() => clearTimeout(wait));
});
/** Who runs the model that is open now. */
const hosts = ref<{ now: string | null; all: { id: string; label: string }[] }>({ now: null, all: [] });
async function whose(p: Purpose): Promise<void> {
  hosts.value = { now: null, all: [] };
  const u = used(p);
  if (!u) {
    return;
  }
  const h = await C.hosts(u.service, p);
  if (finding.value === p) {
    hosts.value = h;
  }
}
const runBy = async (p: Purpose, by: string): Promise<void> => {
  const u = used(p);
  if (!u) {
    return;
  }
  await C.host(u.service, p, by || null);
  await whose(p);
};
async function find(p: Purpose): Promise<void> {
  finding.value = finding.value === p ? null : p;
  query.value = '';
  found.value = [];
  if (finding.value) {
    void whose(p);
  }
  await nextTick();
  root.value?.querySelector<HTMLInputElement>('.find-model input')?.focus();
}
async function choose(p: Purpose, m: Found | null): Promise<void> {
  wrong.value = '';
  if (!m) {
    finding.value = null;
    for (const id of scope.value) {
      await C.choose(id, p, null);
    }
    return;
  }
  const { service, ...model } = m;
  picking.value = `${service}/${m.id}`;
  try {
    await C.choose(service, p, model);
    finding.value = null;
  } catch (e) {
    wrong.value = (e as Error).message;
  } finally {
    picking.value = '';
  }
}
/** Where the settings of a model come from. Shown when it is open, and always when there is something to know. */
const said = (p: Purpose): string[] => {
  const u = used(p);
  return u ? C.said(p, `${u.service}:${u.id}`, finding.value === p) : [];
};
const close = (): void => {
  S.open = false;
};
const remove = (): void => {
  void C.disconnect(at.value!);
  finding.value = null;
  at.value = C.services.length === 1 ? C.services[0]! : null;
};
onMounted(() => {
  if (at.value) {
    void open(at.value);
  } else {
    look();
    root.value?.focus();
  }
});
function press(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key !== 'Escape') {
    return;
  }
  e.preventDefault();
  if (finding.value) {
    finding.value = null;
  } else {
    close();
  }
}
</script>
<template>
  <div class="backdrop" @pointerdown.self="close">
    <section
      ref="root"
      class="dialog connections"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-label="t('AI models')"
      @keydown="press"
    >
      <header>
        <button
          v-if="cloud && C.services.length > 1"
          type="button"
          class="button plain bare"
          :aria-label="t('Back')"
          @click="
            at = null;
            finding = null;
            wrong = '';
            look();
          "
        >
          <Icon name="back" :sdk="sdk" />
        </button>
        <h2>{{ cloud ? cloud.label : t('AI models') }}</h2>
        <button type="button" class="button plain bare" :aria-label="t('Close')" @click="close">
          <Icon name="close" :sdk="sdk" />
        </button>
      </header>
      <p v-if="!cloud && !S.list.length" class="lead">
        {{ t('Connect a service with a key of your own, then choose which models to use.') }}
      </p>
      <template v-if="cloud && asking">
        <form @submit.prevent="connect">
          <label v-if="cloud.address"
            >{{ t('Address')
            }}<input
              v-model="address"
              type="url"
              data-id="cloud-address"
              :placeholder="cloud.address"
              autocomplete="off"
              spellcheck="false"
              required
          /></label>
          <label
            >{{ t('Key')
            }}<input
              v-model="key"
              type="password"
              data-id="cloud-key"
              :placeholder="cloud.keyLike"
              autocomplete="off"
              spellcheck="false"
              :required="!cloud.address"
          /></label>
          <p class="note">
            {{
              t(
                typeof C.options?.keep === 'object'
                  ? 'Requests go from this page to the service.'
                  : C.options?.keep === 'session'
                    ? 'The key stays in this browser until you close the tab, and is only sent to this service.'
                    : 'The key stays in this browser, and is only sent to this service. Don’t do this on a computer you share.',
              )
            }}
            <a v-if="cloud.keys" :href="cloud.keys" target="_blank" rel="noopener">{{ t('Get a key') }}</a>
          </p>
          <p v-if="wrong" class="wrong" role="alert">{{ t(wrong) }}</p>
          <footer>
            <button v-if="changing" type="button" class="button plain" @click="changing = false">
              {{ t('Cancel') }}</button><button
              type="submit"
              class="button accent"
              data-id="cloud-connect"
              :disabled="busy || (!key.trim() && !cloud.address) || (!!cloud.address && !address.trim())"
            >
              <span v-if="busy" class="spinner" />{{ t(busy ? 'Checking' : 'Connect') }}
            </button>
          </footer>
        </form>
      </template>
      <p v-if="wrong && !asking" class="wrong" role="alert">{{ t(wrong) }}</p>
      <div v-if="scope.length && (!cloud || !asking)" class="purposes">
        <div v-for="p in jobs" :key="p.id" class="purpose" :data-purpose="p.id">
          <span
            ><b>{{ t(p.label) }}</b
            ><small>{{ t(p.about) }}</small></span
          >
          <button
            type="button"
            class="button regular"
            :class="{ none: !used(p.id) }"
            :aria-expanded="finding === p.id"
            @click="find(p.id)"
          >
            {{
              used(p.id)?.label || t(looking(p.id) ? 'Looking…' : offered(p.id) ? 'Off' : 'Nothing offered')
            }}
          </button>
          <p v-for="line in said(p.id)" :key="line" class="about-model">{{ line }}</p>
          <div v-if="finding === p.id" class="find-model">
            <label v-if="hosts.all.length > 1" class="run-by"
              ><span>{{ t('Run by') }}</span
              ><select
                data-id="cloud-host"
                :value="hosts.now ?? ''"
                @change="runBy(p.id, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">{{ t('Automatic') }}</option>
                <option v-for="h in hosts.all" :key="h.id" :value="h.id">{{ h.label }}</option>
              </select></label
            ><input
              v-model="query"
              class="search"
              type="search"
              :placeholder="t(scope.includes('huggingface') ? 'Search, or paste a link' : 'Search')"
              :aria-label="t('Search')"
            />
            <div class="found">
              <button
                v-if="used(p.id) && !query"
                type="button"
                class="button plain left"
                data-model=""
                @click="choose(p.id, null)"
              >
                {{ t('Off') }}</button><button
                v-for="m in found"
                :key="`${m.service}/${m.id}`"
                type="button"
                class="button plain left"
                :class="{ active: same(used(p.id), m) }"
                :data-model="m.id"
                :title="m.id"
                :disabled="!!picking"
                @click="choose(p.id, m)"
              >
                {{ m.label }}<span v-if="picking === `${m.service}/${m.id}`" class="spinner" /><em
                  v-if="m.recommended"
                  >{{ t('Recommended') }}</em
                ><small v-if="scope.length > 1">{{
                  m.id.startsWith('spaces/') ? t('Space') : CLOUDS[m.service].label
                }}</small
                ><small v-else-if="m.note || m.label !== m.id">{{ m.note ? t(m.note) : m.id }}</small>
              </button>
              <p v-if="!found.length" class="note">{{ t(seeking ? 'Looking…' : 'Nothing found') }}</p>
            </div>
          </div>
        </div>
      </div>
      <div v-if="!cloud" class="services">
        <h3 v-if="S.list.length">{{ t('Services') }}</h3>
        <button
          v-for="id in C.services"
          :key="id"
          type="button"
          class="service"
          :data-service="id"
          @click="open(id)"
        >
          <span
            ><b>{{ CLOUDS[id].label }}</b
            ><small>{{ t(CLOUDS[id].about) }}</small></span
          ><em v-if="C.get(id)">{{ t('Connected') }}</em
          ><Icon name="back" class="flip" :sdk="sdk" />
        </button>
      </div>
      <template v-if="cloud && !asking">
        <p class="note">{{ t('The service bills whoever the key belongs to each time a model is used.') }}</p>
        <footer>
          <button type="button" class="button plain danger" data-id="cloud-remove" @click="remove">
            {{ t('Disconnect') }}</button><span class="spacer" /><button
            type="button"
            class="button plain"
            data-id="cloud-key-change"
            @click="
              changing = true;
              address = now?.baseURL ?? '';
            "
          >
            {{ t('Change the key') }}</button
          ><button type="button" class="button accent" data-id="cloud-done" @click="close">
            {{ t('Done') }}
          </button>
        </footer>
      </template>
    </section>
  </div>
</template>
