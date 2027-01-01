/** The designs to start from. Everything in them is an ordinary layer. */
import type { FaceId } from './faces';
import type { StickerId } from './stickers';

export type Layer = { x: number; y: number; w: number; h?: number; turn?: number } & (
  | { is: 'rect'; color: string; radius?: number }
  | { is: 'ellipse'; color: string }
  | { is: 'sticker'; sticker: StickerId; color: string }
  /** The picture that is open, or a place for one. */
  | { is: 'photo'; radius?: number; mask?: StickerId | 'circle' }
  | {
      is: 'text';
      text: string;
      size: number;
      face: FaceId;
      color: string;
      weight?: string;
      italic?: boolean;
      align?: 'Left' | 'Center' | 'Right';
      spacing?: number;
      line?: number;
    }
);
export interface Design {
  id: string;
  label: string;
  group: string;
  width: number;
  height: number;
  color: string;
  layers: Layer[];
}
type Of<K extends Layer['is']> = Partial<Omit<Extract<Layer, { is: K }>, 'is'>>;
const rect = (x: number, y: number, w: number, h: number, color: string, o: Of<'rect'> = {}): Layer => ({
  is: 'rect',
  x,
  y,
  w,
  h,
  color,
  ...o,
});
const round = (x: number, y: number, w: number, color: string, h = w): Layer => ({
  is: 'ellipse',
  x,
  y,
  w,
  h,
  color,
});
const stick = (
  sticker: StickerId,
  x: number,
  y: number,
  w: number,
  color: string,
  o: Of<'sticker'> = {},
): Layer => ({ is: 'sticker', sticker, x, y, w, h: w, color, ...o });
const photo = (x: number, y: number, w: number, h: number, o: Of<'photo'> = {}): Layer => ({
  is: 'photo',
  x,
  y,
  w,
  h,
  ...o,
});
const text = (
  words: string,
  x: number,
  y: number,
  w: number,
  size: number,
  face: FaceId,
  color: string,
  o: Of<'text'> = {},
): Layer => ({ is: 'text', text: words, x, y, w, size, face, color, ...o });
const design = (
  id: string,
  label: string,
  group: string,
  width: number,
  height: number,
  color: string,
  layers: Layer[],
): Design => ({ id, label, group, width, height, color, layers });

