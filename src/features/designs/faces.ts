/** Typefaces with a voice of their own, for designs. Open licenses all, fetched when a text uses one. */
import { SANS } from '../text/library';

export interface Face {
  name: string;
  fonts: { uri: string; weight: string; style: 'normal' | 'italic'; subFamily: string }[];
}
const HOST = 'https://cdn.jsdelivr.net/npm/@fontsource/';
const face = (name: string, weights: [number, string][], italic: number[] = []): Face => {
  const id = name.toLowerCase().replace(/ /g, '-');
  const file = (w: number, style: string): string => `${HOST}${id}@6/files/${id}-latin-${w}-${style}.woff2`;
  return {
    name,
    fonts: [
      ...weights.map(([w, weight]) => ({
        uri: file(w, 'normal'),
        weight,
        style: 'normal' as const,
        subFamily: weight,
      })),
      ...italic.map((w) => ({
        uri: file(w, 'italic'),
        weight: weights.find(([n]) => n === w)![1],
        style: 'italic' as const,
        subFamily: 'Italic',
      })),
    ],
  };
};
export const FACES = {
  anton: face('Anton', [[400, 'normal']]),
  bebas: face('Bebas Neue', [[400, 'normal']]),
  archivo: face('Archivo Black', [[400, 'normal']]),
  abril: face('Abril Fatface', [[400, 'normal']]),
  serif: face('DM Serif Display', [[400, 'normal']], [400]),
  playfair: face(
    'Playfair Display',
    [
      [400, 'normal'],
      [700, 'bold'],
    ],
    [400],
  ),
  syne: face('Syne', [
    [500, 'medium'],
    [800, 'extraBold'],
  ]),
  grotesk: face('Space Grotesk', [
    [400, 'normal'],
    [700, 'bold'],
  ]),
  poppins: face('Poppins', [
    [400, 'normal'],
    [600, 'semiBold'],
    [800, 'extraBold'],
  ]),
  caveat: face('Caveat', [[700, 'bold']]),
  sans: { name: SANS, fonts: [] } as Face,
};
export type FaceId = keyof typeof FACES;
export const CSS_WEIGHT: Record<string, number> = {
  normal: 400,
  medium: 500,
  semiBold: 600,
  bold: 700,
  extraBold: 800,
};
let shown = false;
/** Makes them known to the page itself, so that the shelf can be set in them. */
export function showFaces(): void {
  if (shown || typeof FontFace === 'undefined') {
    return;
  }
  shown = true;
  for (const { name, fonts } of Object.values(FACES)) {
    for (const f of fonts) {
      const loaded = new FontFace(name, `url("${f.uri}")`, {
        weight: String(CSS_WEIGHT[f.weight]),
        style: f.style,
      });
      document.fonts.add(loaded);
      loaded.load().catch(() => {});
    }
  }
}
