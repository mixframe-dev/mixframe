/** Effects and transitions other tools have under these names, each with the settings it is known by. Angles are in radians. */
import { registerEffect, registerTransition } from './custom-effects';
import { twins } from '../document/schema';

const n = (d: number, min: number, max: number) => ({ default: d, min, max });
const a = (d = 0) => ({ default: d, angle: true });
const c = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });
const one = (...values: string[]) => ({
  default: values[0]!,
  type: 'Enum' as const,
  values,
  animatable: false,
});
const from = (d: string, ...values: string[]) => ({ ...one(...values), default: d });
const PLAIN = 'vec3 plain(vec4 c) { return c.rgb / max(c.a, 1e-4); }\n';
const LUMA = 'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }\n';
const HASH =
  'float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }\nfloat noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }\n';
const HSL =
  'vec3 toHsl(vec3 c) { float a = max(c.r, max(c.g, c.b)), b = min(c.r, min(c.g, c.b)), l = (a + b) / 2.0, d = a - b; if (d < 1e-5) return vec3(0.0, 0.0, l); float s = l > 0.5 ? d / max(2.0 - a - b, 1e-5) : d / max(a + b, 1e-5); float h = a == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0) : a == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0; return vec3(h / 6.0, s, l); }\nfloat part(float p, float q, float t) { t = fract(t); if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t; if (t < 0.5) return q; if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0; return p; }\nvec3 fromHsl(vec3 c) { if (c.y <= 0.0) return vec3(c.z); float q = c.z < 0.5 ? c.z * (1.0 + c.y) : c.z + c.y - c.z * c.y, p = 2.0 * c.z - q; return vec3(part(p, q, c.x + 1.0 / 3.0), part(p, q, c.x), part(p, q, c.x - 1.0 / 3.0)); }\n';
/** How much a hue belongs to each of eight families. Neighbors blend into one another and always add up to one. */
const HUES = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'] as const;
const AT = [0, 30, 60, 120, 180, 240, 280, 320];
const family = (key: string): string =>
  `(${HUES.map((h, i) => `near(h, ${AT[i]}.0, ${AT[(i + 7) % 8]! - (i === 0 ? 360 : 0)}.0, ${AT[(i + 1) % 8]! + (i === 7 ? 360 : 0)}.0) * ${key}${h}`).join(' + ')})`;
const NEAR =
  'float near(float h, float at, float lo, float hi) { float d = h - at; d -= 360.0 * floor(d / 360.0 + 0.5); return clamp(d < 0.0 ? 1.0 + d / (at - lo) : 1.0 - d / (hi - at), 0.0, 1.0); }\n';
const hues = (key: string, d = 0, min = -1, max = 1) =>
  Object.fromEntries(HUES.map((h) => [`${key}${h}`, n(d, min, max)]));
const level = (k: string) => ({
  [`${k}InBlack`]: n(0, 0, 1),
  [`${k}InWhite`]: n(1, 0, 1),
  [`${k}Gamma`]: n(1, 0.1, 10),
  [`${k}OutBlack`]: n(0, 0, 1),
  [`${k}OutWhite`]: n(1, 0, 1),
});
const lift = (k: string, v: string): string =>
  `level(${v}, ${k}InBlack, ${k}InWhite, ${k}Gamma, ${k}OutBlack, ${k}OutWhite)`;
const CHANNELS = [
  'Alpha',
  'Red',
  'Green',
  'Blue',
  'Luminance',
  'Hue',
  'Lightness',
  'Saturation',
  'FullOn',
  'FullOff',
];
const PICK = `${HSL}${LUMA}float pick(vec4 c, vec3 h, float k) { if (k < 0.5) return c.a; if (k < 1.5) return c.r; if (k < 2.5) return c.g; if (k < 3.5) return c.b; if (k < 4.5) return luma(c.rgb); if (k < 5.5) return h.x; if (k < 6.5) return h.z; if (k < 7.5) return h.y; return k < 8.5 ? 1.0 : 0.0; }\n`;
/** Hard or soft edge: 1 where the picture stays. \`k\` is where a pixel is on the way of the wipe, \`p\` how far that has come, \`s\` the softness. */
const KEEP =
  'float keep(float k, float p, float s) { s = max(s, 1e-4); return smoothstep(p * (1.0 + s) - s, p * (1.0 + s), k); }\n';

