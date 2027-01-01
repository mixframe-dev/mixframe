<script setup lang="ts">
/** One video for every line of a table. */
import { computed, ref, shallowRef } from 'vue';
import { parseTable, type TemplateValues } from '../../scene/templates/templates';
import { zip } from '../../core/files/zip';
import { Icon, report } from '../../editor/components/builder';
import type { ExportItem } from '../../editor/services/export-queue';
import type { Mixframe } from '../../editor/sdk';
const { sdk } = defineProps<{ sdk: Mixframe }>();
const T = sdk.edits.templates;
const t = (s: string): string => sdk.i18n.translate(s);
const rows = shallowRef<Record<string, string>[]>([]);
const media = shallowRef(new Map<string, string>());
const format = ref('video/mp4');
const made = shallowRef<{ name: string; item: ExportItem }[]>([]);
const problem = ref('');
const fields = computed(() => {
  sdk.watchDocument();
  return T.fields();
});
const columns = computed(() => Object.keys(rows.value[0] ?? {}));
const NAME = /^(file ?name|name|id)$/i;
const fieldOf = (c: string) =>
  fields.value.find((f) => f.name === c) ??
  fields.value.find((f) => f.name.toLowerCase() === c.toLowerCase());
const known = computed(() => columns.value.filter(fieldOf));
const spare = computed(() => columns.value.filter((c) => !fieldOf(c)));
const files = computed(() => [
  ...new Set(
    rows.value.flatMap((r) =>
      known.value
        .filter((c) => fieldOf(c)!.kind === 'media')
        .map((c) => r[c]!)
        .filter((v) => v && !/^(https?:|\/|data:)/.test(v)),
    ),
  ),
]);
const missing = computed(() => files.value.filter((f) => !media.value.has(f.toLowerCase())));
async function open(): Promise<void> {
  try {
    const [f] = await sdk.utils.pickFiles('.csv,.tsv,.txt', false);
    if (f) {
      take(await f.text());
    }
  } catch (e) {
    report(sdk, e);
  }
}
function take(text: string): void {
  problem.value = '';
  made.value = [];
  try {
    rows.value = parseTable(text);
  } catch (e) {
    problem.value = (e as Error).message;
  }
}
async function add(): Promise<void> {
  try {
    const m = new Map(media.value);
    for (const f of await sdk.utils.pickFiles('image/*,video/*,audio/*')) {
      m.set(f.name.toLowerCase(), URL.createObjectURL(f));
    }
    media.value = m;
  } catch (e) {
    report(sdk, e);
  }
}
const cell = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v);
const quote = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** A table with the right columns, filled with what the template says now. */
function sample(): void {
  const f = fields.value;
  const say = (v: unknown): string =>
    typeof v === 'object' && v
      ? 'name' in v
        ? String(v.name)
        : `#${['r', 'g', 'b']
            .map((k) =>
              Math.round((v as Record<string, number>)[k]! * 255)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')}`
      : /^(blob|data):/.test(String(v))
        ? ''
        : String(v);
  void sdk.utils.downloadFile(
    new Blob(
      [`${f.map((x) => quote(x.name)).join(',')}\n${f.map((x) => quote(cell(say(x.value)))).join(',')}\n`],
      { type: 'text/csv' },
    ),
    'text/csv' as never,
    'template.csv',
  );
}
const valuesOf = (r: Record<string, string>): TemplateValues =>
  Object.fromEntries(
    known.value.flatMap((c) => {
      const f = fieldOf(c)!;
      const v = r[c]!;
      if (v === '') {
        return [];
      }
      const uri = f.kind === 'media' ? media.value.get(v.toLowerCase()) : undefined;
      return [[f.name, uri ? { uri, kind: kindOf(v) } : v]];
    }),
  );
const kindOf = (n: string): string | undefined =>
  /\.(mp4|mov|webm|m4v|mkv)$/i.test(n)
    ? 'video'
    : /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(n)
      ? 'image'
      : /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(n)
        ? 'audio'
        : undefined;
