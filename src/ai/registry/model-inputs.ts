/**
 * What a model takes, in the one shape every part of this layer uses: a list of fields.
 * `readers.ts` and `catalogue.ts` make the list from what a service says. `formOf` draws it, and `sent` puts the answers back under the model's own names.
 */
import type { InputField, InputSchema, MediaKind, MediaRef } from '../../core/schema/fields';
import { modelType } from '../model-types';

export interface Field {
  /** The model's own name for it. */
  name: string;
  /** `other` is something no control fits. */
  kind: 'text' | 'number' | 'integer' | 'boolean' | MediaKind | 'other';
  required?: boolean;
  default?: unknown;
  choices?: (string | number)[];
  minimum?: number;
  maximum?: number;
  /** Several of them, and how many at most. */
  list?: boolean;
  most?: number;
  title?: string;
  about?: string;
  /** Known, but there is no way to set it here. */
  skip?: boolean;
  /** Spaces: files go inside an object, under this name. */
  inside?: string;
}
export interface Takes {
  /** Who said so: a company, `space`, `openrouter` for its public list, `list` for models.json, or `usual` when nobody did. */
  by: string;
  /** Where it runs: an address of that company, or a function of the Space. */
  at?: string;
  /** The job Hugging Face lists it for. */
  task?: string;
  fields: Field[];
}
/** Changes to a list of fields by name. Null takes one away, and a new name adds one. */
export type Changes = Record<string, Partial<Field> | null>;
/** What this layer needs to know about a model to work out what it takes. */
export interface Known {
  /** What it said itself. */
  takes?: Takes;
  /** What models.json says, for when it can't be asked. */
  fields?: Changes;
  /** Corrections, over anything else. */
  fix?: Changes;
}

export const isMedia = (k: string): k is MediaKind => k === 'image' || k === 'video' || k === 'audio';
const changed = (list: readonly Field[], by: Changes | undefined): Field[] => {
  if (!by) {
    return [...list];
  }
  const out = list.filter((f) => by[f.name] !== null).map((f) => (by[f.name] ? { ...f, ...by[f.name] } : f));
  for (const [name, x] of Object.entries(by)) {
    if (x && !out.some((f) => f.name === name)) {
      out.push({ kind: 'text', ...x, name });
    }
  }
  return out;
};

const PROMPT: Field = { name: 'prompt', kind: 'text', required: true };
const IMAGE: Field = { name: 'image', kind: 'image', required: true };
const RATIO: Field = {
  name: 'ratio',
  kind: 'text',
  choices: ['auto', '16:9', '9:16', '1:1', '4:5'],
  default: 'auto',
};
const LENGTH: Field = { name: 'duration', kind: 'number', minimum: 1, maximum: 60, default: 5 };
export type Usual = Record<string, Field[]>;
/** What models of a kind usually take, for those that nobody describes. */
export const USUAL: Usual = {
  'text-to-image': [PROMPT, RATIO],
  'image-edit': [PROMPT, IMAGE],
  'text-to-video': [PROMPT, LENGTH, RATIO],
  'image-to-video': [IMAGE, { ...PROMPT, required: false }, LENGTH],
};
/** The same for open models, by the names they usually have there. */
const OPEN: Field[] = [
  { name: 'negative_prompt', kind: 'text', title: 'Leave out' },
  { name: 'guidance_scale', kind: 'number', title: 'Follow the prompt', minimum: 0, maximum: 20 },
  { name: 'num_inference_steps', kind: 'integer', title: 'Steps', minimum: 1, maximum: 100 },
  { name: 'seed', kind: 'integer' },
];
export const USUAL_OPEN: Usual = {
  'text-to-image': [PROMPT, RATIO, ...OPEN],
  'image-edit': [PROMPT, IMAGE, ...OPEN],
  'text-to-video': [PROMPT, ...OPEN],
  'image-to-video': [IMAGE, { ...PROMPT, required: false }, ...OPEN],
  'text-to-speech': [
    { name: 'text', kind: 'text', required: true },
    { name: 'voice', kind: 'text', about: 'A name this model knows' },
  ],
  'text-to-music': [PROMPT, { name: 'instrumental', kind: 'boolean', default: true }],
};
/** What a model takes: what it says itself, or else our list, or else what is usual. Corrections come last. */
export function takesOf(type: string, m: Known, usual: Usual = USUAL): Takes {
  const base: Takes = m.takes ?? {
    by: m.fields ? 'list' : 'usual',
    fields: changed(usual[type] ?? [], m.fields),
  };
  return m.fix ? { ...base, fields: changed(base.fields, m.fix) } : base;
}
/** The values offered for one field. */
export const choicesOf = (t: Takes | undefined, name: string): (string | number)[] =>
  t?.fields.find((f) => f.name === name)?.choices ?? [];