type Effect = Parameters<typeof registerEffect>[0];
/** Tools of the trade: always on offer. */
export const TOOLS: Effect[] = [
  {
    id: 'levels',
    label: 'Levels',
    group: 'Color',
    properties: {
      ...level('rgb'),
      ...level('red'),
      ...level('green'),
      ...level('blue'),
      ...level('alpha'),
      clipToOutBlack: true,
      clipToOutWhite: true,
    },
    glsl: `${PLAIN}float level(float v, float a, float b, float g, float x, float y) { float k = (v - a) / (abs(b - a) < 1e-4 ? 1e-4 : b - a); k = pow(max(k, 0.0), 1.0 / max(g, 0.01)); float o = mix(x, y, k); if (clipToOutBlack > 0.5) o = x < y ? max(o, x) : min(o, x); if (clipToOutWhite > 0.5) o = x < y ? min(o, y) : max(o, y); return clamp(o, 0.0, 1.0); }\nvec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s); p = vec3(${['r', 'g', 'b'].map((k) => lift('rgb', `p.${k}`)).join(', ')}); p = vec3(${lift('red', 'p.r')}, ${lift('green', 'p.g')}, ${lift('blue', 'p.b')}); float a = s.a > 0.0 ? ${lift('alpha', 's.a')} : 0.0; return vec4(p * a, a); }`,
  },
  {
    id: 'tint',
    label: 'Map to two colors',
    group: 'Color',
    properties: { mapBlackTo: c(0, 0, 0), mapWhiteTo: c(1, 1, 1), amount: n(1, 0, 1) },
    glsl: `${PLAIN}${LUMA}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s); return vec4(mix(p, mix(mapBlackTo.rgb, mapWhiteTo.rgb, luma(p)), amount) * s.a, s.a); }`,
  },
  {
    id: 'tritone',
    label: 'Tritone',
    group: 'Color',
    properties: {
      highlights: c(1, 1, 1),
      midtones: c(0.5, 0.39, 0.22),
      shadows: c(0, 0, 0),
      amount: n(1, 0, 1),
    },
    glsl: `${PLAIN}${LUMA}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s); float l = luma(p); vec3 t = l < 0.5 ? mix(shadows.rgb, midtones.rgb, l * 2.0) : mix(midtones.rgb, highlights.rgb, l * 2.0 - 1.0); return vec4(mix(p, t, amount) * s.a, s.a); }`,
  },
  {
    id: 'fill',
    label: 'Fill with a color',
    group: 'Color',
    properties: { color: c(1, 0, 0), opacity: n(1, 0, 1) },
    glsl: 'vec4 s = source(uv); return vec4(mix(s.rgb, color.rgb * s.a, opacity * color.a), s.a);',
  },
  {
    id: 'recolor',
    label: 'Change a color',
    group: 'Color',
    properties: {
      fromColor: c(1, 0, 0),
      toColor: c(0, 0, 1),
      colorMatch: n(0.4, 0, 1),
      brightnessMatch: n(1, 0, 1),
      smoothness: n(0.1, 0, 1),
    },
    glsl: `${PLAIN}vec3 split(vec3 c) { float y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(y, (c.b - y) * 0.565, (c.r - y) * 0.713); }\nvec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s), a = split(p), b = split(fromColor.rgb); vec2 u = a.yz / max(length(a.yz), 0.02), v = b.yz / max(length(b.yz), 0.02); float hue = length(u - v) * 0.5, far = max(hue * smoothstep(0.0, 0.1, length(b.yz)), abs(length(a.yz) - length(b.yz)) * 0.8), dark = abs(a.x - b.x); float k = (1.0 - smoothstep(colorMatch, colorMatch + smoothness + 1e-3, far)) * (1.0 - smoothstep(brightnessMatch, brightnessMatch + smoothness + 1e-3, dark)) * smoothstep(0.01, 0.06, length(a.yz) + step(length(b.yz), 0.02)); return vec4(mix(p, clamp(toColor.rgb + vec3(a.x - b.x), 0.0, 1.0), k * toColor.a) * s.a, s.a); }`,
  },
  {
    id: 'hsp_selective_adjustments',
    label: 'Selective color',
    group: 'Color',
    properties: {
      ...hues('hue', 0, -1, 1),
      ...hues('saturation', 0, -1, 1),
      ...hues('perceivedBrightness', 0, -1, 1),
    },
    glsl: `${PLAIN}${HSL}${LUMA}${NEAR}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s), q = toHsl(p); float h = q.x * 360.0, w = smoothstep(0.02, 0.15, q.y); float dh = ${family('hue')}, ds = ${family('saturation')}, db = ${family('perceivedBrightness')}; q.x = fract(q.x + dh * w / 6.0); q.y = clamp(ds > 0.0 ? q.y + (1.0 - q.y) * ds * w * q.y : q.y * (1.0 + ds * w), 0.0, 1.0); vec3 o = fromHsl(q); o += (luma(p) - luma(o)); o = db > 0.0 ? mix(o, vec3(1.0), db * w * 0.6) : o * (1.0 + db * w * 0.8); return vec4(clamp(o, 0.0, 1.0) * s.a, s.a); }`,
  },
  {
    id: 'black_and_white_color_mixer',
    label: 'Black and white mixer',
    group: 'Color',
    properties: hues('perceivedBrightness', 0, -1, 1),
    glsl: `${PLAIN}${HSL}${LUMA}${NEAR}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s), q = toHsl(p); float h = q.x * 360.0; float g = luma(p) * (1.0 + ${family('perceivedBrightness')} * q.y * 1.2); return vec4(vec3(clamp(g, 0.0, 1.0)) * s.a, s.a); }`,
  },
  {
    id: 'shift_channels',
    label: 'Shift channels',
    group: 'Color',
    properties: {
      takeAlphaFrom: from('Alpha', ...CHANNELS),
      takeRedFrom: from('Red', ...CHANNELS),
      takeGreenFrom: from('Green', ...CHANNELS),
      takeBlueFrom: from('Blue', ...CHANNELS),
    },
    glsl: `${PLAIN}${PICK}vec4 effect(vec2 uv) { vec4 s = source(uv), p = vec4(plain(s), s.a); vec3 h = toHsl(p.rgb); float a = pick(p, h, takeAlphaFrom); vec2 q = inClip(uv); a *= step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0); return vec4(vec3(pick(p, h, takeRedFrom), pick(p, h, takeGreenFrom), pick(p, h, takeBlueFrom)) * a, a); }`,
  },
  {
    id: 'invert',
    label: 'Invert',
    group: 'Color',
    properties: {
      channel: one(
        'RGB',
        'Red',
        'Green',
        'Blue',
        'HLS',
        'Hue',
        'Lightness',
        'Saturation',
        'YIQ',
        'Luma',
        'InPhaseChroma',
        'QuadratureChroma',
        'Alpha',
      ),
    },
    glsl: `${PLAIN}${HSL}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s); float k = floor(channel + 0.5); if (k == 0.0) p = 1.0 - p; else if (k == 1.0) p.r = 1.0 - p.r; else if (k == 2.0) p.g = 1.0 - p.g; else if (k == 3.0) p.b = 1.0 - p.b; else if (k < 8.0) { vec3 h = toHsl(p); if (k == 4.0) h = vec3(fract(h.x + 0.5), 1.0 - h.y, 1.0 - h.z); else if (k == 5.0) h.x = fract(h.x + 0.5); else if (k == 6.0) h.z = 1.0 - h.z; else h.y = 1.0 - h.y; p = fromHsl(h); } else if (k < 12.0) { vec3 y = vec3(dot(p, vec3(0.299, 0.587, 0.114)), dot(p, vec3(0.5959, -0.2746, -0.3213)), dot(p, vec3(0.2115, -0.5227, 0.3112))); if (k == 8.0) y = vec3(1.0 - y.x, -y.yz); else if (k == 9.0) y.x = 1.0 - y.x; else if (k == 10.0) y.y = -y.y; else y.z = -y.z; p = vec3(y.x + 0.956 * y.y + 0.619 * y.z, y.x - 0.272 * y.y - 0.647 * y.z, y.x - 1.106 * y.y + 1.703 * y.z); } float a = k == 12.0 ? 1.0 - s.a : s.a; return vec4(clamp(p, 0.0, 1.0) * a, a); }`,
  },
  {
    id: 'lut_filter',
    label: 'Picture LUT',
    group: 'Color',
    properties: {
      lutFileURI: { default: '' },
      horizontalTileCount: n(8, 1, 64),
      verticalTileCount: n(8, 1, 64),
      intensity: n(1, 0, 1),
    },
    pictures: ['lutFileURI'],
    glsl: `${PLAIN}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = clamp(plain(s), 0.0, 1.0); vec2 grid = vec2(horizontalTileCount, verticalTileCount), size = vec2(textureSize(picture0, 0)); if (size.x < 2.0) return s; float count = grid.x * grid.y, z = p.b * (count - 1.0), a = floor(z), b = min(a + 1.0, count - 1.0); vec2 tile = size / grid, q = (p.rg * (tile - 1.0) + 0.5) / size; vec3 x = texture(picture0, q + vec2(mod(a, grid.x), floor(a / grid.x)) / grid).rgb, y = texture(picture0, q + vec2(mod(b, grid.x), floor(b / grid.x)) / grid).rgb; return vec4(mix(p, mix(x, y, z - a), intensity) * s.a, s.a); }`,
  },
  {
    id: 'linear_wipe',
    label: 'Linear wipe',
    group: 'Reveal',
    properties: { completion: n(0, 0, 1), angle: a(Math.PI / 2), feather: n(0, 0, 1000) },
    glsl: `${KEEP}vec4 effect(vec2 uv) { vec2 d = vec2(sin(angle), -cos(angle)), p = (inClip(uv) - 0.5) * clipSize; float r = 0.5 * (abs(d.x) * clipSize.x + abs(d.y) * clipSize.y); return source(uv) * (completion <= 0.0 ? 1.0 : keep((dot(p, d) / r + 1.0) * 0.5, completion, feather / (2.0 * r))); }`,
  },
  {
    id: 'radial_wipe',
    label: 'Radial wipe',
    group: 'Reveal',
    properties: {
      completion: n(0, 0, 1),
      startAngle: a(),
      centerX: n(0.5, 0, 1),
      centerY: n(0.5, 0, 1),
      direction: one('Clockwise', 'Counterclockwise', 'Both'),
      feather: n(0, 0, 1000),
    },
    glsl: `${KEEP}vec4 effect(vec2 uv) { vec2 p = (inClip(uv) - vec2(centerX, centerY)) * clipSize; float a = fract(atan(p.x, -p.y) / 6.2831853 - startAngle / 6.2831853 + 2.0); if (direction > 1.5) a = 1.0 - abs(a * 2.0 - 1.0); else if (direction > 0.5) a = 1.0 - a; return source(uv) * (completion <= 0.0 ? 1.0 : keep(a, completion, feather / max(6.2831853 * length(p), 1.0))); }`,
  },
  {
    id: 'venetian_blinds',
    label: 'Venetian blinds',
    group: 'Reveal',
    properties: { completion: n(0, 0, 1), direction: a(), width: n(40, 2, 500), feather: n(0, 0, 500) },
    glsl: `${KEEP}vec4 effect(vec2 uv) { vec2 d = vec2(cos(direction), sin(direction)), p = inClip(uv) * clipSize; return source(uv) * (completion <= 0.0 ? 1.0 : keep(fract(dot(p, d) / width), completion, feather / width)); }`,
  },
  {
    id: 'wave_warp',
    label: 'Wave warp',
    group: 'Distort',
    properties: {
      waveType: one('Sine', 'Square', 'Triangle', 'Sawtooth'),
      height: n(10, 0, 500),
      width: n(100, 2, 2000),
      direction: a(Math.PI / 2),
      phase: a(),
    },
    padding: (v) => v.height,
    glsl: 'vec2 d = vec2(sin(direction), -cos(direction)), p = uv * resolution; float x = dot(p, d) / width + phase / 6.2831853, f = fract(x), w = waveType < 0.5 ? sin(f * 6.2831853) : waveType < 1.5 ? (f < 0.5 ? 1.0 : -1.0) : waveType < 2.5 ? 1.0 - 4.0 * abs(fract(f + 0.25) - 0.5) : f * 2.0 - 1.0; vec2 q = (p + vec2(-d.y, d.x) * w * height) / resolution, l = inClip(q); return source(q) * step(0.0, l.x) * step(l.x, 1.0) * step(0.0, l.y) * step(l.y, 1.0);',
  },
  {
    id: 'displacement_map',
    label: 'Displacement map',
    group: 'Distort',
    properties: {
      maxHorizontal: n(5, -1000, 1000),
      maxVertical: n(5, -1000, 1000),
      horizontalChannel: from(
        'Red',
        'Red',
        'Green',
        'Blue',
        'Alpha',
        'Luminance',
        'Hue',
        'Lightness',
        'Saturation',
        'Full',
        'Half',
        'Off',
      ),
      verticalChannel: from(
        'Green',
        'Red',
        'Green',
        'Blue',
        'Alpha',
        'Luminance',
        'Hue',
        'Lightness',
        'Saturation',
        'Full',
        'Half',
        'Off',
      ),
      mapBehavior: one('Center', 'Stretch', 'Tile'),
      wrapPixels: false,
    },
    map: true,
    padding: (v) => Math.max(Math.abs(v.maxHorizontal), Math.abs(v.maxVertical)),
    glsl: `${PLAIN}${HSL}${LUMA}float pick(vec4 c, vec3 h, float k) { if (k < 0.5) return c.r; if (k < 1.5) return c.g; if (k < 2.5) return c.b; if (k < 3.5) return c.a; if (k < 4.5) return luma(c.rgb); if (k < 5.5) return h.x; if (k < 6.5) return h.z; if (k < 7.5) return h.y; return k < 8.5 ? 1.0 : k < 9.5 ? 0.5 : 0.0; }\nvec4 effect(vec2 uv) { if (picture0Size.x < 1.0) return source(uv); vec2 l = inClip(uv), m = mapBehavior > 0.5 && mapBehavior < 1.5 ? l : (l - 0.5) * clipSize / picture0Size + 0.5; if (mapBehavior > 1.5) m = fract(m); vec4 c = texture(picture0, clamp(m, 0.0, 1.0)); if (m.x < 0.0 || m.x > 1.0 || m.y < 0.0 || m.y > 1.0) c = vec4(0.5); vec4 q = vec4(plain(c), c.a); vec3 h = toHsl(q.rgb); vec2 by = vec2(horizontalChannel > 9.5 ? 0.5 : pick(q, h, horizontalChannel), verticalChannel > 9.5 ? 0.5 : pick(q, h, verticalChannel)) * 2.0 - 1.0; vec2 to = l - by * vec2(maxHorizontal, maxVertical) / clipSize; if (wrapPixels > 0.5) to = fract(to); else if (to.x < 0.0 || to.x > 1.0 || to.y < 0.0 || to.y > 1.0) return vec4(0.0); return source(fromClip(to)); }`,
  },
];
/** Looks rather than tools. */
export const LOOKS: Effect[] = [
  {
    id: 'cross_cut',
    label: 'Sliced',
    group: 'Stylize',
    properties: {
      slices: n(5, 1, 50),
      offset: n(0.07, 0, 1),
      speedV: n(0.5, 0, 1),
      time: { ...n(0, 0, 100), label: 'Moment' },
    },
    glsl: `${HASH}vec4 effect(vec2 uv) { float t = floor((time_ + time * speedV) * 8.0), r = floor(uv.y * slices), k = hash(vec2(r, t)); return source(vec2(fract(uv.x + (k - 0.5) * 2.0 * offset * step(0.5, hash(vec2(t, r + 9.0)))), uv.y)); }`,
  },
  {
    id: 'dot_pattern',
    label: 'Dots',
    group: 'Stylize',
    properties: { dots: n(30, 1, 200), size: n(0.5, 0, 1), blur: n(0.3, 0, 1) },
    glsl: 'float a = resolution.x / resolution.y; vec2 g = vec2(dots * a, dots), i = (floor(uv * g) + 0.5) / g, f = fract(uv * g) - 0.5; vec4 c = source(i); float r = size * 0.5; return c * (1.0 - smoothstep(r * (1.0 - blur), r + 0.02, length(f)));',
  },
  {
    id: 'extrude_blur',
    label: 'Light rays',
    group: 'Blur',
    properties: { amount: n(0.2, 0, 1) },
    glsl: `${HASH}vec4 effect(vec2 uv) { vec2 d = uv - 0.5; vec4 s = vec4(0.0); float all = 0.0, j = hash(gl_FragCoord.xy); for (int i = 0; i < 32; i++) { float k = (float(i) + j) / 32.0, w = 1.0 - k; s += source(0.5 + d * (1.0 - k * amount)) * w; all += w; } return s / all; }`,
  },
  {
    id: 'linocut',
    label: 'Linocut',
    group: 'Stylize',
    properties: { scale: n(0.5, 0, 1) },
    glsl: `${PLAIN}${LUMA}vec4 effect(vec2 uv) { vec4 s = source(uv); vec2 p = uv * resolution; float l = luma(plain(s)), w = mix(4.0, 20.0, scale), d = abs(fract((p.y + sin(p.x / w * 0.7) * w * 0.6 * (1.0 - l)) / w) - 0.5) * 2.0; return vec4(vec3(smoothstep(-0.08, 0.08, d - (1.0 - l))) * s.a, s.a); }`,
  },
  {
    id: 'liquid',
    label: 'Liquid',
    group: 'Distort',
    properties: { amount: n(0.06, 0, 1), scale: n(0.62, 0, 1), time: { ...n(0, 0, 100), label: 'Moment' } },
    glsl: `${HASH}vec4 effect(vec2 uv) { vec2 p = uv * mix(12.0, 1.5, scale) * vec2(resolution.x / resolution.y, 1.0); float t = time_ + time * 0.4; vec2 d = vec2(noise(p + vec2(t, 3.0)), noise(p + vec2(7.0, t + 5.0))) - 0.5; return source(uv + d * amount * 0.6); }`,
  },
  {
    id: 'outliner',
    label: 'Drawn outline',
    group: 'Stylize',
    properties: { amount: n(0.5, 0, 1), passthrough: n(0.5, 0, 1) },
    glsl: `${PLAIN}${LUMA}float at(vec2 q) { return luma(plain(source(q))); }\nvec4 effect(vec2 uv) { vec4 s = source(uv); vec2 e = 1.0 / resolution; float x = at(uv + vec2(e.x, 0.0)) - at(uv - vec2(e.x, 0.0)), y = at(uv + vec2(0.0, e.y)) - at(uv - vec2(0.0, e.y)); float k = smoothstep(0.02, 0.25, length(vec2(x, y)) * (0.5 + amount * 4.0)); return vec4(mix(vec3(k), plain(s), passthrough) * s.a, s.a); }`,
  },
  {
    id: 'radial_pixel',
    label: 'Round mosaic',
    group: 'Stylize',
    properties: { radius: n(0.1, 0.01, 1), segments: n(0.05, 0.005, 0.5) },
    glsl: 'vec2 r = vec2(resolution.x / resolution.y, 1.0), p = (uv - 0.5) * r; float d = (floor(length(p) / (radius * 0.5)) + 0.5) * radius * 0.5, a = (floor(atan(p.y, p.x) / (segments * 6.2831853)) + 0.5) * segments * 6.2831853; return source(0.5 + vec2(cos(a), sin(a)) * d / r);',
  },
];
type Cut = Parameters<typeof registerTransition>[0];
const WAYS = ['Right', 'Down', 'Left', 'Up'];
const way = (d = 'Right') => from(d, ...WAYS);
/** From 0 where a wipe starts to 1 where it ends. */
const ALONG =
  'float along(vec2 uv) { return direction < 0.5 ? uv.x : direction < 1.5 ? uv.y : direction < 2.5 ? 1.0 - uv.x : 1.0 - uv.y; }\nvec2 toward() { return direction < 0.5 ? vec2(1.0, 0.0) : direction < 1.5 ? vec2(0.0, 1.0) : direction < 2.5 ? vec2(-1.0, 0.0) : vec2(0.0, -1.0); }\nbool inside(vec2 q) { return q.x >= 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0; }\n';
