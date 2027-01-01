/** Effects and transitions that ship with the editor, written the way a plugin writes them. */
import { twins } from '../document/schema';
import { classicEffects, CUTS, LOOKS } from './library-classics';
import { registerEffect, registerTransition } from './custom-effects';

const n = (d: number, min: number, max: number) => ({ default: d, min, max });
const HASH =
  'float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }\nfloat noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }\n';
const LUMA = 'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }\n';
/** 24 samples along a path, offset per pixel so steps don't show. */
const smear = (path: string): string =>
  `vec4 effect(vec2 uv) { vec4 sum = vec4(0.0); float j = hash(gl_FragCoord.xy); for (int i = 0; i < 24; i++) { float k = (float(i) + j) / 24.0; sum += source(${path}); } return sum / 24.0; }`;

const EFFECTS: Parameters<typeof registerEffect>[0][] = [
  {
    id: 'directional-blur',
    label: 'Directional blur',
    group: 'Blur and sharpen',
    properties: { reach: n(0.12, 0, 1), angle: n(0, -180, 180) },
    glsl:
      HASH +
      smear(
        'uv + (k - 0.5) * reach * 0.5 * vec2(cos(radians(angle)), sin(radians(angle)) * resolution.x / resolution.y)',
      ),
  },
  {
    id: 'zoom-blur',
    label: 'Radial blur',
    group: 'Blur and sharpen',
    properties: { amount: n(0.25, 0, 1), centerX: n(0.5, 0, 1), centerY: n(0.5, 0, 1) },
    glsl: HASH + smear('mix(vec2(centerX, centerY), uv, 1.0 - k * amount * 0.5)'),
  },
  {
    id: 'spin-blur',
    label: 'Spin blur',
    group: 'Blur',
    properties: { amount: n(0.25, 0, 1), centerX: n(0.5, 0, 1), centerY: n(0.5, 0, 1) },
    glsl: `${HASH}vec2 turn(vec2 uv, float a) { vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - vec2(centerX, centerY)) * r; float s = sin(a), c = cos(a); return vec2(c * d.x - s * d.y, s * d.x + c * d.y) / r + vec2(centerX, centerY); }\n${smear('turn(uv, (k - 0.5) * amount)')}`,
  },
  {
    id: 'sharpen',
    label: 'Sharpen',
    group: 'Blur and sharpen',
    properties: { amount: n(0.5, 0, 2), radius: n(1, 0.5, 5) },
    glsl: 'vec2 p = radius / resolution; vec4 c = source(uv); vec4 b = (source(uv + vec2(p.x, 0)) + source(uv - vec2(p.x, 0)) + source(uv + vec2(0, p.y)) + source(uv - vec2(0, p.y))) * 0.25; return vec4(clamp(c.rgb + (c.rgb - b.rgb) * amount * 2.0, 0.0, c.a), c.a);',
  },
  {
    id: 'soft-glow',
    label: 'Soft light bloom',
    group: 'Light',
    properties: { amount: n(0.5, 0, 1), radius: n(0.3, 0, 1), threshold: n(0.4, 0, 1) },
    glsl: `${HASH + LUMA}vec4 effect(vec2 uv) { vec4 c = source(uv); vec3 g = vec3(0.0); float a = hash(gl_FragCoord.xy) * 6.283; for (int i = 0; i < 32; i++) { float r = sqrt((float(i) + 0.5) / 32.0) * radius * 0.12, t = float(i) * 2.39996 + a; vec3 s = source(uv + r * vec2(cos(t) * resolution.y / resolution.x, sin(t))).rgb; g += s * smoothstep(threshold - 0.1, threshold + 0.3, luma(s)); } g /= 32.0; return vec4(min(vec3(c.a), 1.0 - (1.0 - c.rgb) * (1.0 - g * amount * 1.6)), c.a); }`,
  },
  {
    id: 'light-leak',
    label: 'Light leak',
    group: 'Light',
    properties: { amount: n(0.6, 0, 1), speed: n(0.3, 0, 2), color: { r: 1, g: 0.45, b: 0.15, a: 1 } },
    glsl: `${HASH}vec4 effect(vec2 uv) { vec4 c = source(uv); float t = time * speed; float a = noise(vec2(uv.x * 1.6 + t, uv.y * 0.8 - t * 0.6)) * noise(vec2(uv.x * 0.7 - t * 0.7, 3.0 + t)); float e = smoothstep(0.2, 0.75, a + 0.35 * abs(uv.x - 0.5)); vec3 l = mix(color.rgb, vec3(1.0, 0.9, 0.7), e * 0.5) * e * amount; return vec4(min(vec3(c.a), 1.0 - (1.0 - c.rgb) * (1.0 - l)), c.a); }`,
  },
  {
    id: 'grain',
    label: 'Film grain',
    group: 'Picture',
    properties: { amount: n(0.25, 0, 1), size: n(1.5, 1, 6), color: false },
    glsl: `${HASH + LUMA}vec4 effect(vec2 uv) { vec4 c = source(uv); vec2 p = uv * resolution / size + floor(time * 24.0) * vec2(37.0, 17.0); vec3 g = vec3(noise(p) + noise(p * 2.03 + 7.0) - 1.0); if (color > 0.5) g = vec3(g.r, noise(p + 91.0) + noise(p * 2.03 + 53.0) - 1.0, noise(p + 173.0) + noise(p * 2.03 + 29.0) - 1.0); float l = luma(c.rgb), w = 0.35 + 0.65 * (1.0 - abs(2.0 * l - 1.0)); return vec4(clamp(c.rgb + g * amount * 0.35 * w * c.a, 0.0, c.a), c.a); }`,
  },
  {
    id: 'old-film',
    label: 'Old film',
    group: 'Film',
    properties: { amount: n(0.6, 0, 1) },
    glsl: `${HASH}vec4 effect(vec2 uv) { float f = floor(time * 18.0); vec2 q = uv + vec2(0.0, (hash(vec2(f, 1.0)) - 0.5) * 0.008 * amount); vec4 c = source(q); float dust = step(0.9985 - 0.001 * amount, noise(uv * resolution / 7.0 + f * 13.7)); float line = smoothstep(0.0012, 0.0, abs(uv.x - hash(vec2(floor(f / 5.0), 4.0)))) * step(0.5, hash(vec2(floor(f / 5.0), 9.0))) * 0.5; float flicker = 1.0 - (hash(vec2(f, 2.0)) * 0.16) * amount; float v = smoothstep(0.9, 0.25, length(uv - 0.5)); return vec4(clamp((c.rgb * flicker * mix(1.0, v, 0.5 * amount) + (line - dust * 0.8) * amount * c.a), 0.0, c.a), c.a); }`,
  },
  {
    id: 'vhs',
    label: 'VHS',
    group: 'Film',
    properties: { amount: n(0.5, 0, 1) },
    glsl: `${HASH}vec4 effect(vec2 uv) { float y = floor(uv.y * 240.0), f = floor(time * 30.0); float tear = step(0.985, noise(vec2(uv.y * 6.0 + time * 1.7, f * 0.3))) * 0.03; float w = (hash(vec2(y, f)) - 0.5) * 0.004 + tear; vec2 q = uv + vec2(w * amount, 0.0); float s = 0.006 * amount; vec4 c = source(q); vec3 k = vec3(source(q + vec2(s, 0)).r, c.g, source(q - vec2(s, 0)).b); k *= 1.0 - 0.18 * amount * step(0.5, fract(uv.y * resolution.y / 4.0)); k += (hash(vec2(uv.x * 320.0, y + f)) - 0.5) * 0.12 * amount * c.a; return vec4(clamp(k, 0.0, c.a), c.a); }`,
  },
  {
    id: 'scanlines',
    label: 'Scan lines',
    group: 'Film',
    properties: { amount: n(0.4, 0, 1), size: n(4, 2, 20) },
    glsl: 'vec4 c = source(uv); float s = 0.5 + 0.5 * cos(uv.y * resolution.y / size * 6.2831853); return vec4(c.rgb * (1.0 - amount * s), c.a);',
  },
  {
    id: 'lens',
    label: 'Lens distortion',
    group: 'Picture',
    properties: { amount: n(0.3, -1, 1), fringe: n(0, 0, 1), zoom: n(1, 0.5, 2) },
    glsl: 'vec4 effect(vec2 uv) { vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) / zoom; float k = dot(d * r, d * r); vec4 o; vec2 a = 0.5 + d * (1.0 + amount * k * 1.6); vec2 f = d * k * fringe * 0.12; o = source(a); o.r = source(a + f).r; o.b = source(a - f).b; vec2 inside = step(vec2(0.0), a) * step(a, vec2(1.0)); return o * inside.x * inside.y; }',
  },
  {
    id: 'wave',
    label: 'Wave',
    group: 'Distort',
    properties: { amount: n(0.2, 0, 1), waves: n(4, 0.5, 30), speed: n(1, -5, 5), vertical: false },
    glsl: 'float a = amount * 0.08; vec2 q = vertical > 0.5 ? uv + vec2(0.0, a * sin(uv.x * waves * 6.2831853 + time * speed * 6.2831853)) : uv + vec2(a * sin(uv.y * waves * 6.2831853 + time * speed * 6.2831853), 0.0); return source(q);',
  },
  {
    id: 'ripple',
    label: 'Water ripple',
    group: 'Distort',
    properties: { amount: n(0.3, 0, 1), rings: n(12, 1, 60), speed: n(1, -5, 5) },
    glsl: 'vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) * r; float l = length(d) + 1e-5; return source(uv + d / l / r * sin(l * rings * 6.2831853 - time * speed * 6.2831853) * amount * 0.03);',
  },
  {
    id: 'twirl',
    label: 'Twirl',
    group: 'Distort',
    properties: { angle: n(90, -720, 720), radius: n(0.5, 0.01, 1) },
    glsl: 'vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) * r; float k = max(0.0, 1.0 - length(d) / radius), a = radians(angle) * k * k; return source(vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y) / r + 0.5);',
  },
  {
    id: 'bulge',
    label: 'Bulge',
    group: 'Distort',
    properties: {
      amount: n(0.4, -1, 1),
      radius: n(0.5, 0.01, 1),
      centerX: n(0.5, 0, 1),
      centerY: n(0.5, 0, 1),
    },
    glsl: 'vec2 r = vec2(resolution.x / resolution.y, 1.0), m = vec2(centerX, centerY), d = (uv - m) * r; float k = clamp(length(d) / radius, 0.0, 1.0); return source(m + d * mix(1.0 - amount * 0.75, 1.0, k * k * (3.0 - 2.0 * k)) / r);',
  },
  {
    id: 'corner-pin',
    label: 'Corner pin',
    group: 'Distort',
    properties: {
      topLeftX: n(0, -1, 2),
      topLeftY: n(0, -1, 2),
      topRightX: n(1, -1, 2),
      topRightY: n(0, -1, 2),
      bottomRightX: n(1, -1, 2),
      bottomRightY: n(1, -1, 2),
      bottomLeftX: n(0, -1, 2),
      bottomLeftY: n(1, -1, 2),
    },
    glsl: 'float det(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }\nvec4 effect(vec2 uv) { vec2 a = vec2(topLeftX, topLeftY), b = vec2(topRightX, topRightY), c = vec2(bottomRightX, bottomRightY), d = vec2(bottomLeftX, bottomLeftY); vec2 s = a - b + c - d, e = b - c, f = d - c; float q = det(e, f), g = det(s, f) / q, h = det(e, s) / q; mat3 m = mat3(b - a + g * b, g, d - a + h * d, h, a, 1.0); vec3 p = inverse(m) * vec3(uv, 1.0); if (p.z == 0.0) return vec4(0.0); vec2 t = p.xy / p.z; vec2 w = fwidth(t) + 1e-6, k = smoothstep(vec2(0.0), w, t) * smoothstep(vec2(0.0), w, 1.0 - t); return source(t) * k.x * k.y; }',
  },
  {
    id: 'kaleidoscope',
    label: 'Kaleidoscope',
    group: 'Distort',
    properties: { sides: n(6, 2, 24), angle: n(0, -180, 180) },
    glsl: 'vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) * r; float s = 3.14159265 / floor(sides), a = mod(atan(d.y, d.x) + radians(angle), 2.0 * s); a = abs(a - s); vec2 q = length(d) * vec2(cos(a), sin(a)) / r + 0.5; return source(abs(mod(q + 1.0, 2.0) - 1.0));',
  },
  {
    id: 'shake',
    label: 'Camera shake',
    group: 'Distort',
    properties: { amount: n(0.3, 0, 1), speed: n(6, 0.5, 30), rotation: n(0.3, 0, 1) },
    glsl: `${HASH}vec4 effect(vec2 uv) { float t = time * speed; vec2 o = (vec2(noise(vec2(t, 1.0)), noise(vec2(t, 9.0))) - 0.5) * amount * 0.08; float a = (noise(vec2(t, 23.0)) - 0.5) * rotation * amount * 0.2; vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) * r / (1.0 + amount * 0.1); return source(vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y) / r + 0.5 + o); }`,
  },
  {
    id: 'edges',
    label: 'Find edges',
    group: 'Stylize',
    properties: { amount: n(1, 0, 4), color: { r: 1, g: 1, b: 1, a: 1 }, keep: n(0, 0, 1) },
    glsl: `${LUMA}float at(vec2 uv) { return luma(source(uv).rgb); }\nvec4 effect(vec2 uv) { vec2 p = 1.0 / resolution; float x = at(uv + vec2(p.x, 0)) - at(uv - vec2(p.x, 0)), y = at(uv + vec2(0, p.y)) - at(uv - vec2(0, p.y)); vec4 c = source(uv); float e = clamp(length(vec2(x, y)) * 3.0 * amount, 0.0, 1.0); return vec4(mix(c.rgb * keep, color.rgb * c.a, e), c.a); }`,
  },
  {
    id: 'emboss',
    label: 'Emboss',
    group: 'Stylize',
    properties: { amount: n(1, 0, 4), angle: n(45, -180, 180) },
    glsl: `${LUMA}vec4 effect(vec2 uv) { vec2 d = vec2(cos(radians(angle)), sin(radians(angle))) * 1.5 / resolution; vec4 c = source(uv); float e = luma(source(uv + d).rgb) - luma(source(uv - d).rgb); return vec4(clamp(vec3(0.5) + e * amount * 2.0, 0.0, 1.0) * c.a, c.a); }`,
  },
  {
    id: 'outline',
    label: 'Outline',
    group: 'Stylize',
    padding: (v) => v.width + 2,
    properties: { width: n(6, 0, 60), color: { r: 1, g: 1, b: 1, a: 1 } },
    glsl: 'vec4 effect(vec2 uv) { vec4 c = source(uv); float a = 0.0; for (int r = 1; r <= 3; r++) for (int i = 0; i < 20; i++) { float t = float(i) * 0.314159; a = max(a, source(uv + vec2(cos(t), sin(t)) * width * float(r) / 3.0 / resolution).a); } return c + color * color.a * a * (1.0 - c.a); }',
  },
  {
    id: 'dither',
    label: 'Dither',
    group: 'Stylize',
    properties: { levels: n(2, 2, 16), size: n(3, 1, 12) },
    glsl: 'float cell(vec2 p) { p = mod(floor(p), 4.0); float m = 0.0; int x = int(p.x), y = int(p.y); int a = x ^ y; m = float(((a & 1) << 3) | ((y & 1) << 2) | ((a & 2)) | ((y & 2) >> 1)); return (m + 0.5) / 16.0; }\nvec4 effect(vec2 uv) { vec2 p = floor(uv * resolution / size); vec4 c = source((p + 0.5) * size / resolution); float k = floor(levels) - 1.0; return vec4(clamp(floor(c.rgb * k + cell(p)) / k, 0.0, c.a), c.a); }',
  },
  {
    id: 'strobe',
    label: 'Strobe',
    group: 'Stylize',
    properties: { rate: n(8, 1, 30), color: { r: 1, g: 1, b: 1, a: 1 }, amount: n(1, 0, 1) },
    glsl: 'vec4 c = source(uv); return mix(c, vec4(color.rgb * c.a, c.a), amount * step(0.5, fract(time * rate)));',
  },
  {
    id: 'linear-wipe',
    label: 'Soft wipe',
    group: 'Reveal',
    properties: { progress: n(0.5, 0, 1), angle: n(0, -180, 180), softness: n(0.1, 0, 1) },
    glsl: 'vec2 d = vec2(cos(radians(angle)), sin(radians(angle))); float r = 0.5 * (abs(d.x) + abs(d.y)), x = (dot(uv - 0.5, d) / r + 1.0) * 0.5, s = max(softness, 0.001); return source(uv) * (1.0 - smoothstep(progress * (1.0 + s) - s, progress * (1.0 + s), x));',
  },
  {
    id: 'luma-key',
    label: 'Luma key',
    group: 'Keying',
    properties: { threshold: n(0.2, 0, 1), softness: n(0.1, 0, 1), brights: false },
    glsl: `${LUMA}vec4 effect(vec2 uv) { vec4 c = source(uv); float l = luma(c.rgb / max(c.a, 1e-4)), k = smoothstep(threshold, threshold + softness + 1e-4, l); return c * (brights > 0.5 ? 1.0 - k : k); }`,
  },
];

