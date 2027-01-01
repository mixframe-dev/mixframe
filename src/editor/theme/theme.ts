/** The look of the interface as plain values, for a `theme` prop. */
export type ThemeName = 'light' | 'dark' | 'light-high-contrast' | 'dark-high-contrast';
/** Ready-made looks, in the colors of the programs editors come from. */
export type LookName = 'premiere' | 'final-cut' | 'avid';
/** Colors are anything CSS takes. Lengths are pixels, or a string with a unit. */
export interface ThemeTokens {
  /** What is selected, where the playhead is, and the main button. */
  accent?: string;
  /** Text on the accent. Worked out from it when left out. */
  onAccent?: string;
  /** Behind everything. Give only this, and the other greys follow from it. */
  background?: string;
  /** Panels, menus and the timeline. */
  surface?: string;
  /** Buttons and fields. */
  raised?: string;
  /** Under the pointer, and switched on. */
  hover?: string;
  /** Dividers. */
  line?: string;
  text?: string;
  /** Labels. */
  muted?: string;
  /** Hints and units. */
  faint?: string;
  danger?: string;
  /** Corners of panels. Buttons and clips scale with it. */
  radius?: number | string;
  font?: string;
  fontSize?: number | string;
  /** Height of buttons and fields. */
  controlHeight?: number | string;
  shadow?: string;
  /** The line that shows where you are. */
  playhead?: string;
  /** Around the picked clip. */
  selection?: string;
  /** Behind the clips. */
  timeline?: string;
  /** The current time. */
  timecode?: string;
  /** Space between panels. */
  gap?: number | string;
  /** Corners of buttons, tabs and fields. */
  buttonRadius?: number | string;
  /** Colors of clips on the timeline, by what they are. A project can have its own. */
  clips?: { video?: string; image?: string; text?: string; shape?: string; audio?: string; group?: string };
}
/** Tokens for both looks, with `light` and `dark` for what differs between them. */
export interface Theme extends ThemeTokens {
  /** Default `dark`. */
  mode?: ThemeName | 'system';
  light?: ThemeTokens;
  dark?: ThemeTokens;
}
export type ThemeSetting = ThemeName | LookName | 'system' | Theme | (() => ThemeName | LookName | Theme);

const COLORS = {
  accent: '--nle-accent',
  onAccent: '--nle-on-accent',
  background: '--nle-ground',
  surface: '--nle-surface',
  raised: '--nle-raised',
  hover: '--nle-hover',
  line: '--nle-line',
  text: '--nle-text',
  muted: '--nle-muted',
  faint: '--nle-faint',
  danger: '--nle-danger',
} as const;
const LENGTHS = {
  radius: '--nle-radius',
  gap: '--nle-gap',
  buttonRadius: '--nle-pill',
  fontSize: '--nle-font-size',
  controlHeight: '--nle-control',
} as const;
const PLAIN = {
  playhead: '--nle-playhead',
  selection: '--nle-selection',
  timeline: '--nle-timeline',
  timecode: '--nle-timecode',
  font: '--nle-font',
  shadow: '--nle-shadow',
} as const;
const CLIPS = ['video', 'image', 'text', 'shape', 'audio', 'group'] as const;
const KNOWN = new Set<string>([
  ...Object.keys(COLORS),
  ...Object.keys(LENGTHS),
  ...Object.keys(PLAIN),
  'clips',
  'mode',
  'light',
  'dark',
]);
/** Their colors sit under `dark`, so switching to `light` gives the plain light look. */
export const LOOKS: Record<LookName, Theme> = {
  premiere: {
    mode: 'dark',
    dark: {
      accent: '#2680eb',
      background: '#141414',
      surface: '#232323',
      raised: '#323232',
      hover: '#434343',
      line: '#00000073',
      text: '#e6e6e6',
      muted: '#adadad',
      faint: '#8f8f8f',
      radius: 4,
      buttonRadius: 5,
      gap: 3,
      playhead: '#3b9bff',
      selection: '#ffffff',
      timeline: '#1a1a1a',
      timecode: '#4b9cf5',
      clips: {
        video: '#729acc',
        image: '#e384e3',
        text: '#e384e3',
        shape: '#a690e0',
        audio: '#29d698',
        group: '#51b858',
      },
    },
  },
  'final-cut': {
    mode: 'dark',
    dark: {
      accent: '#7468f5',
      background: '#121213',
      surface: '#262628',
      raised: '#38383b',
      hover: '#4a4a4e',
      line: '#00000080',
      text: '#e9e9eb',
      muted: '#a7a7ac',
      faint: '#8b8b91',
      radius: 7,
      buttonRadius: 99,
      gap: 1,
      playhead: '#e8b923',
      selection: '#ffd54a',
      timeline: '#1c1c1e',
      timecode: '#ffffff',
      clips: {
        video: '#3f6aa8',
        image: '#3f6aa8',
        text: '#7d4bc4',
        shape: '#7d4bc4',
        audio: '#2fa862',
        group: '#2b8a9c',
      },
    },
  },
  avid: {
    mode: 'dark',
    dark: {
      accent: '#a245c9',
      background: '#1c1c1c',
      surface: '#303030',
      raised: '#424242',
      hover: '#565656',
      line: '#00000099',
      text: '#e4e4e4',
      muted: '#b4b4b4',
      faint: '#9b9b9b',
      radius: 0,
      buttonRadius: 2,
      gap: 4,
      playhead: '#35c5ea',
      selection: '#ff5fe0',
      timeline: '#242424',
      timecode: '#3ddb86',
      clips: {
        video: '#00919c',
        image: '#00919c',
        text: '#56a873',
        shape: '#56a873',
        audio: '#5d56d6',
        group: '#8b7a3c',
      },
    },
  },
};
const NAMES = new Set(['light', 'dark', 'light-high-contrast', 'dark-high-contrast', 'system']);

