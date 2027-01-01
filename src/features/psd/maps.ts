/** What Photoshop calls things, and what they are called here. */
import type { AdjustmentLayer, BlendMode as PsdBlend, Color as PsdColor } from 'ag-psd';
import type { BLEND_MODES } from '../../scene/document/schema';
import type { Color } from '../../scene/document/types';

export type Blend = (typeof BLEND_MODES)[number];
export const BLENDS: [PsdBlend, string][] = [
  ['pass through', 'PassThrough'],
  ['normal', 'Normal'],
  ['darken', 'Darken'],
  ['multiply', 'Multiply'],
  ['color burn', 'ColorBurn'],
  ['linear burn', 'LinearBurn'],
  ['darker color', 'DarkenColor'],
  ['lighten', 'Lighten'],
  ['screen', 'Screen'],
  ['color dodge', 'ColorDodge'],
  ['linear dodge', 'LinearDodge'],
  ['lighter color', 'LightenColor'],
  ['overlay', 'Overlay'],
  ['soft light', 'SoftLight'],
  ['hard light', 'HardLight'],
  ['vivid light', 'VividLight'],
  ['linear light', 'LinearLight'],
  ['pin light', 'PinLight'],
  ['hard mix', 'HardMix'],
  ['difference', 'Difference'],
  ['exclusion', 'Exclusion'],
  ['subtract', 'Subtract'],
  ['divide', 'Divide'],
  ['hue', 'Hue'],
  ['saturation', 'Saturation'],
  ['color', 'Color'],
  ['luminosity', 'Luminosity'],
];

export function colorOf(c: PsdColor | undefined, a = 1): Color {
  if (c && 'r' in c) {
    return { r: c.r / 255, g: c.g / 255, b: c.b / 255, a };
  }
  if (c && 'fr' in c) {
    return { r: c.fr, g: c.fg, b: c.fb, a };
  }
  if (c && 'c' in c) {
    const k = 1 - c.k / 255;
    return { r: (1 - c.c / 255) * k, g: (1 - c.m / 255) * k, b: (1 - c.y / 255) * k, a };
  }
  if (c && 'k' in c) {
    const v = 1 - c.k / 255;
    return { r: v, g: v, b: v, a };
  }
  return { r: 0, g: 0, b: 0, a };
}
export const toPsd = (c: Color): { r: number; g: number; b: number } => ({
  r: Math.round(c.r * 255),
  g: Math.round(c.g * 255),
  b: Math.round(c.b * 255),
});

/** An effect with its values, by their names without the part they share. */
export interface EffectOf {
  type: string;
  values: Record<string, unknown>;
}
const CHANNELS = ['rgb', 'red', 'green', 'blue'] as const;
const CURVES = ['master', 'red', 'green', 'blue'] as const;

/** An adjustment of Photoshop as an effect, or null when there is none like it. */
export function effectOf(a: AdjustmentLayer): EffectOf | null {
  switch (a.type) {
    case 'brightness/contrast':
      return {
        type: 'adjustments',
        values: { brightness: (a.brightness ?? 0) / 150, contrast: (a.contrast ?? 0) / 100 },
      };
    case 'levels':
      return {
        type: 'levels',
        values: Object.fromEntries(
          CHANNELS.flatMap((k, i) => {
            const c = a.channels?.[i];
            return c
              ? [
                  [`${k}InBlack`, c.shadowInput / 255],
                  [`${k}InWhite`, c.highlightInput / 255],
                  [`${k}Gamma`, c.midtoneInput > 10 ? c.midtoneInput / 100 : c.midtoneInput],
                  [`${k}OutBlack`, c.shadowOutput / 255],
                  [`${k}OutWhite`, c.highlightOutput / 255],
                ]
              : [];
          }),
        ),
      };
    case 'curves':
      return a.channels?.length
        ? {
            type: 'color',
            values: Object.fromEntries(
              CURVES.flatMap((k, i) => {
                const c = a.channels![i];
                return c?.length
                  ? [[`curve/${k}`, c.map(({ input, output }) => ({ x: input / 255, y: output / 255 }))]]
                  : [];
              }),
            ),
          }
        : null;
    case 'exposure':
      if (a.offset || (a.gamma ?? 1) !== 1) {
        return null;
      }
      return { type: 'color', values: { exposure: Math.max(-5, Math.min(5, a.exposure ?? 0)) } };
    case 'vibrance':
      return {
        type: 'color',
        values: { vibrance: (a.vibrance ?? 0) / 100, saturation: (a.saturation ?? 0) / 100 },
      };
    case 'hue/saturation':
      return a.colorize || !a.master || a.master.lightness
        ? null
        : {
            type: 'color',
            values: { hue: a.master.hue / 180, saturation: a.master.saturation / 100 },
          };
    case 'invert':
      return { type: 'invert', values: {} };
    case 'posterize':
      return { type: 'posterize', values: { levels: Math.max(2, Math.min(12, a.levels ?? 4)) } };
    case 'threshold':
      return { type: 'threshold', values: { level: (a.level ?? 128) / 255 } };
    default:
      return null;
  }
}