async function peek(i: number): Promise<void> {
  try {
    await T.fill(valuesOf(rows.value[i]!));
    sdk.engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
async function make(): Promise<void> {
  problem.value = '';
  const { block: B, runtime } = sdk.engine;
  const page = sdk.edits.page()!;
  const mimeType = format.value;
  const ext = (
    { 'video/mp4': 'mp4', 'video/webm': 'webm', 'image/gif': 'gif', 'image/png': 'png' } as Record<
      string,
      string
    >
  )[mimeType]!;
  const key =
    columns.value.find((c) => /^file ?name$/i.test(c)) ??
    columns.value.find((c) => NAME.test(c)) ??
    columns.value[0]!;
  const taken = new Set<string>();
  const list: { name: string; item: ExportItem }[] = [];
  const ready: { snapshot: Awaited<ReturnType<typeof T.snapshot>>; name: string }[] = [];
  for (const [i, r] of rows.value.entries()) {
    let name =
      (r[key] ?? '')
        .replace(/\.\w{2,4}$/, '')
        .replace(/[\\/:*?"<>|\n]+/g, ' ')
        .trim()
        .slice(0, 60) || `Video ${i + 1}`;
    const base = name;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      name = `${base} ${n}`;
    }
    taken.add(name.toLowerCase());
    try {
      ready.push({ snapshot: await T.snapshot(valuesOf(r)), name: `${name}.${ext}` });
    } catch (e) {
      problem.value = `${t('Row')} ${i + 1}: ${(e as Error).message}`;
      return;
    }
  }
  const middle = B.getDuration(page) / 2;
  for (const { snapshot, name } of ready) {
    list.push({
      name,
      item: sdk.exports.add(name, name, ({ signal, progress }) =>
        ext === 'png'
          ? runtime.exportImage(page, { snapshot, time: middle })
          : runtime.exportVideo(page, {
              mimeType: mimeType as 'video/mp4',
              snapshot,
              abortSignal: signal,
              onProgress: (_r, d, n) => progress(d / n),
            }),
      ),
    });
  }
  made.value = list;
}
const done = computed(() => made.value.filter((m) => m.item.status === 'done').length);
const over = computed(
  () => made.value.length > 0 && made.value.every((m) => !['waiting', 'running'].includes(m.item.status)),
);
async function saveAll(): Promise<void> {
  try {
    await sdk.utils.downloadFile(
      await zip(made.value.filter((m) => m.item.file).map((m) => ({ name: m.name, data: m.item.file! }))),
      'application/zip' as never,
      'videos.zip',
    );
  } catch (e) {
    report(sdk, e);
  }
}
</script>
<template>
  <div class="batch">
    <p class="note">
      {{ t('Each line of a table becomes a video. The first line names the parts to fill in.') }}
    </p>
    <div class="pair">
      <button type="button" class="button regular" data-id="table" @click="open">
        <Icon name="upload" :sdk="sdk" />{{ t(rows.length ? 'Another table' : 'Open a .csv table') }}</button
      ><button type="button" class="button plain" data-id="sample" :disabled="!fields.length" @click="sample">
        {{ t('Get a blank one') }}
      </button>
    </div>
    <textarea
      v-if="!rows.length"
      rows="3"
      :placeholder="t('…or paste rows from a spreadsheet')"
      @keydown.stop
      @paste.prevent="take($event.clipboardData?.getData('text/plain') ?? '')"
    />
    <p v-if="problem" class="note error" role="alert">{{ problem }}</p>
    <template v-if="rows.length">
      <p class="note">
        <b>{{ rows.length }}</b> {{ t(rows.length === 1 ? 'line' : 'lines') }} · {{ t('Fills in') }}
        {{ known.join(', ') || t('nothing')
        }}<template v-if="spare.length"
          ><br />{{ t('Not in this template') }}: {{ spare.join(', ') }}</template
        >
      </p>
      <button
        v-if="files.length"
        type="button"
        class="button"
        :class="missing.length ? 'accent' : 'regular'"
        data-id="files"
        @click="add"
      >
        <Icon name="media" :sdk="sdk" />{{
          missing.length ? `${t('Add files')} (${missing.length})` : t('All files are here')
        }}
      </button>
      <ol class="batch-rows">
        <li v-for="(r, i) in rows.slice(0, 50)" :key="i">
          <button type="button" :title="t('Show it in the picture')" @click="peek(i)">
            <small>{{ i + 1 }}</small>{{
              known
                .slice(0, 3)
                .map((c) => r[c])
                .filter(Boolean)
                .join(' · ')
            }}
          </button>
        </li>
      </ol>
      <label class="mic"
        >{{ t('Format')
        }}<select v-model="format" @keydown.stop>
          <option value="video/mp4">{{ t('MP4 video') }}</option>
          <option value="video/webm">{{ t('WebM video') }}</option>
          <option value="image/gif">GIF</option>
          <option value="image/png">{{ t('A picture from the middle') }}</option>
        </select></label
      >
      <button
        type="button"
        class="button accent large"
        data-id="make"
        :disabled="!known.length || missing.length > 0 || (made.length > 0 && !over)"
        @click="make"
      >
        {{ made.length && !over ? `${done} / ${made.length}` : `${t('Make')} ${rows.length}` }}
      </button>
      <button v-if="done && over" type="button" class="button regular" data-id="save-all" @click="saveAll">
        {{ t('Save all as .zip') }}
      </button>
    </template>
  </div>
</template>
