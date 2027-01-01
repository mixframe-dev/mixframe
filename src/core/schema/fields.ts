/** What a provider asks for. The same description draws the form, checks the values and tells the assistant what to send. */
export type MediaKind = 'image' | 'video' | 'audio';
export interface InputField {
  /** `media` is a picture, video or sound; `mask` is painted over the field named in `of`. */
  type:
    | 'string'
    | 'number'
    | 'integer'
    | 'boolean'
    | 'media'
    | 'mask'
    | 'object'
    | 'array'
    | 'record'
    | 'union'
    | 'json';
  title?: string;
  description?: string;
  default?: unknown;
  required?: boolean;
  /** Choices, for any plain type. */
  enum?: (string | number | { id: string | number; label: string })[];
  minimum?: number;
  maximum?: number;
  step?: number;
  unit?: string;
  /** Text that is a color, as `#rrggbb` or `#rrggbbaa`. */
  format?: 'color' | /** One of the voices the model has or can copy. */ 'voice';
  /** Text: draw a tall box. */
  multiline?: boolean;
  placeholder?: string;
  /** Media: what is allowed. */
  accept?: MediaKind | MediaKind[];
  of?: string;
  /** Tuck it under "More". */
  advanced?: boolean;
  /** Object: its fields. */
  fields?: InputSchema;
  /** Array and record: what each entry is. */
  items?: InputField;
  minItems?: number;
  maxItems?: number;
  /** Union: the shapes to choose from. */
  options?: { label: string; field: InputField }[];
  /** The only value allowed. Never asked for, only filled in. */
  const?: string | number | boolean;
  /** Kept out of the form. */
  hidden?: boolean;
  /** Leave out means null. */
  nullable?: boolean;
  /** Json: its JSON Schema, for the assistant. Anything a form can't draw better is typed as JSON. */
  schema?: Record<string, unknown>;
}
export type InputSchema = Record<string, InputField>;
/** A media file on its way to a provider. `uri` may be a `blob:` address; endpoints then receive the bytes. */
export interface MediaRef {
  uri: string;
  mimeType?: string;
  name?: string;
  width?: number;
  height?: number;
  duration?: number;
  /** The part in use, in seconds. */
  start?: number;
  end?: number;
  blob?: Blob;
}
export type Input = Record<string, unknown>;

export const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
export const isMedia = (v: unknown): v is MediaRef =>
  !!v && typeof v === 'object' && typeof (v as MediaRef).uri === 'string';
const choice = (c: NonNullable<InputField['enum']>[number]): string | number =>
  typeof c === 'object' ? c.id : c;
export const choices = (f: InputField): { id: string; label: string; value: string | number }[] =>
  (f.enum ?? []).map((c) => ({
    id: String(choice(c)),
    label: typeof c === 'object' ? c.label : String(c),
    value: choice(c),
  }));
/** Text in a JSON field that doesn't parse yet. */
export class InvalidJson {
  constructor(readonly text: string) {}
}
const plain = (v: unknown): v is Input => !!v && typeof v === 'object' && !Array.isArray(v);
export const nameOf = (key: string, f?: InputField): string =>
  f?.title ??
  key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
/** "Images" to "Image", for naming one entry of a list. */
export const singular = (name: string): string => name.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
const entry = (name: string, f: InputField, i: number): string => `${f.title ?? singular(name)} ${i + 1}`;

/** Something to start a field with in a form, such as a new entry in a list. `tag` fills in what tells one shape of a union from another; elsewhere a box that has to be checked is left for the person. */
export function startOf(f: InputField, tag = false): unknown {
  if (f.default !== undefined) {
    return structuredClone(f.default);
  }
  if (f.const !== undefined) {
    return f.const === true && !tag ? undefined : f.const;
  }
  if (f.enum) {
    return choices(f)[0]!.value;
  }
  switch (f.type) {
    case 'object':
      return defaultsOf(f.fields ?? {}, tag);
    case 'array':
      return Array.from({ length: f.minItems ?? 0 }, () => startOf(f.items!));
    case 'record':
      return {};
    case 'union':
      return startOf(f.options![0]!.field, true);
    case 'string':
      return f.format === 'color' ? '#ffffff' : '';
    case 'boolean':
      return false;
    case 'number':
    case 'integer':
      return f.minimum ?? 0;
    default:
      return undefined;
  }
}
/** What a form shows before anyone touches it. */
export const defaultsOf = (schema: InputSchema, tag = false): Input =>
  Object.fromEntries(
    Object.entries(schema).flatMap(([k, f]) =>
      f.default !== undefined ||
      (f.required &&
        ((f.const !== undefined && (tag || f.const !== true)) ||
          ['object', 'array', 'record', 'union'].includes(f.type)))
        ? [[k, startOf(f, tag && f.const !== undefined)]]
        : [],
    ),
  );