export const CUTS: Cut[] = [
  { id: 'none', label: 'Cut in the middle', glsl: 'return progress < 0.5 ? before(uv) : after(uv);' },
  {
    id: 'fade',
    label: 'Dip to a color',
    properties: { color: c(0, 0, 0) },
    glsl: 'float k = 1.0 - abs(2.0 * progress - 1.0); return mix(progress < 0.5 ? before(uv) : after(uv), vec4(color.rgb, 1.0), k * color.a);',
  },
  // The picture turns away around one of its corners.
  {
    id: 'chop',
    label: 'Chop',
    properties: {
      corner: one('TopRight', 'TopLeft', 'BottomLeft', 'BottomRight'),
      direction: one('Clockwise', 'CounterClockwise'),
    },
    glsl: `vec4 transition(vec2 uv) { vec2 c = corner < 0.5 ? vec2(1.0, 0.0) : corner < 1.5 ? vec2(0.0) : corner < 2.5 ? vec2(0.0, 1.0) : vec2(1.0), r = vec2(resolution.x / resolution.y, 1.0), d = (uv - c) * r; float a = progress * 1.5707963 * (direction < 0.5 ? 1.0 : -1.0); vec2 q = vec2(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y) / r + c; return q.x >= 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0 ? before(q) : after(uv); }`,
  },
  {
    id: 'color-wipe',
    label: 'Color wipe',
    properties: { color: c(0.42, 0.45, 0.95), direction: way() },
    glsl: `${ALONG}vec4 transition(vec2 uv) { float x = along(uv), lead = min(1.0, progress / 0.65), tail = max(0.0, (progress - 0.35) / 0.65); return x > lead ? before(uv) : x > tail ? vec4(color.rgb, 1.0) : after(uv); }`,
  },
  {
    id: 'cross-blur',
    label: 'Blur across',
    properties: { sigma: n(20, 0, 100) },
    glsl: `${HASH}vec4 transition(vec2 uv) { float r = sin(progress * 3.14159265) * sigma * resolution.y / 1080.0, turn = hash(gl_FragCoord.xy) * 6.2831853, all = 0.0; vec4 a = vec4(0.0), b = vec4(0.0); for (int i = 0; i < 40; i++) { float k = (float(i) + 0.5) / 40.0, w = exp(-2.0 * k), t = float(i) * 2.399963 + turn; vec2 d = vec2(cos(t), sin(t)) * sqrt(k) * 2.0 * r / resolution; a += before(uv + d) * w; b += after(uv + d) * w; all += w; } return mix(a, b, smoothstep(0.2, 0.8, progress)) / all; }`,
  },
  {
    id: 'cross-spin',
    label: 'Spin across',
    properties: { direction: one('Clockwise', 'CounterClockwise'), intensity: n(0.5, 0, 1) },
    glsl: `${HASH}vec2 turn(vec2 uv, float a) { vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) * r; vec2 q = vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y) / r + 0.5; return abs(mod(q + 1.0, 2.0) - 1.0); }\nvec4 transition(vec2 uv) { float w = direction < 0.5 ? -1.0 : 1.0, e = progress, v = sin(progress * 3.14159265), t = w * intensity * 6.2831853, j = hash(gl_FragCoord.xy); vec4 s = vec4(0.0); for (int i = 0; i < 20; i++) { float b = ((float(i) + j) / 20.0 - 0.5) * v * intensity * 0.8 * w; s += mix(before(turn(uv, e * t + b)), after(turn(uv, (e - 1.0) * t + b)), smoothstep(0.4, 0.6, progress)); } return s / 20.0; }`,
  },
  {
    id: 'cross-warp',
    label: 'Warp across',
    properties: { zoom: n(0.4, 0, 1) },
    glsl: `vec4 transition(vec2 uv) { float x = smoothstep(0.0, 1.0, progress * 2.0 + uv.x - 1.0), k = min(1.0, zoom * 2.5); return mix(before((uv - 0.5) * (1.0 - x * k) + 0.5), after((uv - 0.5) * mix(1.0, x, k) + 0.5), x); }`,
  },
  {
    id: 'diagonal-splice',
    label: 'Diagonal splice',
    properties: { direction: one('RaisedRamp', 'LoweredRamp') },
    glsl: `vec4 transition(vec2 uv) { bool up = direction < 0.5; float k = up ? uv.x + uv.y - 1.0 : uv.y - uv.x, w = k < 0.0 ? -1.0 : 1.0; vec2 t = normalize(up ? vec2(1.0, 1.0) : vec2(-1.0, 1.0)) * 1.42, q = uv - t * w * progress; float j = up ? q.x + q.y - 1.0 : q.y - q.x; return q.x >= 0.0 && q.x <= 1.0 && q.y >= 0.0 && q.y <= 1.0 && j * k >= 0.0 ? before(q) : after(uv); }`,
  },
  {
    id: 'splice',
    label: 'Splice',
    properties: { bandCount: { ...n(5, 2, 40), type: 'Int' as const }, direction: way() },
    glsl: `${ALONG}vec4 transition(vec2 uv) { vec2 t = toward(); float across = abs(t.x) > 0.5 ? uv.y : uv.x, w = mod(floor(across * floor(bandCount)), 2.0) < 0.5 ? 1.0 : -1.0; vec2 q = uv - t * progress * w; return inside(q) ? before(q) : after(q + t * w); }`,
  },
  {
    id: 'gradient-fade',
    label: 'Fade across',
    properties: { color: c(0, 0, 0), direction: way() },
    glsl: `${ALONG}vec4 transition(vec2 uv) { float x = along(uv), a = smoothstep(0.0, 1.0, clamp(progress * 3.0 - x, 0.0, 1.0)), b = smoothstep(0.0, 1.0, clamp(progress * 3.0 - 1.0 - x, 0.0, 1.0)); return mix(mix(before(uv), vec4(color.rgb, 1.0), a * color.a), after(uv), b); }`,
  },
  {
    id: 'line-wipe',
    label: 'Line wipe',
    glsl: `vec4 transition(vec2 uv) { float x = uv.x * 0.8 + (1.0 - uv.y) * 0.2, e = progress * 1.12 - 0.06; return abs(x - e) < 0.006 ? vec4(1.0) : x < e ? after(uv) : before(uv); }`,
  },
  {
    id: 'two-stripes',
    label: 'Two stripes',
    properties: { direction: one('Horizontal', 'Vertical') },
    glsl: `vec4 transition(vec2 uv) { bool flat_ = direction < 0.5; float across = flat_ ? uv.y : uv.x, x = flat_ ? uv.x : uv.y; if (across > 0.5) x = 1.0 - x; return x < progress ? after(uv) : before(uv); }`,
  },
  {
    id: 'clock-wipe',
    label: 'Clock wipe',
    glsl: 'vec2 d = (uv - 0.5) * vec2(resolution.x / resolution.y, 1.0); return fract(atan(d.x, -d.y) / 6.2831853 + 1.0) < progress ? after(uv) : before(uv);',
  },
  {
    id: 'stack',
    label: 'Stack',
    properties: { direction: way('Right') },
    glsl: `${ALONG}vec4 transition(vec2 uv) { float e = progress; vec2 q = uv + toward() * (1.0 - e); if (inside(q)) return after(q); float z = 1.0 - 0.12 * e; vec2 p = (uv - 0.5) / z + 0.5; return inside(p) ? vec4(before(p).rgb * (1.0 - 0.5 * e), 1.0) : vec4(0.0, 0.0, 0.0, 1.0); }`,
  },
];
/** Something of ours does the same under another name, so only one of the two is on offer. Both draw. */
const TWINS = [
  'effect/hsp_selective_adjustments',
  'effect/adjust_more',
  'transition/none',
  'transition/clock-wipe',
  'transition/cross-spin',
  'transition/cross-warp',
  'effect/lut_filter',
];
const MORE: Effect = {
  id: 'adjust_more',
  label: 'Adjustments',
  properties: {
    highlights: n(0, -1, 1),
    shadows: n(0, -1, 1),
    whites: n(0, -1, 1),
    blacks: n(0, -1, 1),
    clarity: n(0, -1, 1),
    sharpness: n(0, -1, 1),
    temperature: n(0, -1, 1),
  },
  glsl: `${PLAIN}${LUMA}vec4 effect(vec2 uv) { vec4 s = source(uv); vec3 p = plain(s); vec2 e = 1.0 / resolution; if (sharpness != 0.0) { vec3 b = (plain(source(uv + vec2(e.x, 0.0))) + plain(source(uv - vec2(e.x, 0.0))) + plain(source(uv + vec2(0.0, e.y))) + plain(source(uv - vec2(0.0, e.y)))) / 4.0; p += (p - b) * sharpness * (sharpness > 0.0 ? 2.0 : 0.9); } if (clarity != 0.0) { vec3 b = vec3(0.0); for (int i = 0; i < 16; i++) { float t = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 16.0) * 0.03; b += plain(source(uv + vec2(cos(t) * resolution.y / resolution.x, sin(t)) * r)); } float d = luma(p) - luma(b / 16.0); p += d * clarity * (1.0 - abs(luma(p) * 2.0 - 1.0)); } float l = clamp(luma(p), 0.0, 1.0); p += shadows * 0.5 * (1.0 - smoothstep(0.0, 0.5, l)) * smoothstep(0.0, 0.08, l) + highlights * 0.5 * smoothstep(0.5, 1.0, l) + whites * 0.35 * l * l * l + blacks * 0.35 * pow(1.0 - l, 3.0); p *= vec3(1.0 + temperature * 0.2, 1.0, 1.0 - temperature * 0.2); return vec4(clamp(p, 0.0, 1.0) * s.a, s.a); }`,
};
export const classicEffects = [...TOOLS, ...LOOKS].filter((e) => !TWINS.includes(`effect/${e.id}`));
for (const e of [...TOOLS, ...LOOKS, MORE]) {
  registerEffect(e);
}
for (const t of CUTS) {
  registerTransition({ ...t, easing: 'EaseInOutQuint' });
}
for (const t of TWINS) {
  twins.add(t);
}