/** Colors as brightness and two color differences, where a backdrop is one direction. */
const YCC =
  'vec3 ycc(vec3 c) { float y = dot(c, vec3(0.2126, 0.7152, 0.0722)); return vec3(y, (c.b - y) / 1.8556, (c.r - y) / 1.5748); }\nvec3 rgb(vec3 y) { float r = y.x + 1.5748 * y.z, b = y.x + 1.8556 * y.y; return vec3(r, (y.x - 0.2126 * r - 0.0722 * b) / 0.7152, b); }\n';
const NATIVE = 'vec4 effect(vec2 uv) { return source(uv); }';
/** The effects an editor reaches for. Everything else is an extra. Blurs with several passes are drawn in render/blurs.ts. */
const CORE: Parameters<typeof registerEffect>[0][] = [
  {
    id: 'black-white',
    label: 'Black and white',
    group: 'Color',
    properties: { amount: n(1, 0, 1), reds: n(0, -1, 1), greens: n(0, -1, 1), blues: n(0, -1, 1) },
    glsl: `${LUMA}vec4 effect(vec2 uv) { vec4 c = source(uv); vec3 p = c.rgb / max(c.a, 1e-4), w = vec3(0.2126, 0.7152, 0.0722) * (1.0 + vec3(reds, greens, blues)); float g = dot(p, w / max(w.r + w.g + w.b, 0.05)); return vec4(mix(p, vec3(clamp(g, 0.0, 1.0)), amount) * c.a, c.a); }`,
  },
  {
    id: 'limiter',
    label: 'Video limiter',
    group: 'Color',
    properties: { ceiling: n(1, 0.5, 1), floor: n(0, 0, 0.3), knee: n(0.1, 0, 0.5), saturation: n(1, 0, 1) },
    glsl: `${YCC}vec4 effect(vec2 uv) { vec4 c = source(uv); vec3 y = ycc(c.rgb / max(c.a, 1e-4)); float s = ceiling - knee * (ceiling - floor), v = y.x; if (v > s && knee > 0.0) v = s + (ceiling - s) * (1.0 - exp(-(v - s) / max(ceiling - s, 1e-4))); v = clamp(v, floor, ceiling); float m = length(y.yz), l = 0.5 * saturation; y = vec3(v, y.yz * (m > l ? l / m : 1.0)); vec3 o = rgb(y); float hi = max(o.r, max(o.g, o.b)), lo = min(o.r, min(o.g, o.b)), k = 1.0; if (hi > ceiling) k = min(k, (ceiling - v) / max(hi - v, 1e-5)); if (lo < floor) k = min(k, (v - floor) / max(v - lo, 1e-5)); return vec4((v + (o - v) * k) * c.a, c.a); }`,
  },
  {
    id: 'gaussian-blur',
    label: 'Gaussian blur',
    group: 'Blur and sharpen',
    properties: {
      blurriness: n(20, 0, 300),
      direction: {
        default: 'Both',
        type: 'Enum',
        values: ['Both', 'Horizontal', 'Vertical'],
        animatable: false,
      },
      keepEdges: false,
    },
    glsl: NATIVE,
  },
  {
    id: 'unsharp-mask',
    label: 'Unsharp mask',
    group: 'Blur and sharpen',
    properties: { amount: n(0.8, 0, 5), radius: n(3, 0.2, 100), threshold: n(0, 0, 0.5) },
    glsl: NATIVE,
  },
  {
    id: 'bloom',
    label: 'Glow',
    group: 'Light',
    properties: { amount: n(0.6, 0, 3), radius: n(60, 0, 300), threshold: n(0.6, 0, 1) },
    glsl: NATIVE,
  },
  {
    id: 'edge-vignette',
    label: 'Vignette',
    group: 'Light',
    properties: {
      amount: n(-0.5, -1, 1),
      size: n(0.7, 0, 1.5),
      feather: n(0.6, 0, 1),
      roundness: n(0.3, 0, 1),
    },
    glsl: `vec4 effect(vec2 uv) { vec4 c = source(uv); vec2 d = abs(inClip(uv) - 0.5) * 2.0; float a = clipSize.x / clipSize.y; vec2 r = a > 1.0 ? vec2(d.x * mix(1.0, a, roundness), d.y) : vec2(d.x, d.y * mix(1.0, 1.0 / a, roundness)); float k = smoothstep(size, size + feather * 1.2 + 0.002, length(r) / 1.18); vec3 p = c.rgb / max(c.a, 1e-4); p = amount < 0.0 ? p * (1.0 + amount * k) : 1.0 - (1.0 - p) * (1.0 - amount * k); return vec4(p * c.a, c.a); }`,
  },
  {
    id: 'denoise',
    label: 'Reduce noise',
    group: 'Picture',
    properties: { amount: n(0.4, 0, 1), color: n(0.6, 0, 1), radius: n(3, 1, 12) },
    glsl: `${YCC}vec4 effect(vec2 uv) {
  // Neighbours count by how alike they are, so edges stay. Color is smoothed over a wider range than brightness.
  vec4 c = source(uv); vec3 m = ycc(c.rgb / max(c.a, 1e-4)); vec2 px = radius / resolution; float a = 0.004 + amount * amount * 0.16, b = 0.004 + color * color * 0.3, ws = 1.0, wc = 1.0; vec3 s = m;
  for (int i = 0; i < 32; i++) { float k = (float(i) + 0.5) / 32.0, r = sqrt(k), t = float(i) * 2.39996; vec4 q = source(uv + vec2(cos(t), sin(t)) * r * px); vec3 y = ycc(q.rgb / max(q.a, 1e-4)) - m; float g = exp(-k * 1.5) * q.a, w = g * exp(-y.x * y.x / (2.0 * a * a)), v = g * exp(-(y.x * y.x * 0.5 + dot(y.yz, y.yz)) / (2.0 * b * b)); s.x += (m.x + y.x) * w; ws += w; s.yz += (m.yz + y.yz) * v; wc += v; }
  vec3 o = vec3(amount > 0.0 ? s.x / ws : m.x, color > 0.0 ? s.yz / wc : m.yz); return vec4(clamp(rgb(o), 0.0, 1.0) * c.a, c.a); }`,
  },
  {
    id: 'chroma-key',
    label: 'Chroma key',
    group: 'Keying',
    properties: {
      key: { r: 0, g: 0.69, b: 0.25, a: 1 },
      tolerance: n(0.35, 0, 1),
      softness: n(0.3, 0, 1),
      spread: n(0.5, 0, 1),
      choke: n(0, -10, 10),
      softEdge: n(0, 0, 10),
      spill: n(0.8, 0, 1),
      showMatte: false,
    },
    glsl: `${YCC}vec2 axis() { return normalize(ycc(key.rgb).yz + vec2(1e-5, 0.0)); }
float keyed(vec2 q) { vec4 c = source(q); if (c.a < 1e-3) return 0.0; vec2 v = ycc(c.rgb / c.a).yz, k = axis(); float full = max(length(ycc(key.rgb).yz), 0.02), along = dot(v, k), off = abs(v.x * k.y - v.y * k.x); /* How much like the backdrop, 1 for the key itself. Off to the side counts against it. */ float x = (along - off * mix(2.5, 0.5, spread)) / full, hi = mix(0.95, 0.1, tolerance), lo = hi * (1.0 - softness); return 1.0 - smoothstep(lo, max(hi, lo + 1e-3), x); }
vec4 effect(vec2 uv) {
  vec4 c = source(uv); float m = keyed(uv), r = max(abs(choke), softEdge);
  if (r > 0.01) { float sum = m, low = m, high = m; for (int i = 0; i < 16; i++) { float t = float(i) * 2.39996, d = sqrt((float(i) + 0.5) / 16.0); float x = keyed(uv + vec2(cos(t), sin(t)) * d * r / resolution); sum += x; low = min(low, x); high = max(high, x); } float soft = sum / 17.0; if (choke > 0.0) m = mix(m, low, min(1.0, choke)); if (choke < 0.0) m = mix(m, high, min(1.0, -choke)); m = softEdge > 0.0 ? min(mix(m, soft, min(1.0, softEdge)), choke < 0.0 ? 1.0 : max(m, soft)) : m; }
  if (showMatte > 0.5) return vec4(vec3(m * c.a), 1.0);
  vec3 p = c.rgb / max(c.a, 1e-4), y = ycc(p); vec2 k = axis(); float over = max(0.0, dot(y.yz, k) - abs(y.y * k.y - y.z * k.x) * 0.3); y.yz -= k * over * spill; return vec4(clamp(rgb(y), 0.0, 1.0) * c.a * m, c.a * m); }`,
  },
  {
    id: 'crop',
    label: 'Crop',
    group: 'Edges',
    properties: {
      left: n(0, 0, 1),
      top: n(0, 0, 1),
      right: n(0, 0, 1),
      bottom: n(0, 0, 1),
      feather: n(0, 0, 500),
    },
    glsl: 'vec2 p = inClip(uv) * clipSize, a = vec2(left, top) * clipSize, b = (1.0 - vec2(right, bottom)) * clipSize; float f = max(feather, 0.0), one = max(length(vec2(dFdx(p.x), dFdy(p.x))), 1e-3); vec4 d = vec4(p - a, b - p); vec4 on = vec4(greaterThan(vec4(left, top, right, bottom), vec4(0.0)));\nvec4 k = f > 0.5 ? smoothstep(vec4(0.0), vec4(f), d) : clamp(d / one + 0.5, 0.0, 1.0); k = mix(vec4(1.0), k, on); return source(uv) * k.x * k.y * k.z * k.w;',
  },
  {
    id: 'feather-edges',
    label: 'Feather edges',
    group: 'Edges',
    properties: { amount: n(60, 0, 600) },
    glsl: NATIVE,
  },
  {
    id: 'letterbox',
    label: 'Letterbox',
    group: 'Edges',
    properties: {
      ratio: {
        default: '2.39',
        type: 'Enum',
        values: ['2.39', '2.00', '1.85', '1.78', '1.33', '1.00', '0.80', '0.56'],
        animatable: false,
      },
      opacity: n(1, 0, 1),
      color: { r: 0, g: 0, b: 0, a: 1 },
    },
    glsl: NATIVE,
  },
];
const LETTERBOX =
  'vec4 c = source(uv); vec2 p = abs(inClip(uv) - 0.5); float a = clipSize.x / clipSize.y, one = max(fwidth(p.x + p.y), 1e-5); vec2 h = a > shape ? vec2(0.5 * shape / a, 0.5) : vec2(0.5, 0.5 * a / shape); float k = max(h.x < 0.4999 ? clamp((p.x - h.x) / one + 0.5, 0.0, 1.0) : 0.0, h.y < 0.4999 ? clamp((p.y - h.y) / one + 0.5, 0.0, 1.0) : 0.0) * opacity; return mix(c, vec4(color.rgb, 1.0) * c.a, k);';
