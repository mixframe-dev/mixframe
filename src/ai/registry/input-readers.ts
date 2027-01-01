/** What services say their models take, read into plain fields. Each says it in a way of its own; from here on they are all alike. */
import { type Field, isMedia } from './model-inputs';
import type { MediaKind } from '../../core/schema/fields';

const NAME: [MediaKind, RegExp][] = [
  [
    'image',
    /(^|_)(image|images|img|frame|frames|photo|picture|mask)(_?\d+)?(_(url|urls|uri|path|file|input))?$/,
  ],
  ['video', /(^|_)(video|videos|clip)(_?\d+)?(_(url|urls|uri|path|file|input))?$/],
  ['audio', /(^|_)(audio|audios|sound|music)(_?\d+)?(_(url|urls|uri|path|file|input))?$/],
];
const mediaOf = (name: string): MediaKind | undefined => NAME.find(([, r]) => r.test(name))?.[0];
/** Switches of the service itself, which stay as they are. */
const PLAIN = ['string', 'integer', 'number', 'boolean'];
const OURS =
  /^(sync_mode|enable_safety_checker|safety_tolerance|webhook.*|output_format|image_format|video_encoding|video_quality|video_write_mode|disable_safety_checker|output_quality|go_fast|enable_output_safety_checker|enable_prompt_safety_checker|acceleration|num_images|lora|enable_base64_output|enable_sync_mode|state|session.*|request.*)$/;
