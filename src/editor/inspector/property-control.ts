import { type SelectValue, type Builder, report } from '../components/builder';
import type { Mixframe } from '../sdk';
import { propertiesOf } from '../../scene/document/schema';
import type { DesignBlockId, Color } from '../../scene/document/types';
import { labelOfType } from '../../scene/effects/custom-effects';

type Id = DesignBlockId;

export const words = (s: string): string =>
  s
    .split('/')
    .pop()!
    .replace(/_text$|_loop$|_filter$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

export const values = (list: readonly string[], family = ''): SelectValue[] =>
  list.map((id) => ({ id, label: (family && labelOfType(`${family}/${id}`)) || words(id) }));

export const NONE: SelectValue = { id: '', label: 'None' };

export const DEG = 180 / Math.PI;

export interface PropertyOptions {
  label?: string;
  factor?: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  slider?: boolean;
  also?: string[];
}

/** One control for a property, chosen by the schema, with a keyframe toggle where the property animates. */
export function propertyControl(
  sdk: Mixframe,
  b: Builder,
  id: Id,
  property: string,
  o: PropertyOptions = {},
): void {
  const { edits: E, engine } = sdk;
  const short = engine.block.getType(id).slice(13);
  const d = propertiesOf(short)[property];
  if (!d) {
    return;
  }
  const all = [property, ...(o.also ?? [])];
  const k = o.factor ?? 1;
  const key = `${id}.${property}`;
  const inputLabel = o.label ?? d.label ?? words(property);
  if (/^(effect|transition)\/shader-/.test(short) && property.endsWith('FileURI')) {
    const on = !!E.get<string>(id, property);
    b.ButtonGroup(key, {
      inputLabel: words(d.label!),
      children: () => {
        b.Button('pick', {
          label: on ? 'Replace' : 'Pick a picture',
          icon: 'image',
          onClick: () =>
            sdk.actions.run('shader.pickImage', id, property).catch((e: unknown) => report(sdk, e)),
        });
        if (on) {
          b.Button('none', { icon: 'close', tooltip: 'Remove', onClick: () => E.set(id, property, '') });
        }
      },
    });
    return;
  }
  const here =
    d.animatable && !engine.runtime.evaluator.still && !/^(animation|transition)\//.test(short)
      ? E.keyAtPlayhead(id, property)
      : null;
  const moving = d.animatable === true && E.animated(id, property);
  const suffix =
    here === null ||
    (!moving && (!sdk.ui.hasFeature('keyframes') || (sdk.ui.model.phone && sdk.ui.level < 2)))
      ? undefined
      : {
          quiet: sdk.ui.level < 2,
          icon: here ? 'keyOn' : 'key',
          tooltip: here ? 'Remove keyframe' : 'Add keyframe',
          isActive: E.animated(id, property),
          onClick: () => {
            for (const p of all) {
              E.toggleKey(id, p);
            }
            if (!here && sdk.ui.hasFeature('keyframes')) {
              sdk.ui.setGlobalStateValue('nle.timeline.lanes', true);
            }
          },
        };
  const set = (v: string | number | boolean | Color): void => {
    for (const p of all) {
      E.set(id, p, v);
    }
  };
  if (d.type === 'Bool') {
    b.Checkbox(key, { inputLabel, value: E.get<boolean>(id, property), setValue: set });
  } else if (d.type === 'Enum') {
    b.Select(key, {
      inputLabel,
      value: E.get<string>(id, property),
      setValue: (v) => set(v as string),
      values: values(d.values!).map((v) => (d.labels?.[v.id] ? { ...v, label: d.labels[v.id]! } : v)),
    });
  } else if (d.type === 'Color') {
    b.ColorInput(key, { inputLabel, value: E.get<Color>(id, property), setValue: set, suffix });
  } else if (d.type === 'String') {
    b.TextInput(key, { inputLabel, value: E.get<string>(id, property), setValue: set });
  } else if (d.type !== 'Struct') {
    const min = o.min ?? (d.min === undefined ? undefined : d.min * k);
    const max = o.max ?? (d.max === undefined ? undefined : d.max * k);
    const range = min !== undefined && max !== undefined && o.slider !== false;
    const step = o.step ?? d.step ?? (d.type === 'Int' ? 1 : range ? (max - min) / 100 : 1);
    const common = {
      inputLabel,
      value: (E.get<number>(id, property) ?? 0) * k,
      setValue: (v: number) => set(d.type === 'Int' ? Math.round(v / k) : v / k),
      step,
      suffix,
    };
    if (range) {
      b.Slider(key, { ...common, min, max, centered: min < 0 });
    } else {
      b.NumberInput(key, { ...common, min, max, unit: o.unit });
    }
  }
}

/** System font stacks. Offer your own with `ui.setGlobalStateValue('typefaces', [{ name, fonts: [{ uri, weight, style }] }])`. */
export const FONTS = [
  'Inter, "Helvetica Neue", Arial, sans-serif',
  'Georgia, "Times New Roman", serif',
  '"Arial Narrow", "Helvetica Neue Condensed", Impact, sans-serif',
  'ui-monospace, Menlo, Consolas, monospace',
  '"Trebuchet MS", Verdana, sans-serif',
].map((name) => ({ name, fonts: [] as never[] }));

export function letterControl(
  p: (id: Id, property: string, o?: PropertyOptions) => void,
  id: Id,
  k: string,
): void {
  const n = k.split('/').pop()!;
  const letters = /text(_loop)?\//.test(k);
  if (n === 'colorEnabled' || n === 'strokeEnabled') {
    p(id, k, { label: n === 'colorEnabled' ? 'Own color' : 'Own outline' });
  } else if (n === 'textAnimationFollowTextTimings') {
    p(id, k, { label: 'When they are spoken' });
  } else if (letters && n === 'spoken') {
    p(id, k, { label: 'Spoken words' });
  } else if (letters && n === 'skew') {
    p(id, k, { factor: DEG, unit: '°' });
  } else if (letters && n === 'tracking') {
    p(id, k, { factor: 100, step: 1, unit: '%', slider: false });
  } else if (/\/direction$/.test(k) || (letters && n === 'rotation')) {
    p(id, k, { factor: DEG, unit: '°' });
  } else if (letters && ['x', 'y'].includes(n)) {
    p(id, k, { label: n === 'x' ? 'Move X' : 'Move Y', factor: 100, unit: '%' });
  } else if (
    letters &&
    [
      'scale',
      'opacity',
      'blur',
      'spread',
      'overlap',
      'start',
      'end',
      'offset',
      'softness',
      'amount',
    ].includes(n)
  ) {
    p(id, k, { factor: 100, step: 1, unit: '%', ...(n === 'scale' ? { slider: false } : {}) });
  } else {
    p(id, k, { step: 0.01 });
  }
}
