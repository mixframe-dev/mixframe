import {
  type InputField,
  type InputSchema,
  type Input,
  nameOf,
  isMediaField,
  startOf,
  choices,
  singular,
  shapesOf,
} from '../../core/schema/fields';
import type { ButtonOptions, Builder, SelectValue } from './builder';
import { KeyField, JsonField } from './fields';
import type { Mixframe } from '../sdk';
import { fromHex, toHex } from '../../scene/effects/shaders';

/** Which shape someone picked where a value could be several. */
const picked = new Map<string, number>();

export type Path = (string | number)[];

/** One media question, wherever it sits. */
export interface MediaSpot {
  id: string;
  label: string;
  field: InputField;
  value: unknown;
  set(v: unknown): void;
  suffix?: ButtonOptions;
  top: boolean;
  /** Another field of the same object. */
  beside(key: string): {
    field: InputField | undefined;
    value: unknown;
  };
}

export const lookup = (v: unknown, path: Path): unknown => path.reduce((o: any, k) => o?.[k], v);

export function assign(o: unknown, [key, ...rest]: Path, v: unknown): unknown {
  if (key === undefined) {
    return v;
  }
  if (Array.isArray(o)) {
    return o.map((x, i) => (i === key ? assign(x, rest, v) : x));
  }
  const { [key]: old, ...others } = (o ?? {}) as Record<string | number, unknown>;
  const next = assign(old, rest, v);
  // Keep the order of keys, so named entries don't jump while they are edited.
  return next === undefined
    ? others
    : old === undefined
      ? { ...others, [key]: next }
      : Object.fromEntries(Object.entries(o as object).map(([k, x]) => [k, k === String(key) ? next : x]));
}

