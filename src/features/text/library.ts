import { addShelf, asset, type CardArt, labelOf, rgb } from '../../editor/library';
import type { AssetDefinition, AssetResult } from '../../scene/api/asset';
import type { Mixframe } from '../../editor/sdk';

const SERIF = 'Georgia, "Times New Roman", serif';
export const SANS = 'Inter, "Helvetica Neue", Arial, sans-serif';
const NARROW = '"Arial Narrow", "Helvetica Neue Condensed", Impact, sans-serif';
const MONO = 'ui-monospace, Menlo, Consolas, monospace';
interface TextLook {
  size: number;
  weight?: string;
  font?: string;
  color?: string;
  spacing?: number;
  line?: number;
  italic?: boolean;
  align?: string;
  plate?: string;
  radius?: number;
  stroke?: string;
  strokeWidth?: number;
  shadow?: string;
  blur?: number;
  enter?: [string, Record<string, unknown>?, number?];
}
const WEIGHT: Record<string, string> = {
  light: '300',
  normal: '400',
  medium: '500',
  semiBold: '600',
  bold: '700',
  extraBold: '800',
  heavy: '900',
};
const RISE: TextLook['enter'] = [
  'pan',
  { 'animation/pan/direction': -Math.PI / 2, 'animation/pan/distance': 0.04 },
];
const look = (id: string, label: string, group: string, sample: string, l: TextLook): AssetDefinition =>
  asset(id, label, group, 'text', { sample, look: l }, { blockType: '//ly.img.ubq/text' });
const TEXT = [
  look('title', 'Title', 'Basics', 'Add a title', {
    size: 150,
    weight: 'extraBold',
    spacing: -0.025,
    align: 'Center',
  }),
  look('heading', 'Subtitle', 'Basics', 'Add a subtitle', {
    size: 84,
    weight: 'semiBold',
    spacing: -0.01,
    align: 'Center',
  }),
  look('body', 'Body text', 'Basics', 'Add body text', { size: 46, weight: 'normal', line: 1.35 }),
  look('headline-slab', 'Slab', 'Headlines', 'BREAKING', {
    size: 170,
    weight: 'heavy',
    font: NARROW,
    align: 'Center',
    enter: ['pop'],
  }),
  look('headline-plate', 'Label', 'Headlines', 'Episode one', {
    size: 96,
    weight: 'extraBold',
    plate: '#ffffff',
    color: '#101114',
    align: 'Center',
    enter: ['wipe', { 'animation/wipe/direction': 'Right' }],
  }),
  look('headline-outline', 'Outline', 'Headlines', 'OUTLINE', {
    size: 160,
    weight: 'heavy',
    stroke: '#ffffff',
    strokeWidth: 4,
    color: '#101114',
    align: 'Center',
    enter: ['fade'],
  }),
  look('headline-glow', 'Neon', 'Headlines', 'After hours', {
    size: 130,
    weight: 'bold',
    color: '#ffd9f1',
    shadow: '#ff3fa8',
    blur: 34,
    align: 'Center',
    enter: ['blur'],
  }),
  look('title-serif', 'Feature', 'Titles', 'The Long Road', {
    size: 132,
    weight: 'normal',
    font: SERIF,
    spacing: -0.01,
    align: 'Center',
    enter: ['blur', {}, 1.4],
  }),
  look('title-italic', 'Chapter', 'Titles', 'Golden hour', {
    size: 120,
    weight: 'normal',
    font: SERIF,
    italic: true,
    color: '#f3d9a4',
    align: 'Center',
    enter: ['fade', {}, 1.2],
  }),
  look('title-wide', 'Wide', 'Titles', 'ORBIT', {
    size: 96,
    weight: 'light',
    spacing: 0.42,
    align: 'Center',
    enter: ['zoom', {}, 1.6],
  }),
  look('title-type', 'Typewriter', 'Titles', 'FADE IN:', {
    size: 72,
    weight: 'medium',
    font: MONO,
    enter: ['typewriter_text', {}, 1.6],
  }),
  look('lower-dark', 'Name plate', 'Lower thirds', 'Ada Moreno', {
    size: 54,
    weight: 'semiBold',
    plate: '#101114',
    radius: 12,
    enter: RISE,
  }),
  look('lower-colour', 'Tag', 'Lower thirds', 'Director', {
    size: 44,
    weight: 'bold',
    plate: '#ebe7dd',
    color: '#1c1c1b',
    radius: 40,
    enter: ['slide', { 'animation/slide/direction': 0 }],
  }),
  look('caption', 'Caption', 'Captions', 'Say it like this', {
    size: 58,
    weight: 'bold',
    plate: '#000000',
    radius: 10,
    align: 'Center',
  }),
  look('caption-bold', 'Bold caption', 'Captions', 'SAY IT LOUD', {
    size: 88,
    weight: 'heavy',
    color: '#fff36b',
    stroke: '#000000',
    strokeWidth: 7,
    align: 'Center',
    enter: ['pop', {}, 0.3],
  }),
];