/** Red, green and blue from 0 to 1. Null for what only a browser can work out, such as `var(…)`. */
export function rgbOf(color: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim())?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as [number, number, number];
  }
  const n = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color.trim());
  if (n) {
    return [1, 2, 3].map((i) => Number(n[i]) / 255) as [number, number, number];
  }
  if (
    typeof document === 'undefined' ||
    !/^[a-z]+$|^(hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(color.trim())
  ) {
    return null;
  }
  const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!g) {
    return null;
  }
  g.fillStyle = '#010203';
  g.fillStyle = color;
  if (g.fillStyle === '#010203') {
    return null;
  }
  g.fillRect(0, 0, 1, 1);
  const d = g.getImageData(0, 0, 1, 1).data;
  return [d[0]! / 255, d[1]! / 255, d[2]! / 255];
}
const luminance = (c: [number, number, number]): number => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string): number | null => {
  const x = rgbOf(a);
  const y = rgbOf(b);
  if (!x || !y) {
    return null;
  }
  const [p, q] = [luminance(x), luminance(y)].sort((m, n) => n - m) as [number, number];
  return (p + 0.05) / (q + 0.05);
};
/** Near-black or white, whichever reads better on a color. */
const inkOn = (color: string): string | null => {
  const c = rgbOf(color);
  return c === null ? null : (luminance(c) + 0.05) ** 2 > 1.05 * 0.05 ? '#000' : '#fff';
};

/** The CSS variables a theme sets, for the look that is on. */
export function variablesOf(theme: Theme, light: boolean): Record<string, string> {
  const { light: day, dark: night, mode: _, ...base } = theme;
  const own = light ? day : night;
  const t: ThemeTokens = { ...base, ...own, clips: { ...base.clips, ...own?.clips } };
  const out: Record<string, string> = {};
  for (const [k, name] of Object.entries(COLORS)) {
    const v = t[k as keyof typeof COLORS];
    if (v) {
      out[name] = v;
    }
  }
  for (const [k, name] of Object.entries(PLAIN)) {
    const v = t[k as keyof typeof PLAIN];
    if (v) {
      out[name] = v;
    }
  }
  for (const [k, name] of Object.entries(LENGTHS)) {
    const v = t[k as keyof typeof LENGTHS];
    if (v !== undefined) {
      out[name] = typeof v === 'number' ? `${v}px` : v;
    }
  }
  for (const k of CLIPS) {
    if (t.clips?.[k]) {
      out[`--nle-clip-${k}`] = t.clips[k]!;
    }
  }
  if (t.accent && !t.onAccent) {
    const ink = inkOn(t.accent);
    if (ink) {
      out['--nle-on-accent'] = ink;
    }
  }
  if (t.background) {
    const toward = light ? '#fff' : (t.text ?? '#fff');
    const mix = (share: number, other = toward): string =>
      `color-mix(in srgb, ${t.background} ${100 - share}%, ${other})`;
    if (!t.surface) {
      out['--nle-surface'] = mix(light ? 78 : 5);
    }
    const on = t.surface ?? out['--nle-surface']!;
    const over = (share: number): string =>
      `color-mix(in srgb, ${on} ${100 - share}%, ${light ? '#000' : toward})`;
    if (!t.raised) {
      out['--nle-raised'] = over(light ? 6 : 6);
    }
    if (!t.hover) {
      out['--nle-hover'] = over(light ? 12 : 11);
    }
  }
  return out;
}
/** A theme from any way of giving one: a name, tokens, their JSON, or a function. */
export function readTheme(setting: ThemeSetting | string): Theme {
  let v: unknown = typeof setting === 'function' ? setting() : setting;
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try {
      v = JSON.parse(v);
    } catch {
      throw new Error('The theme is not valid JSON');
    }
  }
  if (typeof v === 'string' && v in LOOKS) {
    return structuredClone(LOOKS[v as LookName]);
  }
  if (typeof v === 'string') {
    if (!NAMES.has(v)) {
      throw new Error(
        `There is no theme "${v}". Use ${[...NAMES, ...Object.keys(LOOKS)].join(', ')}, or an object with colors`,
      );
    }
    return { mode: v as ThemeName };
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    throw new Error('A theme is a name or an object with colors');
  }
  const theme = v as Theme;
  if (theme.mode && !NAMES.has(theme.mode)) {
    throw new Error(`There is no theme mode "${theme.mode}"`);
  }
  for (const [where, l] of [
    ['', theme],
    ['light.', theme.light],
    ['dark.', theme.dark],
  ] as const) {
    for (const k of Object.keys(l ?? {})) {
      if (!KNOWN.has(k)) {
        console.warn(`@mixframe/sdk: the theme has no "${where}${k}". It has ${[...KNOWN].join(', ')}`);
      }
    }
  }
  return theme;
}
