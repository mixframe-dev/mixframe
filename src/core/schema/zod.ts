/** Zod in, plain fields out. The plain form draws the interface and travels as JSON; the original still checks values. */
import { z } from 'zod';
import {
  HEX,
  type Input,
  type InputField,
  type InputSchema,
  isMedia,
  mapInput,
  nameOf,
  singular,
  type MediaKind,
  type MediaRef,
} from './fields';

export type ZodInputs = z.ZodType<Record<string, unknown>, any>;
type Json = {
  type?: string | string[];
  anyOf?: Json[];
  oneOf?: Json[];
  enum?: (string | number | null)[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  default?: unknown;
  title?: string;
  description?: string;
  [meta: string]: any;
};
export interface Converted {
  inputs: InputSchema;
  parse(input: Input): Input;
}

/** A picture, video or sound in a Zod schema: `image: mediaInput('image').optional()`. */
export const mediaInput = (accept?: MediaKind | MediaKind[]): z.ZodType<MediaRef, MediaRef> =>
  z
    .custom<MediaRef>(isMedia, 'Choose a file')
    .meta({ nleField: 'media', ...(accept ? { accept } : {}) }) as unknown as z.ZodType<MediaRef, MediaRef>;
/** An area painted over the picture in another field: `area: maskInput('image')`. */
export const maskInput = (of: string): z.ZodType<MediaRef, MediaRef> =>
  z.custom<MediaRef>(isMedia, 'Paint over an area').meta({ nleField: 'mask', of }) as unknown as z.ZodType<
    MediaRef,
    MediaRef
  >;

/** A color in a Zod schema, as `#rrggbb` or `#rrggbbaa`: `tint: colorInput().default('#ff8800')`. */
export const colorInput = (): z.ZodString =>
  z.string().regex(HEX, 'Use a color such as #ff8800').meta({ format: 'color' }) as z.ZodString;

export function isZod(v: unknown): v is ZodInputs {
  if (!v || typeof v !== 'object') {
    return false;
  }
  if ('_zod' in v) {
    return true;
  }
  if ('_def' in v && typeof (v as { safeParse?: unknown }).safeParse === 'function') {
    throw new TypeError('This looks like a Zod 3 schema. Use Zod 4, or import from "zod/v4"');
  }
  return false;
}
/** Follow references and join intersections, so what is left can be read top to bottom. A shape inside itself stops there. */
function flatten(s: Json, root: Json, inside: string[] = []): Json {
  if (typeof s.$ref === 'string') {
    const { $ref, ...outer } = s;
    if (inside.includes($ref)) {
      return { ...outer, description: outer.description ?? 'The same shape again' };
    }
    const target =
      $ref === '#'
        ? root
        : $ref
            .slice(2)
            .split('/')
            .reduce((o: any, k: string) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root);
    const { $defs: _, ...rest } = target ?? {};
    return flatten({ ...rest, ...outer }, root, [...inside, $ref]);
  }
  const go = (x: Json): Json => flatten(x, root, inside);
  const each = (o: Record<string, Json>): Record<string, Json> =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, go(v)]));
  const { $defs: _, $schema: __, ...out } = s;
  if (s.properties) {
    out.properties = each(s.properties);
  }
  if (s.items) {
    out.items = go(s.items);
  }
  for (const k of ['anyOf', 'oneOf', 'prefixItems'] as const) {
    if (s[k]) {
      out[k] = (s[k] as Json[]).map(go);
    }
  }
  if (s.additionalProperties && typeof s.additionalProperties === 'object') {
    out.additionalProperties = go(s.additionalProperties);
  }
  if (s.allOf) {
    const parts = (s.allOf as Json[]).map(go);
    if (parts.every((x) => x.type === 'object' && x.properties)) {
      delete out.allOf;
      return {
        ...out,
        type: 'object',
        properties: Object.assign({}, ...parts.map((x) => x.properties)),
        required: [...new Set(parts.flatMap((x) => x.required ?? []))],
      };
    }
    out.allOf = parts;
  }
  return out;
}
const isNull = (x: Json): boolean => x.type === 'null';
const nullable = (s: Json): boolean =>
  [s.type].flat().includes('null') || !!(s.anyOf ?? s.oneOf)?.some(isNull);