const most = (text = ''): number | undefined => {
  const m = /(?:up to|at most|max(?:imum)?(?: of)?)\s+(\d+)|\(\d+\s*[-–]\s*(\d+) /i.exec(text);
  return m ? Number(m[1] ?? m[2]) : undefined;
};
const about = (text: unknown): { about?: string } =>
  text
    ? {
        about: String(text)
          .split(/(?<=\.)\s/)[0]!
          .slice(0, 160),
      }
    : {};
/** Something no form control fits, such as a list of objects. It is kept, so people can be told. When the model can't do without, it is asked for as JSON. */
const other = (name: string, required: boolean, text?: unknown): Field => ({
  name,
  kind: 'other',
  ...(required ? { required: true } : { skip: true }),
  ...about(text),
});
/** Sizes to choose from, for a model that only says how small and large a side may be. */
const sizes = (least: number, side: number): Field['choices'] => {
  const long = Math.min(side, 2048);
  return (
    [
      [16, 9],
      [9, 16],
      [1, 1],
      [4, 3],
      [3, 4],
    ] as const
  ).map(([w, h]) => {
    const k = long / Math.max(w, h);
    return [w, h].map((n) => Math.max(least, Math.round((n * k) / 16) * 16)).join('*');
  });
};

/** The input of an address from its OpenAPI description. */
export function fromOpenAPI(doc: any): Field[] {
  const all = doc?.components?.schemas ?? {};
  const open = (s: any): any =>
    s?.$ref
      ? open(all[String(s.$ref).split('/').pop()!])
      : s?.allOf?.length === 1
        ? { ...open(s.allOf[0]), ...s }
        : (s ?? {});
  const post = Object.values(doc?.paths ?? {})
    .map((p: any) => p?.post?.requestBody?.content?.['application/json']?.schema)
    .find(Boolean);
  const input = open(all.Input ?? post);
  const needs = new Set<string>(input.required ?? []);
  const order: string[] =
    input['x-order-properties'] ??
    input['x-fal-order-properties'] ??
    Object.entries(input.properties ?? {})
      .sort(([, a]: any, [, b]: any) => (a['x-order'] ?? 99) - (b['x-order'] ?? 99))
      .map(([k]) => k);
  return Object.entries(input.properties ?? {})
    .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
    .flatMap(([name, given]: [string, any]): Field[] => {
      // "A number or nothing" is a number. Of several shapes, the choices are the one a form can show.
      const s = open(given);
      const ways = (s.anyOf ?? s.oneOf ?? []).map(open).filter((x: any) => x.type !== 'null');
      const t = {
        ...(ways.find((x: any) => x.enum) ??
          ways.find((x: any) => ['string', 'integer', 'number', 'boolean', 'array'].includes(x.type)) ??
          {}),
        ...s,
      };
      const item = t.type === 'array' ? open(t.items) : null;
      const what = item ?? t;
      if (OURS.test(name)) {
        return [];
      }
      if (!PLAIN.includes(what.type)) {
        return [other(name, needs.has(name) && s.default === undefined, s.description)];
      }
      const words =
        !what.enum &&
        what.type === 'string' &&
        Array.isArray(s.examples) &&
        s.examples.length > 1 &&
        s.examples.every((x: unknown) => typeof x === 'string' && /^[\w-]{1,24}$/.test(x))
          ? (s.examples as string[])
          : what.enum;
      const media = what.type === 'string' && !words ? mediaOf(name) : undefined;
      const text = what.type === 'string';
      const span =
        text && !media && name === 'size' && t.minimum !== undefined && t.maximum !== undefined
          ? sizes(t.minimum, t.maximum)
          : undefined;
      return [
        {
          name,
          kind: media ?? (what.type === 'string' ? 'text' : what.type),
          ...(item
            ? {
                list: true,
                ...((t.maxItems ?? most(s.description)) !== undefined
                  ? { most: t.maxItems ?? most(s.description) }
                  : {}),
              }
            : {}),
          ...(needs.has(name) ? { required: true } : {}),
          ...((words ?? span) ? { choices: words ?? span } : {}),
          ...(!text && t.minimum !== undefined ? { minimum: t.minimum } : {}),
          ...(!text && t.maximum !== undefined ? { maximum: t.maximum } : {}),
          ...(s.default !== undefined && s.default !== null && !media ? { default: s.default } : {}),
          ...about(s.description),
        },
      ];
    });
}
/** The input of a model from its page for machines: `- **`name`** (`type`, _required_):`, then what it is for and its limits. */
export function fromMarkdown(page: string): Field[] {
  // Or one line each: `- name (required): what it is for (type)`.
  const short = /^## Model inputs\s*\n([\s\S]*?)(?=\n## |$(?![\s\S]))/m.exec(page)?.[1];
  if (short) {
    return short.split(/^- (?=\w+ \()/m).flatMap((text): Field[] => {
      const m =
        /^(\w+) \((required|optional)\):\s*([\s\S]*?)\s*\((string|integer|number|boolean|array)\)\s*$/.exec(
          text,
        );
      if (!m) {
        return [];
      }
      const [, name, need, about, type] = m as unknown as [string, string, string, string, string];
      if (OURS.test(name)) {
        return [];
      }
      const media = type === 'string' || type === 'array' ? mediaOf(name) : undefined;
      if (type === 'array' && !media) {
        return [other(name, need === 'required', about)];
      }
      const range = /\b(-?\d+(?:\.\d+)?) (?:to|and|-) (-?\d+(?:\.\d+)?)\b/.exec(about);
      const many = type === 'array' ? most(about) : undefined;
      return [
        {
          name,
          kind: media ?? (type === 'string' ? 'text' : (type as 'number')),
          ...(type === 'array' ? { list: true } : {}),
          ...(many !== undefined ? { most: many } : {}),
          ...(need === 'required' ? { required: true } : {}),
          ...(range && (type === 'integer' || type === 'number')
            ? { minimum: Number(range[1]), maximum: Number(range[2]) }
            : {}),
          ...(about ? { about: about.split(/(?<=\.)\s/)[0]!.slice(0, 160) } : {}),
        },
      ];
    });
  }
  const list = page
    .slice(Math.max(0, page.search(/input schema/i)))
    .split(/^\s*- \*\*`(?=\w+`\*\*)/m)
    .slice(1);
  return list.flatMap((text): Field[] => {
    const head = /^(\w+)`\*\*\s*\(`([^`]+)`,\s*_?(required|optional)_?\)/.exec(text);
    if (!head) {
      return [];
    }
    const [, name, type, need] = head as unknown as [string, string, string, string];
    if (OURS.test(name)) {
      return [];
    }
    const body = text.slice(head[0].length).split(/\n#/)[0]!;
    const list = /^array of (\w+)/.exec(type)?.[1];
    const what = list ?? type;
    const value = (x: string): any => {
      try {
        return JSON.parse(x);
      } catch {
        return x;
      }
    };
    const given = /- Default: `([^`]*)`/.exec(body)?.[1];
    const options = /- Options: (.+)/.exec(body)?.[1];
    const range = /- Range: `(-?[\d.]+)` to `(-?[\d.]+)`/.exec(body);
    const choices = options?.split(/,\s*/).map((x) => value(x.replace(/^`|`$/g, ''))) as Field['choices'];
    if (!PLAIN.includes(what)) {
      return [
        other(name, need === 'required' && given === undefined, body.replace(/^:\s*/, '').split(/\n/)[0]),
      ];
    }
    const media = what === 'string' && !choices ? mediaOf(name) : undefined;
    const about = body
      .replace(/^:\s*/, '')
      .split(/\n\s*- (?:Default|Options|Range):/)[0]!
      .trim();
    const limits = range && what !== 'string';
    const sized = name === 'size' && range ? sizes(Number(range[1]), Number(range[2])) : undefined;
    const many = most(about);
    return [
      {
        name,
        kind: media ?? (what === 'string' ? 'text' : (what as 'number')),
        ...(list ? { list: true, ...(many !== undefined ? { most: many } : {}) } : {}),
        ...(need === 'required' ? { required: true } : {}),
        ...((choices ?? sized) ? { choices: choices ?? sized } : {}),
        ...(limits ? { minimum: Number(range[1]), maximum: Number(range[2]) } : {}),
        ...(given !== undefined && !media ? { default: value(given) } : {}),
        ...(about ? { about: about.split(/(?<=\.)\s/)[0]!.slice(0, 160) } : {}),
      },
    ];
  });
}
const PARTS: Record<string, Field['kind']> = {
  Image: 'image',
  ImageEditor: 'image',
  Gallery: 'image',
  Video: 'video',
  Audio: 'audio',
  Textbox: 'text',
  Slider: 'number',
  Number: 'number',
  Checkbox: 'boolean',
  Dropdown: 'text',
  Radio: 'text',
};
/** The functions of a Space, from what it answers when asked for its API. */
export function fromSpace(info: {
  named_endpoints?: Record<string, { parameters: any[]; returns: any[] }>;
}): { at: string; gives: MediaKind[]; fields: Field[] }[] {
  return Object.entries(info.named_endpoints ?? {}).map(([at, e]) => ({
    at,
    gives: e.returns.map((r) => PARTS[r.component]).filter((k): k is MediaKind => !!k && isMedia(k)),
    fields: e.parameters.flatMap((p): Field[] => {
      // The values and limits are in the schema. Some versions of Gradio only have them in the type they show to Python.
      const schema = typeof p.type === 'object' && p.type ? p.type : {};
      const type = String(p.python_type?.type ?? '');
      const kind = PARTS[p.component];
      if (!kind) {
        return p.component === 'State' ? [] : [other(p.parameter_name, !p.parameter_has_default, p.label)];
      }
      const media = isMedia(kind);
      const list = p.component === 'Gallery' || (media && /^list\[/i.test(type));
      const given = schema.enum ?? schema.anyOf?.find((x: any) => x.enum)?.enum;
      const literal = /Literal\[(.*?)\]/s.exec(type)?.[1];
      const choices: (string | number)[] | undefined =
        given ??
        (literal === undefined
          ? undefined
          : [...literal.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1] ?? m[2]!));
      const range = /between (-?[\d.]+) and (-?[\d.]+)/.exec(
        `${schema.description ?? ''} ${p.python_type?.description ?? ''}`,
      );
      const inside = p.component === 'Gallery' ? 'image' : /dict\((video|image):/.exec(type)?.[1];
      const whole =
        kind === 'number' &&
        (type === 'int' ||
          schema.type === 'integer' ||
          (/seed|steps|duration|seconds|length|width|height|frames|fps|count/i.test(p.parameter_name) &&
            [range?.[1], range?.[2], p.parameter_default].every(
              (v) => v === undefined || v === null || Number.isInteger(Number(v)),
            )));
      return [
        {
          name: p.parameter_name,
          kind: whole ? 'integer' : kind,
          title:
            String(p.label ?? '')
              .trim()
              .replace(/^parameter_\d+$/, '') || undefined,
          ...(list ? { list: true } : {}),
          ...(choices?.length ? { choices } : {}),
          ...(range ? { minimum: Number(range[1]), maximum: Number(range[2]) } : {}),
          ...(p.parameter_has_default && p.parameter_default !== null && !media
            ? { default: p.parameter_default }
            : {}),
          ...(inside ? { inside } : {}),
        } as Field,
      ];
    }),
  }));
}