/** Draw a schema as controls, at any depth. Plugins' settings and models' questions both use it. */
export function form(
  b: Builder,
  sdk: Mixframe,
  name: string,
  schema: InputSchema,
  root: { get(): Input; set(v: Input): void },
  media?: (spot: MediaSpot) => void,
): void {
  const put = (path: Path, v: unknown): void => root.set(assign(root.get(), path, v) as Input);
  const at = (path: Path): any => lookup(root.get(), path);
  const fields = (s: InputSchema, path: Path, tagged = false): void => {
    const all = Object.entries(s)
      .filter(([, f]) => !f.hidden)
      .filter(([, f]) => f.const === undefined || (f.const === true && !tagged));
    const more = all.filter(([, f]) => f.advanced);
    const draw = ([k, f]: [string, InputField]): void =>
      one(f, [...path, k], nameOf(k, f), { beside: (key) => ({ field: s[key], value: at([...path, key]) }) });
    all.filter(([, f]) => !f.advanced).forEach(draw);
    if (more.length) {
      b.Section(`more.${path.join('.')}`, {
        title: 'More',
        collapsed: true,
        children: () => more.forEach(draw),
      });
    }
  };
  const one = (
    f: InputField,
    path: Path,
    inputLabel: string,
    o: {
      suffix?: ButtonOptions;
      entry?: boolean;
      actions?: (ButtonOptions & { id: string })[];
      beside?: MediaSpot['beside'];
    } = {},
  ): void => {
    const value = at(path);
    const id = `field.${path.join('.')}`;
    const set = (v: unknown): void => put(path, v);
    const { suffix } = o;
    const optional = !f.required && !o.entry;
    const off =
      optional && f.default === undefined
        ? [
            {
              id: 'off',
              icon: 'close',
              tooltip: `Leave out ${inputLabel.toLowerCase()}`,
              onClick: () => set(undefined),
            },
          ]
        : [];
    const actions = [...off, ...(o.actions ?? [])];
    if (isMediaField(f)) {
      media?.({
        id,
        label: inputLabel,
        field: f,
        value,
        set,
        suffix,
        top: path.length === 1,
        beside: o.beside ?? (() => ({ field: undefined, value: undefined })),
      });
      return;
    }
    if (f.const !== undefined && f.const !== true) {
      return;
    }
    if (
      ['object', 'array', 'record', 'union'].includes(f.type) &&
      value === undefined &&
      (off.length || o.entry)
    ) {
      b.Button(id, {
        label: `Add ${inputLabel.toLowerCase()}`,
        icon: 'plus',
        onClick: () => set(startOf(f)),
        ...(suffix ? { suffix } : {}),
      });
      return;
    }
    if (f.enum) {
      const list = choices(f);
      const none: SelectValue[] = !optional || f.default !== undefined ? [] : [{ id: '', label: 'Default' }];
      b.Select(id, {
        inputLabel,
        value: value === undefined ? '' : String(value),
        values: [...none, ...list],
        setValue: (v) => set(list.find((x) => x.id === v)?.value),
        suffix,
      });
      return;
    }
    const about = (): void => {
      if (f.description) {
        b.Text(`${id}.about`, { content: f.description });
      }
    };
    switch (f.type) {
      case 'boolean':
        b.Checkbox(id, { inputLabel, value: !!value, setValue: set, suffix });
        return;
      case 'string':
        if (f.format === 'voice' && !f.enum) {
          const p = sdk.providers
            .list('text-to-speech')
            .find((x) => x.id === name.split('.').slice(1).join('.'));
          if (p && (p.voices || p.clones)) {
            b.Button(id, {
              inputLabel,
              label: sdk.voices.name(value as string) ?? ((value as string) || 'Choose a voice'),
              icon: 'audio',
              labelAlignment: 'left',
              suffix,
              onClick: () => {
                void sdk.actions.run('voice.choose', { provider: p.id, value, pick: set });
              },
            } as never);
            return;
          }
        }
        if (f.format === 'color') {
          b.ColorInput(id, {
            inputLabel,
            value: fromHex((value as string) ?? '#ffffff'),
            setValue: (c) => set(toHex(c)),
            suffix,
          });
          return;
        }
        {
          const x = {
            inputLabel,
            value: (value as string) ?? '',
            placeholder: f.placeholder,
            setValue: (v: string) => set(v || (o.entry ? '' : undefined)),
            suffix,
          };
          if (f.multiline) {
            b.TextArea(id, x);
          } else {
            b.TextInput(id, x);
          }
          return;
        }
      case 'object':
        b.Group(id, {
          title: inputLabel,
          actions,
          children: () => {
            about();
            fields(f.fields ?? {}, path);
          },
        });
        return;
      case 'array': {
        const list = (value ?? []) as unknown[];
        const item = f.items!;
        const label = singular(inputLabel);
        const full = list.length >= (f.maxItems ?? Infinity);
        const fixed = list.length <= (f.minItems ?? 0);
        b.Group(id, {
          title: inputLabel,
          flat: true,
          actions: [
            ...actions,
            {
              id: 'add',
              icon: 'plus',
              tooltip: full ? `Up to ${f.maxItems}` : `Add ${label.toLowerCase()}`,
              isDisabled: full,
              onClick: () => set([...(at(path) ?? []), startOf(item)]),
            },
          ],
          children: () => {
            about();
            list.forEach((_, i) => {
              const remove = {
                id: 'remove',
                icon: 'trash',
                tooltip: `Remove ${label.toLowerCase()} ${i + 1}`,
                isDisabled: fixed,
                onClick: () => set((at(path) as unknown[]).filter((__, j) => j !== i)),
              };
              const up = {
                id: 'up',
                icon: 'chevronUp',
                tooltip: 'Move up',
                isDisabled: i === 0,
                onClick: () => {
                  const next = [...(at(path) as unknown[])];
                  [next[i - 1], next[i]] = [next[i], next[i - 1]];
                  set(next);
                },
              };
              one(item, [...path, i], `${item.title ?? label} ${i + 1}`, {
                entry: true,
                suffix: remove,
                actions: [up, remove],
              });
            });
            if (!list.length) {
              b.Text(`${id}.none`, { content: 'None yet' });
            }
          },
        });
        return;
      }
      case 'record': {
        const names = Object.keys((value ?? {}) as object);
        const item = f.items!;
        const fresh = (): string => {
          const has = Object.keys(at(path) ?? {});
          let n = has.length + 1;
          while (has.includes(`name${n}`)) {
            n++;
          }
          return `name${n}`;
        };
        b.Group(id, {
          title: inputLabel,
          flat: true,
          actions: [
            ...actions,
            {
              id: 'add',
              icon: 'plus',
              tooltip: `Add ${singular(inputLabel).toLowerCase()}`,
              onClick: () => set({ ...(at(path) ?? {}), [fresh()]: startOf(item) ?? null }),
            },
          ],
          children: () => {
            about();
            names.forEach((k, i) =>
              b.Group(`${id}.${i}`, {
                title: k,
                actions: [
                  {
                    id: 'remove',
                    icon: 'trash',
                    tooltip: `Remove ${k}`,
                    onClick: () => {
                      const { [k]: _, ...rest } = at(path);
                      set(rest);
                    },
                  },
                ],
                children: () => {
                  b.View(`${id}.${i}.name`, {
                    component: KeyField,
                    props: {
                      label: 'Name',
                      value: k,
                      taken: (v: string) => v in at(path),
                      onChange: (v: string) =>
                        set(
                          Object.fromEntries(Object.entries(at(path)).map(([x, y]) => [x === k ? v : x, y])),
                        ),
                    },
                  });
                  one(item, [...path, k], item.title ?? 'Value', { entry: true });
                },
              }),
            );
            if (!names.length) {
              b.Text(`${id}.none`, { content: 'None yet' });
            }
          },
        });
        return;
      }
      case 'union': {
        const key = `${name}.${path.join('.')}`;
        const fit = shapesOf(f, value);
        const mine = picked.get(key);
        const shape =
          mine !== undefined && (fit.includes(mine) || value === undefined) ? mine : (fit[0] ?? 0);
        const { field } = f.options![shape]!;
        b.Group(id, {
          title: inputLabel,
          actions,
          children: () => {
            about();
            b.Select(`${id}.shape`, {
              value: String(shape),
              tooltip: inputLabel,
              values: f.options!.map((x, i) => ({ id: String(i), label: x.label })),
              setValue: (v) => {
                picked.set(key, Number(v));
                set(startOf(f.options![Number(v)]!.field, true));
              },
            });
            if (field.type === 'object') {
              fields(field.fields ?? {}, path, true);
            } else {
              one(field, path, field.title ?? 'Value', { entry: true, beside: o.beside });
            }
          },
        });
        return;
      }
      case 'json':
        b.View(id, {
          component: JsonField,
          props: { id, label: inputLabel, hint: f.description, value, suffix, onChange: set },
        });
        return;
      default: {
        const step = f.step ?? (f.type === 'integer' ? 1 : 0.1);
        const setValue = (v: number): void => set(f.type === 'integer' ? Math.round(v) : v);
        if (f.minimum !== undefined && f.maximum !== undefined && value !== undefined) {
          b.Slider(id, {
            inputLabel,
            value: value as number,
            min: f.minimum,
            max: f.maximum,
            step,
            setValue,
            suffix,
          });
        } else if (value === undefined) {
          b.TextInput(id, {
            inputLabel,
            value: '',
            placeholder: f.required ? '' : 'Automatic',
            setValue: (v) => {
              const n = Number(v);
              if (v.trim() && Number.isFinite(n)) {
                setValue(n);
              }
            },
          });
        } else {
          b.NumberInput(id, {
            inputLabel,
            value: value as number,
            min: f.minimum,
            max: f.maximum,
            step,
            unit: f.unit,
            setValue,
            suffix:
              suffix ??
              (off.length
                ? { icon: 'close', tooltip: 'Automatic', onClick: () => set(undefined) }
                : undefined),
          });
        }
      }
    }
  };
  fields(schema, []);
}
