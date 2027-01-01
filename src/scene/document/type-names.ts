/** Other names for masks and letter animators, which are kept as modifiers. */
import { EngineError } from '../../core/errors';
import type { PropertyType } from './types';

interface Name {
  key: string;
  type?: PropertyType;
  /** Values by their other name. */
  values?: Record<string, string | boolean>;
}
const same = (from: string, to: string, names: string): Record<string, Name> =>
  Object.fromEntries(names.split(' ').map((n) => [`${from}/${n}`, { key: `${to}/${n}` }]));
const T = 'modifier/text';
export const NAMES: Record<string, Record<string, Name>> = {
  'modifier/mask': same('mask', 'modifier/mask', 'mode opacity feather inverted expansion'),
  [T]: {
    'text_animator/positionX': { key: `${T}/x` },
    'text_animator/positionY': { key: `${T}/y` },
    'text_animator/rotation': { key: `${T}/rotation` },
    'text_animator/opacity': { key: `${T}/opacity` },
    'text_animator/scaleX': { key: `${T}/scale` },
    'text_animator/scaleY': { key: `${T}/scaleY` },
    'text_animator/selectorStart': { key: `${T}/start` },
    'text_animator/selectorEnd': { key: `${T}/end` },
    'text_animator/selectorOffset': { key: `${T}/offset` },
    'text_animator/selectorAmount': { key: `${T}/amount` },
    'text_animator/selectorSmoothness': { key: `${T}/softness` },
    'text_animator/tracking': { key: `${T}/tracking` },
    'text_animator/skew': { key: `${T}/skew` },
    'text_animator/fillColorEnabled': { key: `${T}/colorEnabled` },
    'text_animator/fillColor': { key: `${T}/color` },
    'text_animator/strokeColorEnabled': { key: `${T}/strokeEnabled` },
    'text_animator/strokeColor': { key: `${T}/strokeColor` },
    'text_animator/strokeWidth': { key: `${T}/strokeWidth` },
    'text_animator/blurX': { key: `${T}/blur` },
    'text_animator/selectorShape': {
      key: `${T}/shape`,
      type: 'Enum',
      values: {
        Square: 'Even',
        RampUp: 'RampUp',
        RampDown: 'RampDown',
        Triangle: 'Triangle',
        Round: 'Round',
        Smooth: 'Smooth',
      },
    },
    'text_animator/selectorTiming': {
      key: `${T}/spoken`,
      type: 'Enum',
      values: { None: 'Any', Past: 'Past', Current: 'Now', Future: 'Next' },
    },
    'text_animator/selectorBasedOn': {
      key: `${T}/unit`,
      type: 'Enum',
      values: { Characters: 'Character', Words: 'Word', Lines: 'Line' },
    },
    'text_animator/selectorRandomize': {
      key: `${T}/order`,
      type: 'Bool',
      values: { true: 'Random', false: 'Forward' },
    },
  },
};
const ALL: Record<string, Name> = Object.assign({}, ...Object.values(NAMES));
export const nameOf = (type: string, property: string): Name | undefined => NAMES[type]?.[property];
export const plainName = (property: string): Name | undefined => ALL[property];
/** A value on its way in. */
export function toOwn(n: Name | undefined, property: string, value: unknown): unknown {
  if (!n?.values) {
    return value;
  }
  const v = n.values[String(value)];
  if (v === undefined) {
    throw new EngineError(
      `"${String(value)}" is not valid for "${property}". Use ${Object.keys(n.values).join(', ')}`,
    );
  }
  return v;
}
/** And on its way out. */
export const fromOwn = (n: Name | undefined, value: unknown): unknown =>
  n?.values
    ? n.type === 'Bool'
      ? n.values.true === value
      : (Object.keys(n.values).find((k) => n.values![k] === value) ?? value)
    : value;
