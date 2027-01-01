/**
 * Blend modes, by the formulas of the PDF standard. The ones that come with Pixi take colors that are
 * already multiplied by their opacity, which darkens soft edges and everything over an empty background.
 */
import { BlendModeFilter, extensions, ExtensionType } from 'pixi.js';

const HSL = `
float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipped(vec3 c) {
  float l = lum(c), n = min(min(c.r, c.g), c.b), x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + (c - l) * l / (l - n);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / (x - l);
  return c;
}
vec3 withLum(vec3 c, float l) { return clipped(c + (l - lum(c))); }
float sat(vec3 c) { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
vec3 withSat(vec3 c, float s) { float n = min(min(c.r, c.g), c.b), d = sat(c); return d > 0.0 ? (c - n) * s / d : vec3(0.0); }
`;
/** For each channel, from `b` below and `s` on top. */
const CHANNEL: Record<string, string> = {
  // Pixi multiplies by itself, quicker, but only a full background comes out right.
  'nle-multiply': 'b * s',
  darken: 'min(b, s)',
  'color-burn': 'b >= 1.0 ? 1.0 : s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s)',
  'linear-burn': 'b + s - 1.0',
  lighten: 'max(b, s)',
  'color-dodge': 'b <= 0.0 ? 0.0 : s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s))',
  'linear-dodge': 'b + s',
  overlay: 'b < 0.5 ? 2.0 * b * s : 1.0 - 2.0 * (1.0 - b) * (1.0 - s)',
  'soft-light':
    's < 0.5 ? 2.0 * b * s + b * b * (1.0 - 2.0 * s) : 2.0 * b * (1.0 - s) + sqrt(b) * (2.0 * s - 1.0)',
  'hard-light': 's < 0.5 ? 2.0 * b * s : 1.0 - 2.0 * (1.0 - b) * (1.0 - s)',
  'vivid-light':
    's < 0.5 ? (s <= 0.0 ? (b >= 1.0 ? 1.0 : 0.0) : 1.0 - min(1.0, (1.0 - b) / (2.0 * s))) : (s >= 1.0 ? (b <= 0.0 ? 0.0 : 1.0) : min(1.0, b / (2.0 * (1.0 - s))))',
  'linear-light': 'b + 2.0 * s - 1.0',
  'pin-light': 's < 0.5 ? min(b, 2.0 * s) : max(b, 2.0 * s - 1.0)',
  'hard-mix': 'b + s >= 1.0 ? 1.0 : 0.0',
  difference: 'abs(b - s)',
  exclusion: 'b + s - 2.0 * b * s',
  subtract: 'b - s',
  divide: 's <= 0.0 ? 1.0 : b / s',
};
/** For whole colors. */
const COLOR: Record<string, string> = {
  hue: 'withLum(withSat(front.rgb, sat(back.rgb)), lum(back.rgb))',
  saturation: 'withLum(withSat(back.rgb, sat(front.rgb)), lum(back.rgb))',
  color: 'withLum(front.rgb, lum(back.rgb))',
  luminosity: 'withLum(back.rgb, lum(front.rgb))',
  'darker-color': 'lum(front.rgb) < lum(back.rgb) ? front.rgb : back.rgb',
  'lighter-color': 'lum(front.rgb) > lum(back.rgb) ? front.rgb : back.rgb',
};

const REPLACE = 'nle-replace';
const filters = new Map<string, new () => BlendModeFilter>();
/** What an adjustment made of the picture below takes its place, where the mask of the adjustment lets it. */
const ADJUSTED =
  'finalColor = (front + back * (1.0 - (back.a > 0.0 ? min(1.0, front.a / back.a) : 0.0))) * uBlend;';

function blend(name: string, functions: string, both: string, whole?: string): void {
  const Blend = class extends BlendModeFilter {
    static extension = { name, type: ExtensionType.BlendMode };
    constructor() {
      super({
        gl: {
          functions,
          main:
            whole ??
            `
    float a = front.a, below = back.a;
    vec3 covered = back.rgb;
    front.rgb = a > 0.0 ? front.rgb / a : vec3(0.0);
    back.rgb = below > 0.0 ? back.rgb / below : vec3(0.0);
    vec3 both = clamp(${both}, 0.0, 1.0);
    finalColor = vec4(a * (1.0 - below) * front.rgb + a * below * both + (1.0 - a) * covered, blendedAlpha) * uBlend;`,
        },
        gpu: { functions: '', main: 'out = front;' },
      });
      // What it draws has the picture below in it already.
      this.blendMode = REPLACE as never;
    }
  };
  filters.set(name, Blend);
  extensions.add(Blend);
}

/** For a layer with filters: as the last of them, since Pixi blends those only in the simplest ways. */
export function blendFilter(name: string): BlendModeFilter | null {
  const Blend = filters.get(name);
  return Blend ? new Blend() : null;
}
/** Teaches a renderer to put something in the place of what is there. */
export function allowReplacing(renderer: unknown): void {
  const { gl, state } = renderer as {
    gl?: WebGL2RenderingContext;
    state?: { blendModesMap?: Record<string, number[]> };
  };
  if (gl && state?.blendModesMap) {
    state.blendModesMap[REPLACE] = [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO];
  }
}

let done = false;
export function useBlends(): void {
  if (done) {
    return;
  }
  done = true;
  for (const [name, one] of Object.entries(CHANNEL)) {
    blend(
      name,
      `float mixed(float b, float s) { return ${one}; }`,
      'vec3(mixed(back.r, front.r), mixed(back.g, front.g), mixed(back.b, front.b))',
    );
  }
  blend('nle-adjusted', '', '', ADJUSTED);
  for (const [name, both] of Object.entries(COLOR)) {
    blend(name, HSL, both);
  }
}