/** The other way: the adjustments that do what an effect does, or null when they can't. */
export function adjustmentsOf({ type, values }: EffectOf): AdjustmentLayer[] | null {
  const n = (k: string): number => Number(values[k] ?? 0);
  switch (type) {
    case 'invert':
      return [{ type: 'invert' }];
    case 'posterize':
      return [{ type: 'posterize', levels: n('levels') }];
    case 'threshold':
      return [{ type: 'threshold', level: Math.round(n('level') * 255) }];
    case 'black-white':
      return n('amount') === 1
        ? [{ type: 'black & white', reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 }]
        : null;
    case 'levels':
      return [
        {
          type: 'levels',
          channels: CHANNELS.map((k) => ({
            shadowInput: Math.round(n(`${k}InBlack`) * 255),
            highlightInput: Math.round(n(`${k}InWhite`) * 255),
            midtoneInput: n(`${k}Gamma`),
            shadowOutput: Math.round(n(`${k}OutBlack`) * 255),
            highlightOutput: Math.round(n(`${k}OutWhite`) * 255),
          })),
        },
      ];
    case 'color': {
      const KNOWN = /^(amount|exposure|contrast|saturation|vibrance|hue|curve\/(master|red|green|blue))$/;
      const set = Object.entries(values).filter(([k, v]) => k !== 'amount' && changed(k, v));
      if (n('amount') !== 1 || set.some(([k]) => !KNOWN.test(k))) {
        return null;
      }
      const has = (...keys: string[]): boolean => set.some(([k]) => keys.includes(k));
      const curve = (k: string): { input: number; output: number }[] =>
        ((values[`curve/${k}`] as { x: number; y: number }[] | undefined) ?? []).map(({ x, y }) => ({
          input: Math.round(x * 255),
          output: Math.round(y * 255),
        }));
      return [
        ...(has('exposure')
          ? [{ type: 'exposure' as const, exposure: n('exposure'), offset: 0, gamma: 1 }]
          : []),
        ...(has('contrast')
          ? [
              {
                type: 'brightness/contrast' as const,
                brightness: 0,
                contrast: Math.round(n('contrast') * 100),
              },
            ]
          : []),
        ...(has('curve/master', 'curve/red', 'curve/green', 'curve/blue')
          ? [{ type: 'curves' as const, channels: CURVES.map(curve) }]
          : []),
        ...(has('vibrance', 'saturation')
          ? [
              {
                type: 'vibrance' as const,
                vibrance: Math.round(n('vibrance') * 100),
                saturation: Math.round(n('saturation') * 100),
              },
            ]
          : []),
        ...(has('hue')
          ? [
              {
                type: 'hue/saturation' as const,
                master: {
                  hue: Math.round(n('hue') * 180),
                  saturation: 0,
                  lightness: 0,
                },
              },
            ]
          : []),
      ];
    }
    default:
      return null;
  }
}
/** Whether a value of a color correction does anything. */
function changed(key: string, v: unknown): boolean {
  if (Array.isArray(v)) {
    const p = v as { x: number; y: number }[];
    return p.some(({ x, y }) => (/hue/.test(key) ? y !== 0.5 && y !== 0 : Math.abs(x - y) > 1e-6));
  }
  return typeof v === 'number'
    ? v !== 0 && !/^key\/|^lut\//.test(key)
    : key === 'lut/fileURI'
      ? v !== ''
      : v === true;
}
