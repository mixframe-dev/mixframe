import { addShelf, asset, type CardArt, selectedFor, type Style } from '../../editor/library';
import type { AssetDefinition, AssetResult } from '../../scene/api/asset';
import { LOOKS, lookProperties } from '../../scene/effects/color';
import { isExtra, LIBRARY } from '../../scene/effects/library';
import { showSection } from '../../editor/inspector/show-section';
import type { Mixframe } from '../../editor/sdk';

const effect = (id: string, label: string, group: string, art: Style): AssetDefinition =>
  asset(
    `fx-${id}`,
    label,
    group,
    'effect',
    { effects: [[id, {}]], art },
    isExtra(`effect/${id}`) ? { extra: true } : {},
  );
const ORDER = ['Color', 'Blur and sharpen', 'Light', 'Picture', 'Keying', 'Edges'];
const FX_ART: Record<string, Style> = {
  'Blur and sharpen': { filter: 'blur(2px)' },
  sharpen: { filter: 'contrast(1.35)' },
  'unsharp-mask': { filter: 'contrast(1.5)' },
  'black-white': { filter: 'grayscale(1) contrast(1.1)' },
  limiter: { filter: 'contrast(.75)' },
  'edge-vignette': { class: 'vig' },
  crop: { clipPath: 'inset(16% 22%)' },
  'feather-edges': { WebkitMaskImage: 'radial-gradient(closest-side, #000 55%, transparent)' },
  letterbox: { boxShadow: 'inset 0 14px #000, inset 0 -14px #000' },
  grain: { filter: 'contrast(1.2) sepia(.2)' },
  lens: { transform: 'perspective(60px) rotateX(8deg) scale(1.15)' },
  'luma-key': { filter: 'grayscale(1) contrast(4)' },
  Blur: { filter: 'blur(2px)' },
  Light: { filter: 'brightness(1.3) saturate(1.3)' },
  Film: { filter: 'sepia(.35) contrast(1.15)' },
  Distort: { transform: 'skewX(-10deg) scale(1.1)' },
  Stylize: { class: 'split' },
  Reveal: { WebkitMaskImage: 'linear-gradient(90deg, #000 40%, transparent 70%)' },
  Keying: { class: 'key' },
};
const EFFECTS = [
  effect('color', 'Color correction', 'Color', { filter: 'saturate(1.2)' }),
  effect('duotone_filter', 'Tint', 'Color', { class: 'duo' }),
  ...ORDER.flatMap((g) => LIBRARY.effects.filter((e) => e.group === g)).map((e) =>
    effect(e.id, e.label, e.group, FX_ART[e.id] ?? FX_ART[e.group] ?? {}),
  ),
  effect('pixelize', 'Mosaic', 'Picture', { class: 'pix' }),
  ...LOOKS.map((l) =>
    asset(l.id, l.label, 'Looks', 'effect', {
      effects: [['color', Object.fromEntries(lookProperties(l.values))]],
      art: { filter: l.art },
    }),
  ),
  ...(
    [
      ['posterize', 'Posterize', { filter: 'contrast(1.9) saturate(1.5)' }],
      ['threshold', 'Threshold', { filter: 'grayscale(1) contrast(9)' }],
      ['tilt_shift', 'Tilt shift', { filter: 'blur(1.4px)' }],
      ['half_tone', 'Halftone', { class: 'dots' }],
      ['tv_glitch', 'Glitch', { class: 'split' }],
      ['shifter', 'RGB split', { class: 'split' }],
      ['mirror', 'Mirror', { transform: 'scaleX(-1)' }],
    ] as [string, string, Style][]
  ).map(([id, l, art]) => effect(id, l, 'Extra', art)),
  ...LIBRARY.effects
    .filter((e) => !ORDER.includes(e.group))
    .map((e) => effect(e.id, e.label, 'Extra', FX_ART[e.group] ?? {})),
];

/** What people reach for first, and what only a few need. */
const FRONT = [
  'black-white',
  'duotone_filter',
  'gaussian-blur',
  'glow',
  'edge-vignette',
  'grain',
  'sharpen',
  'pixelize',
];
const BACK = ['color', 'limiter', 'map-to-two', 'luma-key', 'levels'];
const rank = ({ id }: AssetDefinition): number => {
  const name = id.replace('fx-', '');
  const at = FRONT.indexOf(name);
  return at >= 0 ? at - FRONT.length : BACK.includes(name) ? 1 : 0;
};

export function effectCard(a: AssetResult): CardArt {
  const { class: name, ...style } = ((a.payload as { art?: Style } | undefined)?.art ?? {}) as Style;
  return { class: `scene ${name ?? ''}`, style };
}

/** Fills its part of the library. */
export function stockEffects(sdk: Mixframe): void {
  const { asset: assets, block: B } = sdk.engine;
  addShelf(
    sdk,
    'ly.img.effect',
    EFFECTS.toSorted((a, b) => rank(a) - rank(b)),
    async (a) => {
      for (const id of selectedFor(sdk, 'an effect')) {
        for (const [type, props] of (a.payload as unknown as { effects: [string, Record<string, unknown>][] })
          .effects) {
          if (type === 'color') {
            // A look replaces the values of the clip's color correction, so trying several doesn't pile them up.
            sdk.edits.color(id, props, true);
            showSection(sdk, 'color', 'color');
            continue;
          }
          const e = B.createEffect(type, true);
          for (const [k, v] of Object.entries(props)) {
            assets.setAny(e, k, v);
          }
          B.appendEffect(id, e);
          showSection(sdk, 'effects', 'effects', `fx.${e}`);
        }
      }
      return undefined;
    },
  );
}