/** Whether a value has the outline of a field. Finer rules are left to the check. */
function matches(f: InputField, v: unknown): boolean {
  if (f.const !== undefined) {
    return v === f.const;
  }
  switch (f.type) {
    case 'object':
      return (
        plain(v) &&
        !isMedia(v) &&
        Object.entries(f.fields ?? {}).every(
          ([k, x]) => x.const === undefined || !x.required || v[k] === x.const,
        )
      );
    case 'array':
      return Array.isArray(v);
    case 'record':
      return plain(v);
    case 'union':
      return f.options!.some((o) => matches(o.field, v));
    case 'media':
    case 'mask':
      return (
        isMedia(v) ||
        (plain(v) && ('clip' in v || 'frame' in v)) ||
        (typeof v === 'string' && /^(frame$|\d+$|https?:|blob:|data:|\/)/.test(v))
      );
    case 'json':
      return v !== undefined;
    case 'integer':
      return Number.isInteger(v);
    default:
      return typeof v === f.type && (!f.enum || choices(f).some((c) => c.value === v));
  }
}
/** The shapes of a union a value could be, best first. */
export function shapesOf(f: InputField, v: unknown): number[] {
  const fit = f.options!.map((_, i) => i).filter((i) => matches(f.options![i]!.field, v));
  const good = fit.filter((i) => {
    try {
      check(f.options![i]!.field, v, '');
      return true;
    } catch {
      return false;
    }
  });
  return [...good, ...fit.filter((i) => !good.includes(i))];
}
function check(f: InputField, v: unknown, name: string): unknown {
  if (v === undefined || v === null) {
    if (f.default !== undefined) {
      return check({ ...f, default: undefined }, structuredClone(f.default), name);
    }
    if (!f.required) {
      return undefined;
    }
    if (f.const !== undefined && f.const !== true) {
      return f.const;
    }
    if (f.type !== 'object') {
      throw new TypeError(`${name} is needed`);
    }
    v = {};
  }
  const wrong = (): never => {
    throw new TypeError(`${name} is not valid`);
  };
  if (f.const !== undefined) {
    if (v !== f.const) {
      throw new TypeError(f.const === true ? `${name} has to be checked` : `${name} must be ${f.const}`);
    }
    return v;
  }
  if (f.enum && !choices(f).some((c) => c.value === v)) {
    throw new TypeError(
      `${name} must be one of: ${choices(f)
        .map((c) => c.id)
        .join(', ')}`,
    );
  }
  switch (f.type) {
    case 'number':
    case 'integer':
      if (typeof v !== 'number' || !Number.isFinite(v) || (f.type === 'integer' && !Number.isInteger(v))) {
        throw new TypeError(`${name} must be a ${f.type === 'integer' ? 'whole ' : ''}number`);
      }
      if (f.minimum !== undefined && v < f.minimum) {
        throw new TypeError(`${name} can't be below ${f.minimum}`);
      }
      if (f.maximum !== undefined && v > f.maximum) {
        throw new TypeError(`${name} can't be above ${f.maximum}`);
      }
      return v;
    case 'boolean':
      if (typeof v !== 'boolean') {
        wrong();
      }
      if (f.required && !v) {
        throw new TypeError(`${name} has to be checked`);
      }
      return v;
    case 'string':
      if (f.format === 'color' && !(typeof v === 'string' && HEX.test(v))) {
        throw new TypeError(`${name} must be a color such as #ff8800`);
      }
      return typeof v === 'string' ? v : wrong();
    case 'media':
    case 'mask':
      if (!isMedia(v)) {
        return wrong();
      }
      if (f.accept && v.mimeType && ![f.accept].flat().some((k) => v.mimeType!.startsWith(k))) {
        throw new TypeError(`${name} must be ${[f.accept].flat().join(' or ')}`);
      }
      return v;
    case 'object':
      return plain(v) ? checkFields(f.fields ?? {}, v, name) : wrong();
    case 'record':
      return plain(v)
        ? Object.fromEntries(
            Object.entries(v).map(([k, x]) => [k, check(asEntry(f.items!), x, `${name}, ${k || 'unnamed'}`)]),
          )
        : wrong();
    case 'array': {
      if (!Array.isArray(v)) {
        return wrong();
      }
      const { minItems = 0, maxItems = Infinity } = f;
      const count = (n: number): string => `${n} ${n === 1 ? 'entry' : 'entries'}`;
      if (v.length < minItems) {
        throw new TypeError(`${name} needs at least ${count(minItems)}`);
      }
      if (v.length > maxItems) {
        throw new TypeError(`${name} takes up to ${count(maxItems)}`);
      }
      return v.map((x, i) => check(asEntry(f.items!), x, entry(name, f.items!, i)));
    }
    case 'union': {
      const [best] = shapesOf(f, v);
      return best === undefined ? wrong() : check({ ...f.options![best]!.field, required: true }, v, name);
    }
    case 'json':
      if (v instanceof InvalidJson) {
        throw new TypeError(`${name} isn't valid JSON yet`);
      }
      return v;
  }
}
/** An entry in a list is always there. An unchecked box in one is a plain no. */
const asEntry = (f: InputField): InputField =>
  f.type === 'boolean' && f.const === undefined ? f : { ...f, required: !f.nullable };
