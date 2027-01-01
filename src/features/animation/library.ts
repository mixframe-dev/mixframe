import { EngineError } from '../../core/errors';
import { addShelf, asset, type CardArt, selectedFor } from '../../editor/library';
import type { AssetDefinition, AssetResult } from '../../scene/api/asset';
import type { Mixframe } from '../../editor/sdk';

type Move = [string, string, Record<string, unknown>?];
const motion = (when: 'in' | 'out' | 'loop', list: Move[]): AssetDefinition[] =>
  list.map(([type, label, props]) =>
    asset(`${when}-${type}`, label, { in: 'In', out: 'Out', loop: 'Loop' }[when], 'animation', {
      when,
      type,
      props: props ?? {},
    }),
  );
const EDGES: Move[] = [
  ['fade', 'Fade'],
  ['pan', 'Rise', { 'animation/pan/direction': -Math.PI / 2, 'animation/pan/distance': 0.06 }],
  ['slide', 'Slide'],
  ['zoom', 'Zoom'],
  ['pop', 'Pop'],
  ['blur', 'Blur'],
  ['wipe', 'Wipe'],
  ['spin', 'Spin'],
  ['typewriter_text', 'Typewriter'],
];
const letters = (
  when: 'in' | 'out' | 'loop',
  id: string,
  label: string,
  seconds: number,
  v: Record<string, unknown>,
  easing = 'EaseOutQuart',
): AssetDefinition => {
  const type = when === 'loop' ? 'letters_text_loop' : 'letters_text';
  return asset(
    `${when}-letters-${id}`,
    label,
    { in: 'Text in', out: 'Text out', loop: 'Text loop' }[when],
    'animation',
    {
      when,
      type,
      props: {
        'playback/duration': seconds,
        animationEasing: easing,
        ...Object.fromEntries(Object.entries(v).map(([k, x]) => [`animation/${type}/${k}`, x])),
      },
    },
  );
};
const STYLES: [string, string, number, Record<string, unknown>, string?][] = [
  ['rise', 'Letters rise', 1.1, { y: 0.8, overlap: 0.88 }],
  ['drop', 'Letters drop', 1.2, { y: -1.2, overlap: 0.86 }, 'EaseOutBack'],
  ['words', 'Words rise', 1.1, { unit: 'Word', y: 0.6, overlap: 0.7 }],
  ['lines', 'Line by line', 1.2, { unit: 'Line', y: 0.7, overlap: 0.5 }],
  ['blur', 'Letters focus', 1.4, { y: 0, blur: 1, overlap: 0.85 }, 'EaseOut'],
  ['track', 'Cinematic tracking', 2.2, { y: 0, spread: 0.45, blur: 0.4, overlap: 1 }, 'EaseOutQuart'],
  ['pop', 'Letters pop', 1, { y: 0, scale: 0, overlap: 0.85 }, 'EaseOutBack'],
  ['scatter', 'Scatter', 1.4, { x: 1.2, y: 1.4, rotation: 2, scale: 0.4, order: 'Random', overlap: 0.8 }],
  ['flicker', 'Random reveal', 1.2, { y: 0, order: 'Random', overlap: 0.9 }, 'Linear'],
];
const LETTERS = [
  ...STYLES.map(([id, l, s, v, e]) => letters('in', id, l, s, v, e)),
  ...STYLES.map(([id, l, s, v, e]) => letters('out', id, l, s, v, e)),
  letters('loop', 'wave', 'Wave', 1.6, { y: -0.18, overlap: 0.6 }, 'Linear'),
  letters('loop', 'breathe', 'Letters pulse', 1.8, { y: 0, scale: 1.15, overlap: 0.7 }, 'Linear'),
];
const ANIMATIONS = [
  ...motion('in', EDGES),
  ...motion('out', EDGES),
  ...motion('loop', [
    ['breathing_loop', 'Breathe'],
    ['pulsating_loop', 'Pulse'],
    ['sway_loop', 'Sway'],
    ['jump_loop', 'Bounce'],
    ['spin_loop', 'Spin'],
    ['fade_loop', 'Blink'],
  ]),
  ...LETTERS,
];

export function animationCard(a: AssetResult): CardArt {
  const { when, type } = (a.payload ?? {}) as { when?: string; type?: string };
  return { class: `move move-${when} move-${type}`, text: 'Aa' };
}

/** Fills its part of the library. */
export function stockAnimations(sdk: Mixframe): void {
  const { asset: assets, block: B } = sdk.engine;
  addShelf(sdk, 'ly.img.animation', ANIMATIONS, async (a) => {
    const p = a.payload as unknown as {
      when: 'in' | 'out' | 'loop';
      type: string;
      props: Record<string, unknown>;
    };
    for (const id of selectedFor(sdk, 'an animation')) {
      if (/_text/.test(p.type) && !B.getType(id).endsWith('/text')) {
        throw new EngineError('This animation only works on text');
      }
      const m = B.createAnimation(p.type, true);
      for (const [k, v] of Object.entries(p.props)) {
        assets.setAny(m, k, v);
      }
      if (p.when === 'in') {
        B.setInAnimation(id, m);
      } else if (p.when === 'out') {
        B.setOutAnimation(id, m);
      } else {
        B.setLoopAnimation(id, m);
      }
    }
    return undefined;
  });
}
