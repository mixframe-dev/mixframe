<script setup lang="ts">
/** Where the code of a shader is written. What compiles is on the clip a moment later; what doesn't says where it goes wrong. */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { choices, type InputField, nameOf } from '../../core/schema/fields';
import {
  kindsOf,
  problemsOf,
  readShader,
  settingsOf,
  type ShaderKind,
  type ShaderProblem,
} from '../../scene/effects/shaders';
import { Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import { EXAMPLES } from './shaders';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const { ui, engine, edits: E } = sdk;
const t = (s: string): string => sdk.i18n.translate(s);
const id = computed(() => {
  sdk.watchDocument();
  return ui.getGlobalStateValue<string>('nle.shader', '');
});
const found = computed(() => {
  sdk.watchDocument();
  return E.shaders.list().find((p) => p.id === id.value);
});
const area = ref<HTMLTextAreaElement>();
const gutter = ref<HTMLElement>();
const code = ref('');
const name = ref('');
const problems = ref<ShaderProblem[]>([]);
const kind = computed<ShaderKind>(() => (found.value ? kindsOf(found.value.definition)[0]! : 'effect'));
const lines = computed(() => code.value.split('\n').length);
const bad = computed(() => new Set(problems.value.map((p) => p.line)));
const written = computed(() => found.value?.code !== undefined);
/** What this panel last wrote, to tell its own changes from an undo or someone else's. */
let mine = '';
let timer = 0;
let dirty = false;
watch(
  [id, () => found.value?.code, () => found.value?.label],
  () => {
    const p = found.value;
    if (!p) {
      return;
    }
    name.value = p.label;
    const c = p.code ?? p.definition.passes.map((x) => x.source).join('\n\n');
    if (c !== mine || code.value === '') {
      mine = c;
      code.value = c;
      problems.value = [];
    }
  },
  { immediate: true },
);
function check(): void {
  clearTimeout(timer);
  const p = found.value;
  if (!p || !written.value || code.value === mine) {
    return;
  }
  try {
    const { definition: d } = readShader(code.value, { kind: kind.value, before: settingsOf(p) });
    const l = problemsOf(d, kind.value);
    problems.value = l;
    if (l.length) {
      return;
    }
    E.shaders.write({ id: p.id, code: code.value, kind: kind.value });
    mine = code.value;
    dirty = true;
  } catch (e) {
    problems.value = [{ pass: '', line: null, message: (e as Error).message }];
  }
}
const typed = (): void => {
  clearTimeout(timer);
  timer = window.setTimeout(check, 350);
};
function settle(): void {
  check();
  if (dirty) {
    dirty = false;
    engine.editor.addUndoStep();
  }
}
function rename(): void {
  const p = found.value;
  const n = name.value.trim();
  if (!p || !n || n === p.label) {
    if (p) {
      name.value = p.label;
    }
    return;
  }
  E.shaders.replace(p.id, p.definition, { label: n, code: p.code, settings: p.settings });
  engine.editor.addUndoStep();
}
function start(e: Event): void {
  const s = e.target as HTMLSelectElement;
  const x = EXAMPLES[kind.value].find((y) => y.id === s.value);
  s.value = '';
  if (!x) {
    return;
  }
  settle();
  try {
    E.shaders.write({ id: id.value, code: x.code, settings: x.settings, kind: kind.value });
    mine = code.value = x.code;
    problems.value = [];
    engine.editor.addUndoStep();
  } catch (err) {
    report(sdk, err);
  }
}
// --- its controls ---
const settings = computed(() =>
  found.value && written.value ? Object.entries(settingsOf(found.value)) : [],
);
function describe(key: string, change: Partial<InputField>): void {
  settle();
  const p = found.value!;
  const all = settingsOf(p);
  const f = { ...all[key]!, ...change };
  // The default stays inside the range.
  if (typeof f.default === 'number') {
    f.default = Math.min(f.maximum ?? Infinity, Math.max(f.minimum ?? -Infinity, f.default));
  }
  try {
    E.shaders.write({ id: p.id, code: p.code!, kind: kind.value, settings: { ...all, [key]: f } });
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
const text = (e: Event): string => (e.target as HTMLInputElement).value.trim();
function number(key: string, what: 'minimum' | 'maximum' | 'default', e: Event): void {
  const f = settingsOf(found.value!)[key]!;
  const n = Number(text(e).replace(',', '.'));
  const good =
    text(e) !== '' &&
    Number.isFinite(n) &&
    !(what === 'minimum' && n >= f.maximum!) &&
    !(what === 'maximum' && n <= f.minimum!);
  if (good) {
    describe(key, { [what]: f.type === 'integer' ? Math.round(n) : n });
  }
  (e.target as HTMLInputElement).value = String(settingsOf(found.value!)[key]![what]);
}
/** A whole number can be shown as a menu, counting from the first choice. */
const words = (f: InputField): string =>
  choices(f)
    .map((c) => c.label)
    .join(', ');
function menu(key: string, e: Event): void {
  const l = [
    ...new Set(
      text(e)
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  if (l.length) {
    describe(key, { enum: l, default: l[0] });
  }
}
function shape(key: string, to: string): void {
  const { title } = settingsOf(found.value!)[key]!;
  const about = { enum: undefined, minimum: undefined, maximum: undefined, title };
  describe(
    key,
    to === 'menu'
      ? { ...about, type: 'string', enum: ['First', 'Second'], default: 'First' }
      : { ...about, type: 'integer', minimum: 0, maximum: 10, default: 0 },
  );
}

function go(line: number | null): void {
  const a = area.value;
  if (!a || line === null) {
    return;
  }
  const l = code.value.split('\n');
  const from = l.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
  a.focus();
  a.setSelectionRange(from, from + (l[line - 1]?.length ?? 0));
  a.scrollTop = Math.max(0, (line - 4) * 18);
}
function key(e: KeyboardEvent): void {
  e.stopPropagation();
  const a = area.value!;
  if (e.key === 'Tab' && !e.shiftKey) {
    e.preventDefault();
    a.setRangeText('  ', a.selectionStart, a.selectionEnd, 'end');
    code.value = a.value;
    typed();
  }
  // Tab writes, so Escape is the way out for the keyboard.
  else if (e.key === 'Escape') {
    e.preventDefault();
    a.blur();
    sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
  }
}
function scrolled(): void {
  if (gutter.value && area.value) {
    gutter.value.scrollTop = area.value.scrollTop;
  }
}
function remove(): void {
  try {
    const p = found.value!;
    E.shaders.remove(p.id);
    engine.editor.addUndoStep();
    ui.closePanel('nle.panel.shader');
  } catch (e) {
    report(sdk, e);
  }
}
const used = computed(() => {
  sdk.watchDocument();
  return found.value ? E.shaders.users(found.value.id).length : 0;
});
onBeforeUnmount(settle);
</script>
<template>
  <div class="script-panel">
    <p v-if="!found">{{ t('This shader is no longer in the project.') }}</p>
    <template v-else>
      <div class="pair">
        <input
          v-model="name"
          type="text"
          data-id="name"
          :aria-label="t('Name')"
          @keydown.stop="$event.key === 'Enter' && ($event.target as HTMLElement).blur()"
          @change="rename"
        /><select v-if="written" data-id="example" :aria-label="t('Start from')" @change="start">
          <option value="">{{ t('Start from…') }}</option>
          <option v-for="x in EXAMPLES[kind]" :key="x.id" :value="x.id">{{ t(x.label) }}</option>
        </select>
      </div>
      <div class="code" :class="{ wrong: problems.length }">
        <div ref="gutter" class="gutter" aria-hidden="true">
          <span v-for="n in lines" :key="n" :class="{ wrong: bad.has(n) }">{{ n }}</span>
        </div>
        <textarea
          ref="area"
          v-model="code"
          data-id="code"
          wrap="off"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          :readonly="!written"
          :aria-label="t('Code')"
          :aria-invalid="problems.length > 0"
          @input="typed"
          @keydown="key"
          @scroll="scrolled"
          @blur="settle"
        />
      </div>
      <section v-if="settings.length" class="settings" :aria-label="t('Controls')">
        <header>
          <span>{{ t('Control') }}</span><span>{{ t('From') }}</span
          ><span>{{ t('To') }}</span
          ><span>{{ t('Default') }}</span>
        </header>
        <div v-for="[k, f] in settings" :key="k" class="setting" :data-setting="k">
          <input
            type="text"
            :value="f.title ?? nameOf(k)"
            :title="k"
            :aria-label="`${k}, ${t('Label')}`"
            data-id="title"
            @keydown.stop="$event.key === 'Enter' && ($event.target as HTMLElement).blur()"
            @change="describe(k, { title: text($event) || undefined })"
          />
          <template v-if="f.type === 'number' || f.type === 'integer'"
            ><input
              v-for="w in ['minimum', 'maximum', 'default'] as const"
              :key="w"
              type="text"
              inputmode="decimal"
              :value="f[w]"
              :data-id="w"
              :aria-label="`${k}, ${t({ minimum: 'From', maximum: 'To', default: 'Default' }[w])}`"
              @keydown.stop="$event.key === 'Enter' && ($event.target as HTMLElement).blur()"
              @change="number(k, w, $event)"
          /></template>
          <input
            v-else-if="f.enum"
            class="wide"
            type="text"
            :value="words(f)"
            data-id="menu"
            :aria-label="`${k}, ${t('Choices, with commas between')}`"
            @keydown.stop="$event.key === 'Enter' && ($event.target as HTMLElement).blur()"
            @change="menu(k, $event)"
          />
          <input
            v-else-if="f.format === 'color'"
            class="last"
            type="color"
            :value="String(f.default ?? '#ffffff').slice(0, 7)"
            data-id="default"
            :aria-label="`${k}, ${t('Default')}`"
            @change="describe(k, { default: text($event) })"
          />
          <input
            v-else-if="f.type === 'boolean'"
            class="last"
            type="checkbox"
            :checked="f.default === true"
            data-id="default"
            :aria-label="`${k}, ${t('Default')}`"
            @change="describe(k, { default: ($event.target as HTMLInputElement).checked })"
          />
          <small v-else class="wide">{{ t('Picked on each clip') }}</small>
          <div v-if="f.type === 'integer' || f.enum" class="switch" role="radiogroup">
            <button
              type="button"
              role="tab"
              :aria-selected="!f.enum"
              data-id="as-number"
              @click="f.enum && shape(k, 'number')"
            >
              {{ t('Number') }}</button><button
              type="button"
              role="tab"
              :aria-selected="!!f.enum"
              data-id="as-menu"
              @click="f.enum || shape(k, 'menu')"
            >
              {{ t('Menu') }}
            </button>
          </div>
        </div>
      </section>
      <ul v-if="problems.length" class="problems" role="status">
        <li v-for="(p, i) in problems.slice(0, 4)" :key="i">
          <button type="button" :disabled="p.line === null" @click="go(p.line)">
            <Icon name="warning" :sdk="sdk" /><span
              ><b v-if="p.line !== null">{{ t('Line') }} {{ p.line }}</b> {{ p.message }}</span
            >
          </button>
        </li>
      </ul>
      <p v-else-if="!written" class="note">
        {{ t('This one has several passes and comes from code, so it can only be read here.') }}
      </p>
      <details v-else>
        <summary>{{ t('What the code can use') }}</summary>
        <dl>
          <dt>iChannel0</dt>
          <dd>{{ t(kind === 'effect' ? 'The clip' : 'The clip that goes') }}</dd>
          <template v-if="kind === 'transition'"
            ><dt>iChannel1</dt>
            <dd>{{ t('The clip that comes') }}</dd>
            <dt>iProgress</dt>
            <dd>{{ t('From 0 to 1') }}</dd></template
          >
          <dt>iResolution</dt>
          <dd>{{ t('Size in pixels') }}</dd>
          <dt>iTime, iFrame</dt>
          <dd>{{ t('Since the start of the clip') }}</dd>
          <dt>uniform float a;</dt>
          <dd>{{ t('A slider') }}</dd>
          <dt>uniform int b;</dt>
          <dd>{{ t('A whole number, or a menu') }}</dd>
          <dt>uniform bool c;</dt>
          <dd>{{ t('A switch') }}</dd>
          <dt>uniform vec4 d;</dt>
          <dd>{{ t('A color') }}</dd>
          <dt>uniform sampler2D e;</dt>
          <dd>{{ t('A picture: texture(e, uv)') }}</dd>
        </dl>
      </details>
      <footer>
        <small>{{
          used === 0
            ? t('Not on any clip')
            : used === 1
              ? t('On 1 clip')
              : t('On {n} clips').replace('{n}', String(used))
        }}</small><button
          type="button"
          class="button plain"
          data-id="remove"
          :disabled="used > 0"
          :title="used ? t('Take it off every clip first') : undefined"
          @click="remove"
        >
          {{ t('Delete') }}
        </button>
      </footer>
    </template>
  </div>
</template>