function fieldsOf(s: Json): InputSchema {
  return Object.fromEntries(
    Object.entries((s.properties ?? {}) as Record<string, Json>).map(([key, x]) => {
      const f = fieldOf(x);
      const listed = !!s.required?.includes(key);
      // A plain required boolean means "say which", and an unchecked box says no. `z.literal(true)` means "has to be checked".
      if (listed && nullable(x)) {
        f.nullable = true;
      } else if (listed && f.type === 'boolean' && f.const === undefined) {
        f.default ??= false;
      } else if (listed) {
        f.required = true;
      }
      return [key, f];
    }),
  );
}
const word = (f: InputField): string =>
  ({
    string: f.enum ? 'Choice' : 'Text',
    number: 'Number',
    integer: 'Number',
    boolean: 'Yes or no',
    media: 'File',
    mask: 'Area',
    object: 'Group',
    array: 'List',
    record: 'Named values',
    union: 'Other',
    json: 'JSON',
  })[f.type];
function optionsOf(all: Json[]): NonNullable<InputField['options']> {
  const list = all.map((s) => {
    const field = fieldOf(s);
    const tag = Object.values(field.fields ?? {}).find((f) => f.const !== undefined && f.required);
    const value = field.const ?? tag?.const;
    return {
      label:
        field.title ??
        (value !== undefined
          ? nameOf(String(value))
          : field.type === 'array' && field.items
            ? `List of ${word(field.items).toLowerCase()}`
            : word(field)),
      field,
    };
  });
  // Two shapes with one name can't be told apart, so name their fields.
  return list.map((o, i) =>
    list.some((x, j) => j !== i && x.label === o.label)
      ? {
          ...o,
          label:
            Object.keys(o.field.fields ?? {})
              .map((k) => nameOf(k))
              .join(', ') || `${o.label} ${i + 1}`,
        }
      : o,
  );
}
function fieldOf(s: Json): InputField {
  // `nullable` adds a null that a form expresses by leaving the field empty.
  const types = [s.type ?? []].flat().filter((t) => t !== 'null');
  const union = (s.anyOf ?? s.oneOf)?.filter((x) => !isNull(x));
  if (union?.length === 1) {
    const { anyOf: _, oneOf: __, ...outer } = s;
    return fieldOf({ ...union[0], ...outer });
  }
  const {
    title,
    description,
    default: value,
    multiline,
    placeholder,
    advanced,
    unit,
    step = s.multipleOf,
  } = s;
  const more = Object.fromEntries(
    Object.entries({
      title,
      description,
      default: value ?? undefined,
      multiline,
      placeholder,
      advanced,
      unit,
      step,
    }).filter(([, v]) => v !== undefined),
  );
  // The standard way to say a string stands for a file.
  const file = /^(image|video|audio)\//.exec(
    typeof s.contentMediaType === 'string' ? s.contentMediaType : '',
  );
  if (file) {
    return { ...more, type: 'media', accept: file[1] as MediaKind };
  }
  if (s.nleField) {
    return {
      ...more,
      type: s.nleField,
      ...(s.accept ? { accept: s.accept } : {}),
      ...(s.of ? { of: s.of } : {}),
    };
  }
  if ('const' in s && ['string', 'number', 'boolean'].includes(typeof s.const)) {
    return { ...more, type: typeof s.const as 'string', const: s.const as string };
  }
  const values =
    s.enum?.filter((v) => v !== null) ??
    (union?.every((x) => 'const' in x) ? union.map((x) => x.const) : null);
  if (
    values?.length &&
    (values.every((v) => typeof v === 'string') || values.every((v) => typeof v === 'number'))
  ) {
    return {
      ...more,
      type: typeof values[0] === 'string' ? 'string' : 'number',
      enum: (values as (string | number)[]).map((v) =>
        s.labels?.[v] ? { id: v, label: String(s.labels[v]) } : v,
      ),
    };
  }
  if (union?.length) {
    return { ...more, type: 'union', options: optionsOf(union) };
  }
  const [type] = types;
  const json: InputField = {
    ...more,
    type: 'json',
    schema: Object.fromEntries(
      Object.entries(s).filter(([k]) => !['title', 'description', 'default'].includes(k)),
    ),
  };
  if (types.length !== 1) {
    return json;
  }
  if (type === 'object') {
    if (s.properties && Object.keys(s.properties).length) {
      return { ...more, type: 'object', fields: fieldsOf(s) };
    }
    const { propertyNames: names, additionalProperties: each } = s as {
      propertyNames?: Json;
      additionalProperties?: Json;
    };
    // A record with known names is an object in all but spelling.
    if (names?.enum && each) {
      return {
        ...more,
        type: 'object',
        fields: fieldsOf({
          properties: Object.fromEntries(names.enum.map((k) => [k, each])),
          required: s.required,
        }),
      };
    }
    return each && typeof each === 'object' && Object.keys(each).length
      ? { ...more, type: 'record', items: fieldOf(each) }
      : json;
  }
  if (type === 'array') {
    if (s.prefixItems || !s.items || !Object.keys(s.items).length) {
      return json;
    }
    const items = fieldOf(s.items);
    return {
      ...more,
      type: 'array',
      items: nullable(s.items) ? { ...items, nullable: true } : items,
      ...(s.minItems ? { minItems: s.minItems } : {}),
      ...(s.maxItems !== undefined ? { maxItems: s.maxItems } : {}),
    };
  }
  if (!['string', 'number', 'integer', 'boolean'].includes(type!)) {
    return json;
  }
  const whole = type === 'integer';
  const safe = (n: number | undefined): number | undefined =>
    n !== undefined && Math.abs(n) < Number.MAX_SAFE_INTEGER ? n : undefined;
  // An open limit such as `positive()` has no exact edge for a slider, except with whole numbers. Zod still enforces it.
  const minimum = safe(
    s.minimum ?? (whole && s.exclusiveMinimum !== undefined ? Math.floor(s.exclusiveMinimum) + 1 : undefined),
  );
  const maximum = safe(
    s.maximum ?? (whole && s.exclusiveMaximum !== undefined ? Math.ceil(s.exclusiveMaximum) - 1 : undefined),
  );
  return {
    ...more,
    type: type as InputField['type'],
    ...(type === 'string' && s.format === 'color' ? { format: 'color' as const } : {}),
    ...(minimum !== undefined ? { minimum } : {}),
    ...(maximum !== undefined ? { maximum } : {}),
  };
}
/** "Scenes 2, Prompt" for `['scenes', 1, 'prompt']`. */
function placeOf(schema: InputSchema, path: PropertyKey[]): string {
  const out: string[] = [];
  let fields: InputSchema | undefined = schema;
  let f: InputField | undefined;
  for (const key of path) {
    if (typeof key === 'number' && f?.type === 'array') {
      const name = out.pop() ?? '';
      f = f.items;
      out.push(`${f?.title ?? singular(name)} ${key + 1}`);
    } else {
      // Inside a choice of shapes, any that has the field will do for a name.
      f = f?.type === 'record' ? f.items : fields?.[String(key)];
      out.push(nameOf(String(key), f));
    }
    fields = f?.type === 'union' ? Object.assign({}, ...f.options!.map((o) => o.field.fields)) : f?.fields;
  }
  return out.join(', ');
}
export function fromZod(schema: ZodInputs, name = 'The schema'): Converted {
  const raw = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json;
  const json = flatten(raw, raw);
  if (json.type !== 'object' || !json.properties) {
    throw new TypeError(`${name} has to be a z.object`);
  }
  const inputs = fieldsOf(json);
  return {
    inputs,
    parse(input) {
      // A form leaves an empty field out, where a nullable one expects null.
      const r = schema.safeParse(
        mapInput(inputs, input, (f, v) => (f.nullable && v === undefined ? { value: null } : undefined)),
      );
      if (r.success) {
        return r.data;
      }
      let [issue] = r.error.issues as {
        path: PropertyKey[];
        message: string;
        errors?: { path: PropertyKey[]; message: string }[][];
      }[];
      let path = issue?.path ?? [];
      // For a union, the closest shape's own complaint says more than "Invalid input".
      while (issue?.errors?.length) {
        const near = issue.errors
          .filter((x) => x.length)
          .sort((a, b) => b[0]!.path.length - a[0]!.path.length)[0]?.[0];
        if (!near) {
          break;
        }
        issue = near;
        path = [...path, ...near.path];
      }
      throw new TypeError(
        path.length
          ? `${placeOf(inputs, path)}: ${issue!.message}`
          : (issue?.message ?? 'The input is not valid'),
      );
    },
  };
}
/** Fields from whichever form they come in: a Zod object, a JSON Schema of an object, or plain fields. */
export function fieldsFrom(
  schema: ZodInputs | InputSchema | Record<string, unknown>,
  name = 'The schema',
): InputSchema {
  if (isZod(schema)) {
    return fromZod(schema, name).inputs;
  }
  const s = schema as Json;
  if (s.type !== undefined && typeof s.type !== 'string') {
    return schema as InputSchema;
  } // A field called "type".
  if (s.type === undefined && !('$schema' in s)) {
    return schema as InputSchema;
  }
  const json = flatten(s, s);
  if (json.type !== 'object') {
    throw new TypeError(`${name} has to describe an object`);
  }
  return fieldsOf(json);
}