export const DESIGNS: Design[] = [
  design('landed', 'Just landed', 'Posts', 1080, 1350, '#1d38e8', [
    photo(70, 70, 940, 800, { radius: 40 }),
    text('JUST LANDED', 64, 900, 960, 196, 'anton', '#d8ff3e', { line: 1.05 }),
    text('The spring collection is here', 70, 1176, 700, 44, 'grotesk', '#ffffff'),
    text('Shop now', 70, 1240, 400, 44, 'grotesk', '#d8ff3e', { weight: 'bold' }),
    stick('arrow', 900, 1180, 110, '#d8ff3e'),
  ]),
  design('half', 'Half price', 'Posts', 1080, 1080, '#ffd21f', [
    text('50%\nOFF', 60, 60, 1010, 390, 'archivo', '#161616', { line: 0.9, spacing: -0.04 }),
    stick('burst', 690, 640, 350, '#e8331c', { turn: 8 }),
    text('THIS WEEK\nONLY', 715, 758, 300, 50, 'archivo', '#ffffff', { align: 'Center', line: 1.1, turn: 8 }),
    text('Everything in store and online', 70, 960, 600, 40, 'grotesk', '#161616', { weight: 'bold' }),
  ]),
  design('quote', 'Quote', 'Posts', 1080, 1080, '#123c34', [
    text('\u201c', 70, 30, 300, 420, 'playfair', '#f7a072', { weight: 'bold', line: 1 }),
    text('Make it simple.\nThen make it\nsimpler.', 90, 350, 900, 124, 'playfair', '#f6f0e4', {
      italic: true,
      line: 1.12,
    }),
    rect(90, 880, 90, 6, '#f7a072'),
    text('Ada Moreno, designer', 90, 916, 800, 38, 'grotesk', '#f6f0e4'),
  ]),
  design('episode', 'New episode', 'Posts', 1080, 1080, '#2a1147', [
    round(420, 60, 760, '#ff6b4a'),
    photo(490, 130, 620, 620, { mask: 'circle' }),
    text('THE LATE\nSHIFT', 64, 730, 980, 122, 'syne', '#ffffff', {
      weight: 'extraBold',
      line: 0.95,
      spacing: -0.03,
    }),
    text('Episode 12 with Ada Moreno', 70, 990, 800, 38, 'grotesk', '#ffc2b3'),
    stick('sparkle', 90, 90, 150, '#ffd21f'),
  ]),
  design('hiring', 'We are hiring', 'Posts', 1080, 1350, '#c5f467', [
    text('We\u2019re\nhiring', 64, 150, 1000, 190, 'syne', '#14210a', {
      weight: 'extraBold',
      line: 0.92,
      spacing: -0.04,
    }),
    rect(70, 700, 640, 120, '#14210a', { radius: 60 }),
    text('Product designer', 120, 728, 560, 50, 'grotesk', '#c5f467', { weight: 'bold' }),
    rect(70, 850, 520, 120, '#14210a', { radius: 60 }),
    text('Video editor', 120, 878, 440, 50, 'grotesk', '#c5f467', { weight: 'bold' }),
    rect(70, 1000, 730, 120, '#14210a', { radius: 60 }),
    text('Front-end developer', 120, 1028, 660, 50, 'grotesk', '#c5f467', { weight: 'bold' }),
    text('Apply at studio.example/jobs', 70, 1230, 800, 42, 'grotesk', '#14210a'),
    stick('swoop', 790, 1070, 220, '#ff5c8a', { turn: 20 }),
  ]),
  design('review', 'Kind words', 'Posts', 1080, 1080, '#ff8fb8', [
    rect(80, 170, 920, 740, '#ffffff', { radius: 56 }),
    ...[0, 1, 2, 3, 4].map((i) => stick('sparkle', 150 + i * 86, 240, 70, '#e6236c')),
    text(
      'The easiest thing I bought all year, and the one I use most.',
      150,
      350,
      780,
      68,
      'poppins',
      '#2b0a18',
      { weight: 'semiBold', line: 1.22 },
    ),
    photo(150, 730, 120, 120, { mask: 'circle' }),
    text('Jonas Weber', 300, 738, 500, 40, 'poppins', '#2b0a18', { weight: 'semiBold' }),
    text('Customer since 2021', 300, 792, 500, 32, 'poppins', '#8a5468'),
  ]),
  design('pick', 'This or that', 'Stories', 1080, 1920, '#6d4bff', [
    text('Which one are you taking home?', 80, 170, 920, 132, 'poppins', '#ffffff', {
      weight: 'extraBold',
      line: 1.05,
      spacing: -0.03,
    }),
    photo(80, 780, 920, 420, { radius: 48 }),
    photo(80, 1240, 920, 420, { radius: 48 }),
    stick('scallop', 440, 1120, 200, '#ffd21f'),
    text('or', 440, 1168, 200, 80, 'caveat', '#20124d', { weight: 'bold', align: 'Center' }),
  ]),
  design('lisbon', 'Travel diary', 'Stories', 1080, 1920, '#0d1b2a', [
    photo(0, 0, 1080, 1320),
    text('Three days in', 80, 1370, 920, 64, 'caveat', '#ffb703', { weight: 'bold' }),
    text('Lisbon', 72, 1410, 940, 260, 'serif', '#ffffff', { line: 1.05 }),
    text(
      'Where to eat, what to skip, and the view nobody tells you about.',
      80,
      1700,
      820,
      42,
      'poppins',
      '#c9d6e3',
      { line: 1.35 },
    ),
  ]),
  design('last', 'Last chance', 'Stories', 1080, 1920, '#111111', [
    ...['#4a1027', '#8c1f4b', '#d62e70', '#ff4d8d'].map((c, i) =>
      text('LAST CHANCE', 50, 150 + i * 236, 980, 212, 'bebas', c, { align: 'Center', line: 1.05 }),
    ),
    photo(290, 1230, 500, 400, { radius: 30, turn: -4 }),
    text('Ends tonight at midnight', 90, 1730, 900, 54, 'grotesk', '#ffffff', {
      align: 'Center',
      weight: 'bold',
    }),
  ]),
  design('market', 'Night market', 'Posters', 1080, 1528, '#f2431d', [
    round(180, 90, 720, '#ffcf3f'),
    round(330, 240, 420, '#f2431d'),
    stick('moon', 440, 340, 200, '#1a1023', { turn: -20 }),
    text('NIGHT\nMARKET', 60, 800, 960, 320, 'bebas', '#1a1023', { line: 0.86, align: 'Center' }),
    rect(70, 1390, 940, 5, '#1a1023'),
    text('Sat 14 June', 70, 1420, 400, 44, 'grotesk', '#1a1023', { weight: 'bold' }),
    text('Harbour Yard, 6 pm', 510, 1420, 500, 44, 'grotesk', '#1a1023', { weight: 'bold', align: 'Right' }),
  ]),
  design('light', 'Exhibition', 'Posters', 1080, 1528, '#ffffff', [
    photo(60, 60, 960, 940),
    text('Forms\nof light', 52, 1020, 760, 190, 'serif', '#0f2be0', { line: 0.95 }),
    text('Ines Falk\nPhotographs\n1998 to 2026', 760, 1050, 260, 34, 'grotesk', '#111111', { line: 1.35 }),
    text('Museum of the City, until 30 March', 60, 1440, 960, 34, 'grotesk', '#111111'),
  ]),
  design('faster', 'How to', 'Thumbnails', 1280, 720, '#111111', [
    photo(420, 0, 860, 720),
    rect(-120, -60, 680, 840, '#ffe11a', { turn: 7 }),
    text('EDIT\n10X\nFASTER', 44, 170, 620, 122, 'archivo', '#111111', { line: 1, spacing: -0.04 }),
    stick('bolt', 1090, 40, 150, '#ff3b2f', { turn: 12 }),
  ]),
  design('tested', 'Tested', 'Thumbnails', 1280, 720, '#00b894', [
    photo(640, 50, 590, 620, { mask: 'blob' }),
    text('I TRIED IT FOR 30 DAYS', 50, 80, 620, 158, 'anton', '#ffffff', { line: 1.04 }),
    stick('scallop', 1010, 420, 250, '#ff3f7f', { turn: -10 }),
    text('Worth it?', 1020, 514, 230, 60, 'caveat', '#ffffff', {
      weight: 'bold',
      align: 'Center',
      turn: -10,
    }),
  ]),
  design('skin', 'Product ad', 'Ads', 1600, 900, '#ffd3e2', [
    photo(860, 0, 740, 900, { mask: 'arch' }),
    text('Skin that feels like yours', 90, 190, 760, 108, 'syne', '#4b0d2b', {
      weight: 'extraBold',
      line: 0.98,
      spacing: -0.04,
    }),
    text('One cream. Four ingredients. Nothing to hide.', 96, 590, 620, 38, 'poppins', '#4b0d2b', {
      line: 1.4,
    }),
    rect(96, 730, 280, 92, '#d3155f', { radius: 46 }),
    text('Try it free', 96, 752, 280, 38, 'poppins', '#ffffff', { weight: 'semiBold', align: 'Center' }),
  ]),
  design('pasta', 'Recipe', 'Ads', 1000, 1500, '#a62a1c', [
    photo(0, 0, 1000, 860),
    stick('scallop', 720, 730, 230, '#ffc93c', { turn: 10 }),
    text('10 min', 720, 806, 230, 72, 'caveat', '#5a130b', { weight: 'bold', align: 'Center', turn: 10 }),
    text('Tomato pasta for tired people', 70, 940, 860, 134, 'serif', '#fff4e3', { line: 1 }),
    text('Five things you already have. One pan.', 74, 1380, 860, 38, 'poppins', '#ffd9b8'),
  ]),
];