/** A look, written in itself. */
export function textCard(a: AssetResult): CardArt {
  const p = (a.payload ?? {}) as Record<string, any>;
  const l = p.look as TextLook | undefined;
  if (!l) {
    return { class: 'type', text: labelOf(a) };
  }
  const size = Math.max(13, Math.min(p.sample.length > 6 ? 19 : 25, l.size / 6));
  return {
    class: 'type',
    text: p.sample as string,
    style: {
      fontFamily: l.font ?? SANS,
      fontWeight: WEIGHT[l.weight ?? 'bold']!,
      fontSize: `${size}px`,
      fontStyle: l.italic ? 'italic' : 'normal',
      letterSpacing: `${l.spacing ?? 0}em`,
      ...(l.color ? { color: l.color } : {}),
      ...(l.stroke
        ? { WebkitTextStroke: `${(l.strokeWidth ?? 4) / 3}px ${l.stroke}`, paintOrder: 'stroke' }
        : {}),
      ...(l.shadow ? { textShadow: `0 0 10px ${l.shadow}` } : {}),
      ...(l.plate ? { '--plate': l.plate, '--plate-radius': `${(l.radius ?? 0) / 4}px` } : {}),
    },
  };
}

/** Create a text block in one of the library's looks. */
export async function applyText(sdk: Mixframe, a: AssetResult): Promise<number | undefined> {
  const { block: B, scene, asset: assets } = sdk.engine;
  const l = (a.payload as unknown as { look: TextLook }).look;
  const page = scene.getCurrentPage()!;
  const id = await assets.defaultApplyAsset({ ...a, payload: {} });
  if (id === undefined) {
    return undefined;
  }
  const k =
    Math.min(B.getWidth(page) / 1920, B.getHeight(page) / 1080) *
    (B.getHeight(page) > B.getWidth(page) ? 1.4 : 1);
  B.replaceText(
    id,
    (a.payload as unknown as { sample: string }).sample
      .replace(/^Add (a )?/, '')
      .replace(/^./, (c) => c.toUpperCase()),
  );
  B.setTypeface(id, { name: l.font ?? SANS, fonts: [] });
  B.setTextFontWeight(id, l.weight ?? 'bold');
  if (l.italic) {
    B.setTextFontStyle(id, 'italic');
  }
  B.setTextFontSize(id, l.size * k);
  B.setFloat(id, 'text/letterSpacing', l.spacing ?? 0);
  B.setFloat(id, 'text/lineHeight', l.line ?? 1.12);
  B.setEnum(id, 'text/horizontalAlignment', l.align ?? 'Left');
  const c = rgb(l.color ?? '#ffffff');
  B.setFillSolidColor(id, c.r, c.g, c.b, 1);
  if (l.plate) {
    B.setBool(id, 'backgroundColor/enabled', true);
    B.setColor(id, 'backgroundColor/color', rgb(l.plate));
    for (const s of ['Left', 'Right']) {
      B.setFloat(id, `backgroundColor/padding${s}`, l.size * k * 0.42);
    }
    for (const s of ['Top', 'Bottom']) {
      B.setFloat(id, `backgroundColor/padding${s}`, l.size * k * 0.2);
    }
    B.setFloat(id, 'backgroundColor/cornerRadius', (l.radius ?? 0) * k);
  }
  if (l.stroke) {
    B.setStrokeEnabled(id, true);
    B.setStrokeColor(id, rgb(l.stroke));
    B.setStrokeWidth(id, (l.strokeWidth ?? 4) * k);
    B.setStrokeCornerGeometry(id, 'Round');
  }
  if (l.shadow) {
    B.setDropShadowEnabled(id, true);
    B.setDropShadowColor(id, rgb(l.shadow, 0.95));
    B.setDropShadowOffsetX(id, 0);
    B.setDropShadowOffsetY(id, 0);
    B.setDropShadowBlurRadiusX(id, (l.blur ?? 20) * k);
    B.setDropShadowBlurRadiusY(id, (l.blur ?? 20) * k);
  }
  if (l.enter) {
    const m = B.createAnimation(l.enter[0], true);
    for (const [key, v] of Object.entries(l.enter[1] ?? {})) {
      assets.setAny(m, key, v);
    }
    if (l.enter[2]) {
      B.setDuration(m, l.enter[2]);
    }
    B.setInAnimation(id, m);
  }
  B.setName(id, '');
  B.setPosition(
    id,
    (B.getWidth(page) - B.getFrameWidth(id)) / 2,
    B.getHeight(page) * (/^(caption|lower)/.test(a.id) ? 0.82 : 0.5) - B.getFrameHeight(id) / 2,
  );
  return id;
}

/** Fills its part of the library. */
export function stockText(sdk: Mixframe): void {
  addShelf(sdk, 'ly.img.text', TEXT, (a) => applyText(sdk, a));
}