/** For people: whether the settings can be relied on, and what can't be set here. */
export function certainty(t: Takes): { sure: boolean; left: string[] } {
  return { sure: t.by !== 'usual', left: t.fields.filter((f) => f.skip).map((f) => titled(f.name)) };
}

const titled = (name: string): string =>
  name
    .replace(/_(url|urls|uri|path|file)$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
interface Slot {
  key: string;
  fields: Field[];
  /** The first file is asked for on its own, as the clip the job starts from. */
  from?: string;
}
/** What a form field stands for. The clip a job starts from and the prompt keep the names the editor knows. */
function slots(type: string, all: Field[]): Slot[] {
  const fields = all.filter((f) => !f.skip);
  const base = modelType(type);
  const out: Slot[] = [];
  const groups = new Map<string, Slot>();
  for (const f of fields) {
    const m = isMedia(f.kind) && !f.list ? /^(.*?)_?(\d+)((?:_(?:url|uri|path|file))?)$/.exec(f.name) : null;
    const twin =
      m &&
      fields.filter(
        (x) => x.kind === f.kind && new RegExp(`^${m[1]!.replace(/\W/g, '\\$&')}_?\\d+${m[3]}$`).test(x.name),
      ).length > 1;
    if (twin) {
      const had = groups.get(m[1]!);
      if (had) {
        had.fields.push(f);
      } else {
        const s = { key: `${m[1]}s`, fields: [f] };
        groups.set(m[1]!, s);
        out.push(s);
      }
    } else {
      out.push({ key: f.name, fields: [f] });
    }
  }
  const text = Object.keys(base.inputs).find((k) => k === 'prompt' || k === 'text');
  const says = out.find(
    (s) =>
      s.fields[0]!.kind === 'text' &&
      /^(prompt|text|text_prompt|input_text|positive_prompt|caption)$/.test(s.key),
  );
  if (says && text) {
    says.key = text;
  }
  const end = out.find(
    (s) =>
      s.fields[0]!.kind === 'image' &&
      !s.fields[0]!.list &&
      s.fields.length === 1 &&
      /(^|_)(end|last|tail|final)(_|$)/.test(s.key),
  );
  if (end && ('last' in base.inputs || type === 'text-to-video')) {
    end.key = 'last';
  }
  // The clip a job starts from. A film from words may start from one too.
  const start = base.source ?? (/^(text|image)-to-video$/.test(type) ? 'image' : undefined);
  const kind = start && ([base.inputs[start]?.accept ?? 'image'].flat()[0] as MediaKind);
  if (kind) {
    const l = out.filter((s) => s.fields[0]!.kind === kind && s !== end && !/mask/.test(s.key));
    const many = (s: Slot): boolean => s.fields.length > 1 || !!s.fields[0]!.list;
    const main =
      l.find((s) => !many(s) && /first|start|^(input_)?(image|video|audio)(_url|_path)?$/.test(s.key)) ??
      l[0];
    if (main && !many(main)) {
      main.key = start!;
    } else if (main) {
      main.key = 'references';
      if (type !== 'text-to-video') {
        main.from = start;
      }
    }
  }
  const shape = out.find((s) => s.key === 'aspect_ratio');
  if (shape && 'ratio' in base.inputs) {
    shape.key = 'ratio';
  }
  // Words first, then what the job starts from, then the rest in the model's own order.
  const first = [text, start, 'last', 'references'];
  const place = (s: Slot): number => first.indexOf(s.key) + 1 || 9;
  return out.sort((a, b) => place(a) - place(b));
}
/** The form for a job. */
export function formOf(type: string, t: Takes): InputSchema {
  const { inputs: base, source } = modelType(type);
  const out: InputSchema = {};
  for (const s of slots(type, t.fields)) {
    const f = s.fields[0]!;
    const known = base[s.key];
    const title =
      s.key === 'image' && type === 'text-to-video'
        ? 'First frame'
        : s.key === 'last'
          ? 'Last frame'
          : (known?.title ??
            (f.title && titled(f.title)) ??
            (f.name === 'duration' ? 'Length' : titled(s.key)));
    const text = f.about ? { description: f.about } : {};
    const need = f.required ? { required: true } : {};
    if (f.kind === 'other') {
      out[s.key] = { type: 'json', title, ...need, ...text };
      continue;
    }
    if (isMedia(f.kind)) {
      const many = f.list || s.fields.length > 1;
      const n = f.list ? f.most : s.fields.length;
      if (s.from) {
        out[s.from] = { ...base[s.from]!, required: true };
      }
      if (!many) {
        out[s.key] = {
          type: 'media',
          accept: f.kind,
          title,
          required: (type !== 'text-to-video' && s.key === (source ?? 'image')) || !!f.required,
          ...(known?.advanced ? { advanced: true } : {}),
          ...(known ? {} : text),
        };
        continue;
      }
      const left = n === undefined ? undefined : n - (s.from ? 1 : 0);
      if (left !== undefined && left <= 0) {
        continue;
      }
      out[s.key] = {
        type: 'array',
        title: s.key === 'references' ? `Reference ${f.kind}s` : title,
        ...(left !== undefined ? { maxItems: left } : {}),
        ...(f.required && !s.from ? { required: true, minItems: 1 } : {}),
        description: `${left !== undefined ? `Up to ${left}. ` : ''}Name them in the prompt by their order, such as “${f.kind} ${s.from ? 2 : 1}”`,
        items: { type: 'media', accept: f.kind, title: titled(f.kind), required: true },
      };
      continue;
    }
    if (known && (s.key === 'prompt' || s.key === 'text')) {
      out[s.key] = { ...known, required: !!f.required || !!known.required };
      continue;
    }
    const plain = f.kind === 'text' ? ('string' as const) : f.kind;
    if (f.list) {
      out[s.key] = {
        type: 'array',
        title,
        ...need,
        ...text,
        ...(f.most !== undefined ? { maxItems: f.most } : {}),
        items: { type: plain, required: true, ...(f.choices ? { enum: f.choices } : {}) },
        ...(f.required ? {} : { advanced: true }),
      };
      continue;
    }
    const main = /^(duration|aspect_ratio|ratio|resolution|canvas|size|image_size|video_size)$/.test(f.name);
    const seconds = f.name === 'duration';
    const numbers = f.choices?.map(Number);
    // Of the lengths on offer, the one closest to five seconds is where most people start.
    const start =
      f.default ?? (seconds && numbers?.length ? f.choices![numbers.indexOf(near(5, numbers))] : undefined);
    out[s.key] = {
      type: plain,
      title,
      ...need,
      ...(start !== undefined ? { default: start } : {}),
      ...(main || (known && !known.advanced) ? {} : { advanced: true, ...text }),
      ...(seconds ? { unit: 's' } : {}),
      ...(f.minimum !== undefined ? { minimum: f.minimum } : {}),
      ...(f.maximum !== undefined ? { maximum: f.maximum } : {}),
      ...(/negative|system/.test(f.name) ? { multiline: true } : {}),
      ...(f.choices ? { enum: f.choices.map((x) => choice(x, seconds)) } : {}),
    };
  }
  return out;
}
/** Values as people read them. */
const choice = (x: string | number, seconds: boolean): NonNullable<InputField['enum']>[number] => {
  const label =
    seconds && Number.isFinite(Number(x))
      ? `${x} s`
      : x === 'auto'
        ? 'Automatic'
        : typeof x !== 'string'
          ? undefined
          : /^\d+\*\d+$/.test(x)
            ? x.replace('*', ' × ')
            : /^[a-z]+(_[a-z0-9]+)+$/.test(x)
              ? titled(x.replace(/_(\d+)_(\d+)$/, ' $1:$2'))
              : undefined;
  return label === undefined ? x : { id: x, label };
};
/** The offered value closest to the one asked for. */
export const near = (v: number, l: readonly number[] | undefined): number =>
  l?.length ? l.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a)) : Math.round(v);
