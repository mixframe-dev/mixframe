/** Drawn in one path each, a hundred units square, so that they take any color. */
const burst = (points: number, inner: number): string =>
  `M${Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 ? inner : 50;
    const a = (i * Math.PI) / points - Math.PI / 2;
    return `${(50 + r * Math.cos(a)).toFixed(1)} ${(50 + r * Math.sin(a)).toFixed(1)}`;
  }).join('L')}Z`;
const scallop = (n: number): string => {
  const at = (i: number): string => {
    const a = (i * 2 * Math.PI) / n;
    return `${(50 + 43 * Math.cos(a)).toFixed(1)} ${(50 + 43 * Math.sin(a)).toFixed(1)}`;
  };
  const r = (43 * Math.sin(Math.PI / n) * 1.02).toFixed(1);
  return `M${at(0)}${Array.from({ length: n }, (_, i) => `A${r} ${r} 0 0 1 ${at(i + 1)}`).join('')}Z`;
};
export const STICKERS = {
  burst: ['Burst', burst(16, 40)],
  spike: ['Spikes', burst(24, 36)],
  scallop: ['Seal', scallop(14)],
  sparkle: ['Sparkle', 'M50 0C54 34 66 46 100 50C66 54 54 66 50 100C46 66 34 54 0 50C34 46 46 34 50 0Z'],
  heart: [
    'Heart',
    'M50 92C20 68 4 50 4 30C4 14 16 5 28 5C38 5 46 11 50 20C54 11 62 5 72 5C84 5 96 14 96 30C96 50 80 68 50 92Z',
  ],
  bolt: ['Bolt', 'M58 0L14 56H44L36 100L86 38H54Z'],
  arrow: ['Arrow', 'M0 38H58V14L100 50L58 86V62H0Z'],
  swoop: ['Curved arrow', 'M4 84C10 40 40 20 72 26L66 8L100 34L72 62L71 42C46 38 24 52 18 88Z'],
  bubble: [
    'Speech bubble',
    'M14 8H86C94 8 100 14 100 22V60C100 68 94 74 86 74H46L22 96V74H14C6 74 0 68 0 60V22C0 14 6 8 14 8Z',
  ],
  flower: ['Flower', scallop(6)],
  wave: [
    'Underline',
    'M0 56C12 36 22 36 34 52C46 68 54 68 66 52C78 36 88 36 100 52L96 62C86 50 80 50 70 62C56 78 44 78 30 62C20 50 14 50 4 66Z',
  ],
  crown: ['Crown', 'M4 84L0 26L28 52L50 12L72 52L100 26L96 84Z'],
  sun: ['Sun', burst(12, 28)],
  tag: ['Tag', 'M0 50L26 14H100V86H26ZM24 50A7 7 0 1 0 38 50A7 7 0 1 0 24 50Z'],
  check: ['Check', 'M0 54L16 38L38 60L84 12L100 28L38 92Z'],
  moon: ['Moon', 'M62 2A50 50 0 1 0 98 68A40 40 0 0 1 62 2Z'],
  arch: ['Arch', 'M0 100V50A50 50 0 0 1 100 50V100Z'],
  blob: [
    'Blob',
    'M52 3C78 0 98 20 97 46C96 66 88 74 78 88C66 103 34 101 18 88C2 74 -2 48 6 30C14 12 30 6 52 3Z',
  ],
} as const satisfies Record<string, readonly [string, string]>;
export type StickerId = keyof typeof STICKERS;