CORE.find((e) => e.id === 'letterbox')!.glsl = `uniform float shape;\nvec4 effect(vec2 uv) { ${LETTERBOX} }`;
/** The older ones that belong to the core too. */
const KEPT = new Set([
  'color',
  'duotone_filter',
  'invert',
  'directional-blur',
  'zoom-blur',
  'sharpen',
  'grain',
  'lens',
  'pixelize',
  'luma-key',
  ...CORE.map((e) => e.id),
]);

const EASE =
  'float ease(float p) { return p < 0.5 ? 4.0 * p * p * p : 1.0 - pow(-2.0 * p + 2.0, 3.0) / 2.0; }\n';
const CORE_CUTS: Parameters<typeof registerTransition>[0][] = [
  // Light adds up in a film printer, not in video levels, so highlights hold on longer.
  {
    id: 'film-dissolve',
    label: 'Film dissolve',
    glsl: 'vec4 a = before(uv), b = after(uv); return vec4(pow(mix(pow(a.rgb, vec3(2.2)), pow(b.rgb, vec3(2.2)), progress), vec3(1.0 / 2.2)), mix(a.a, b.a, progress));',
  },
  {
    id: 'additive-dissolve',
    label: 'Additive dissolve',
    glsl: 'vec4 a = before(uv), b = after(uv); return min(vec4(1.0), a * min(1.0, 2.0 - 2.0 * progress) + b * min(1.0, 2.0 * progress));',
  },
];
const KEPT_CUTS = new Set([
  'cross-fade',
  'film-dissolve',
  'additive-dissolve',
  'fade-to-black',
  'fade-to-white',
  'push',
  'slide',
  'wipe',
  'gradient-wipe',
]);
/** Effects and transitions that are more style than tool. They work in every project, and are offered once the feature `extraEffects` is on. Anything a plugin adds is not one of them. */
export const isExtra = (type: string): boolean => {
  const [family, id] = type.replace(/^.*\/\/ly\.img\.ubq\//, '').split('/') as [string, string];
  return BUILT.has(`${family}/${id}`) && !(family === 'effect' ? KEPT : KEPT_CUTS).has(id);
};
const TRANSITIONS: Parameters<typeof registerTransition>[0][] = [
  {
    id: 'whip',
    label: 'Whip pan',
    properties: { angle: n(0, -180, 180), blur: n(0.6, 0, 1) },
    glsl: `${HASH + EASE}vec4 frame(vec2 q) { vec2 c = floor(q); vec2 f = q - c; float n = abs(c.x) + abs(c.y); return n < 0.5 ? before(f) : after(f); }\nvec4 transition(vec2 uv) { float e = ease(progress), v = sin(progress * 3.14159265); vec2 a = vec2(cos(radians(angle)), sin(radians(angle))); vec2 d = abs(a.x) >= abs(a.y) ? vec2(sign(a.x), 0.0) : vec2(0.0, sign(a.y)); vec4 s = vec4(0.0); float j = hash(gl_FragCoord.xy); for (int i = 0; i < 24; i++) s += frame(uv + d * (e + ((float(i) + j) / 24.0 - 0.5) * v * blur * 0.6)); return s / 24.0; }`,
  },
  {
    id: 'zoom-through',
    label: 'Zoom through',
    properties: { strength: n(0.6, 0, 1) },
    glsl: `${HASH + EASE}vec4 transition(vec2 uv) { float e = ease(progress), v = sin(progress * 3.14159265); vec4 a = vec4(0.0), b = vec4(0.0); float j = hash(gl_FragCoord.xy); for (int i = 0; i < 20; i++) { float k = 1.0 + ((float(i) + j) / 20.0) * v * strength * 0.5; a += before(0.5 + (uv - 0.5) / (1.0 + e * strength * 2.0) / k); b += after(0.5 + (uv - 0.5) * (1.0 + (1.0 - e) * strength) / k); } return mix(a, b, smoothstep(0.35, 0.65, progress)) / 20.0; }`,
  },
  {
    id: 'spin',
    label: 'Spin',
    properties: { turns: n(0.5, -2, 2) },
    glsl: `${HASH + EASE}vec2 turn(vec2 uv, float a, float z) { vec2 r = vec2(resolution.x / resolution.y, 1.0), d = (uv - 0.5) * r * z; vec2 q = vec2(cos(a) * d.x - sin(a) * d.y, sin(a) * d.x + cos(a) * d.y) / r + 0.5; return abs(mod(q + 1.0, 2.0) - 1.0); }\nvec4 transition(vec2 uv) { float e = ease(progress), v = sin(progress * 3.14159265), t = turns * 6.2831853; vec4 s = vec4(0.0); float j = hash(gl_FragCoord.xy); for (int i = 0; i < 20; i++) { float b = ((float(i) + j) / 20.0 - 0.5) * v * 0.7 * sign(turns); s += progress < 0.5 ? before(turn(uv, e * t + b, 1.0)) : after(turn(uv, (e - 1.0) * t + b, 1.0)); } return s / 20.0; }`,
  },
  {
    id: 'iris',
    label: 'Iris',
    properties: { softness: n(0.02, 0, 0.5), close: false },
    glsl: `${EASE}vec4 transition(vec2 uv) { vec2 r = vec2(resolution.x / resolution.y, 1.0); float full = length(r * 0.5), d = length((uv - 0.5) * r) / full, e = ease(progress), s = softness + 0.002; if (close > 0.5) { float k = smoothstep((1.0 - e) * (1.0 + s) - s, (1.0 - e) * (1.0 + s), d); return mix(before(uv), after(uv), k); } return mix(after(uv), before(uv), smoothstep(e * (1.0 + s) - s, e * (1.0 + s), d)); }`,
  },
  {
    id: 'clock',
    label: 'Clock wipe',
    properties: { softness: n(0.01, 0, 0.3) },
    glsl: 'vec2 d = (uv - 0.5) * vec2(resolution.x / resolution.y, 1.0); float a = fract(atan(d.x, -d.y) / 6.2831853 + 1.0), s = softness + 0.001; return mix(after(uv), before(uv), smoothstep(progress * (1.0 + s) - s, progress * (1.0 + s), a));',
  },
  {
    id: 'gradient-wipe',
    label: 'Soft wipe',
    properties: { angle: n(0, -180, 180), softness: n(0.3, 0, 1) },
    glsl: 'vec2 d = vec2(cos(radians(angle)), sin(radians(angle))); float r = 0.5 * (abs(d.x) + abs(d.y)), x = (dot(uv - 0.5, d) / r + 1.0) * 0.5, s = softness + 0.001; return mix(after(uv), before(uv), smoothstep(progress * (1.0 + s) - s, progress * (1.0 + s), x));',
  },
  {
    id: 'luma-fade',
    label: 'Luma fade',
    properties: { softness: n(0.25, 0, 1), darkFirst: false },
    glsl: `${LUMA}vec4 transition(vec2 uv) { vec4 a = before(uv), b = after(uv); float l = luma(a.rgb), s = softness + 0.001; if (darkFirst < 0.5) l = 1.0 - l; return mix(b, a, smoothstep(progress * (1.0 + s) - s, progress * (1.0 + s), l)); }`,
  },
  {
    id: 'dissolve-noise',
    label: 'Dissolve in clouds',
    properties: { scale: n(6, 1, 60), softness: n(0.15, 0, 1) },
    glsl: `${HASH}vec4 transition(vec2 uv) { vec2 p = uv * scale * vec2(resolution.x / resolution.y, 1.0); float v = clamp((noise(p) * 0.6 + noise(p * 2.3 + 5.0) * 0.28 + noise(p * 5.1 + 9.0) * 0.12 - 0.12) / 0.76, 0.0, 1.0), s = softness + 0.001; return mix(after(uv), before(uv), smoothstep(progress * (1.0 + s) - s, progress * (1.0 + s), v)); }`,
  },
  {
    id: 'film-burn',
    label: 'Film burn',
    properties: { color: { r: 1, g: 0.42, b: 0.1, a: 1 } },
    glsl: `${HASH}vec4 transition(vec2 uv) { float v = sin(progress * 3.14159265); float a = noise(vec2(uv.x * 2.2 + progress * 2.0, uv.y * 1.3)) * 0.7 + noise(uv * 5.0 + progress * 3.0) * 0.3; float b = clamp(v * 1.9 - (1.0 - a) * 0.9, 0.0, 1.0); vec4 c = mix(before(uv), after(uv), smoothstep(0.4, 0.6, progress)); vec3 l = mix(color.rgb, vec3(1.0, 0.95, 0.8), smoothstep(0.35, 1.0, b)); return vec4(1.0 - (1.0 - c.rgb) * (1.0 - l * smoothstep(0.0, 0.6, b)), max(c.a, b)); }`,
  },
  {
    id: 'flash',
    label: 'Flash',
    properties: { color: { r: 1, g: 1, b: 1, a: 1 } },
    glsl: 'float f = progress < 0.35 ? progress / 0.35 : 1.0 - (progress - 0.35) / 0.65; vec4 c = progress < 0.35 ? before(uv) : after(uv); return mix(c, vec4(color.rgb, 1.0), f * f);',
  },
  {
    id: 'glitch-cut',
    label: 'Glitch',
    properties: { amount: n(0.6, 0, 1) },
    glsl: `${HASH}vec4 pick(vec2 q, float k) { return k > 0.5 ? after(q) : before(q); }\nvec4 transition(vec2 uv) { float f = floor(progress * 14.0), v = sin(progress * 3.14159265) * amount; float row = floor(uv.y * (6.0 + 20.0 * hash(vec2(f, 3.0)))); float o = (hash(vec2(row, f)) - 0.5) * v * 0.35 * step(0.45, hash(vec2(row, f + 7.0))); float k = step(hash(vec2(row, f + 31.0)), progress); vec2 q = vec2(uv.x + o, uv.y); float s = v * 0.025; vec4 c = pick(q, k); return vec4(pick(q + vec2(s, 0.0), k).r, c.g, pick(q - vec2(s, 0.0), k).b, c.a); }`,
  },
  {
    id: 'pixels',
    label: 'Pixelate',
    properties: { size: n(60, 4, 200) },
    glsl: 'float s = max(1.0, size * (1.0 - abs(2.0 * progress - 1.0))); vec2 p = (floor(uv * resolution / s) + 0.5) * s / resolution; return mix(before(p), after(p), smoothstep(0.4, 0.6, progress));',
  },
  {
    id: 'ripple-cut',
    label: 'Ripple',
    properties: { amount: n(0.5, 0, 1) },
    glsl: 'vec2 d = uv - 0.5; float l = length(d * vec2(resolution.x / resolution.y, 1.0)), v = sin(progress * 3.14159265) * amount; vec2 q = uv + d / (l + 0.01) * sin(l * 40.0 - progress * 24.0) * 0.03 * v; return mix(before(q), after(q), smoothstep(0.2, 0.8, progress));',
  },
  {
    id: 'blinds',
    label: 'Blinds',
    properties: { count: n(12, 2, 60), vertical: false },
    glsl: `${EASE}vec4 transition(vec2 uv) { float x = fract((vertical > 0.5 ? uv.x : uv.y) * floor(count)); return mix(before(uv), after(uv), step(x, ease(progress) * 1.001)); }`,
  },
];
let registered = false;
/** Makes the effects and transitions of the library known. The engine calls this when it starts. */
export function registerLibrary(): void {
  if (registered) {
    return;
  }
  registered = true;
  for (const effect of [...CORE, ...EFFECTS]) {
    registerEffect(effect);
  }
  for (const transition of [...CORE_CUTS, ...TRANSITIONS]) {
    registerTransition(transition);
  }
}

/** Effects that are drawn by code of their own instead of a shader here. */
const DRAWN = [
  'adjustments',
  'glow',
  'green_screen',
  'pixelize',
  'half_tone',
  'posterize',
  'vignette',
  'tilt_shift',
  'tv_glitch',
  'shifter',
  'threshold',
  'mirror',
];
const BUILT = new Set([
  ...[...CORE, ...EFFECTS, ...LOOKS].map((e) => `effect/${e.id}`),
  ...DRAWN.map((id) => `effect/${id}`),
  ...[...CORE_CUTS, ...TRANSITIONS, ...CUTS.filter((t) => t.id !== 'fade')].map((t) => `transition/${t.id}`),
  'transition/cross-zoom',
]);
export const LIBRARY = {
  effects: [...CORE, ...classicEffects, ...EFFECTS].map(({ id, label, group }) => ({
    id,
    label,
    group: group!,
  })),
  transitions: [...CORE_CUTS, ...CUTS.filter((t) => !twins.has(`transition/${t.id}`)), ...TRANSITIONS].map(
    ({ id, label }) => ({ id, label }),
  ),
};