/** What was filled in, under the names the model has for it. */
export async function sent(
  type: string,
  t: Takes,
  input: Record<string, any>,
  file: (m: MediaRef) => Promise<unknown>,
  /** Name what was left empty too. */ empty = false,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const wrap = async (f: Field, m: MediaRef): Promise<unknown> =>
    f.inside ? { [f.inside]: await file(m) } : file(m);
  for (const s of slots(type, t.fields)) {
    const f = s.fields[0]!;
    if (isMedia(f.kind)) {
      const list = (s.from ? [input[s.from], ...(input.references ?? [])] : [input[s.key]].flat()).filter(
        Boolean,
      ) as MediaRef[];
      if (f.list) {
        if (list.length) {
          out[f.name] = await Promise.all(list.map((m) => wrap(f, m)));
        } else if (empty) {
          out[f.name] = null;
        }
      } else {
        for (const [i, x] of s.fields.entries()) {
          if (list[i]) {
            out[x.name] = await wrap(x, list[i]!);
          } else if (empty) {
            out[x.name] = null;
          }
        }
      }
      continue;
    }
    const v = input[s.key];
    if (v !== undefined && v !== null && v !== '') {
      out[f.name] = v;
    } else if (s.key === 'prompt' && f.required) {
      out[f.name] = 'Natural movement';
    } else if (empty) {
      out[f.name] = f.default ?? null;
    }
  }
  return out;
}