function checkFields(schema: InputSchema, input: Input, parent = ''): Input {
  const out: Input = { ...input };
  for (const [key, f] of Object.entries(schema)) {
    // An empty text box means nothing was given.
    const v = check(
      f,
      out[key] === '' && f.type !== 'json' ? undefined : out[key],
      parent ? `${parent}, ${nameOf(key, f)}` : nameOf(key, f),
    );
    if (v === undefined) {
      delete out[key];
    } else {
      out[key] = v;
    }
  }
  for (const k of Object.keys(out)) {
    if (out[k] === undefined) {
      delete out[k];
    }
  }
  return out;
}
/** Fill in defaults and check the rest, at any depth. Throws with a sentence a person can act on. */
export const checkInput = (schema: InputSchema, input: Input): Input => checkFields(schema, input);

/** Visit every value, following the schema, and replace what `fn` returns something for. */
export function mapInput(
  schema: InputSchema,
  input: Input,
  fn: (f: InputField, value: unknown, path: (string | number)[]) => { value: unknown } | undefined,
): Input {
  const one = (f: InputField | undefined, v: unknown, path: (string | number)[]): unknown => {
    if (!f) {
      return v;
    }
    const done = fn(f, v, path);
    if (done) {
      return done.value;
    }
    if (f.type === 'array' && Array.isArray(v)) {
      return v.map((x, i) => one(f.items, x, [...path, i]));
    }
    if (f.type === 'record' && plain(v)) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, one(f.items, x, [...path, k])]));
    }
    if (f.type === 'union') {
      const [i] = shapesOf(f, v);
      return i === undefined ? v : one(f.options![i]!.field, v, path);
    }
    return f.type === 'object' && plain(v) ? fields(f.fields ?? {}, v, path) : v;
  };
  const fields = (s: InputSchema, v: Input, path: (string | number)[]): Input =>
    Object.fromEntries(
      [...new Set([...Object.keys(v), ...Object.keys(s).filter((k) => s[k]!.nullable)])].map((k) => [
        k,
        one(s[k], v[k], [...path, k]),
      ]),
    );
  return fields(schema, input, []);
}
export const isMediaField = (f: InputField): boolean => f.type === 'media' || f.type === 'mask';
/** Every file in a value, however deep. */
export const mediaIn = (v: unknown): MediaRef[] =>
  isMedia(v)
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(mediaIn)
      : plain(v) && !(v instanceof Blob)
        ? Object.values(v).flatMap(mediaIn)
        : [];

/** For tool calling. Media fields become references the assistant can write as text. */
export function toJsonSchema(schema: InputSchema): Record<string, unknown> {
  const one = (f: InputField): Record<string, unknown> => {
    const media = isMediaField(f);
    const description = [
      f.title,
      f.description,
      media
        ? `${[f.accept ?? 'image'].flat().join(' or ')}: a clip's block id, an address, or "frame" for the picture at the playhead`
        : '',
    ]
      .filter(Boolean)
      .join('. ');
    const about = {
      ...(description ? { description } : {}),
      ...(f.default !== undefined ? { default: f.default } : {}),
    };
    if (f.const !== undefined) {
      return { ...about, const: f.const };
    }
    switch (f.type) {
      case 'json':
        return { ...f.schema, ...about };
      case 'object':
        return { ...toJsonSchema(f.fields ?? {}), ...about };
      case 'record':
        return { type: 'object', additionalProperties: one(f.items!), ...about };
      case 'array':
        return {
          type: 'array',
          items: one(f.items!),
          ...(f.minItems ? { minItems: f.minItems } : {}),
          ...(f.maxItems !== undefined ? { maxItems: f.maxItems } : {}),
          ...about,
        };
      case 'union':
        return { anyOf: f.options!.map((o) => one(o.field)), ...about };
      default:
        return {
          type: media ? 'string' : f.type,
          ...about,
          ...(f.format ? { format: f.format } : {}),
          ...(f.enum ? { enum: choices(f).map((c) => c.value) } : {}),
          ...(f.minimum !== undefined ? { minimum: f.minimum } : {}),
          ...(f.maximum !== undefined ? { maximum: f.maximum } : {}),
        };
    }
  };
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(schema).map(([k, f]) => [k, one(f)])),
    required: Object.keys(schema).filter((k) => schema[k]!.required),
  };
}
