/**
 * Every property a block can hold: its type, default, allowed values and whether it can be
 * keyframed. Accessors, serialization, the inspector and the agent all read this one table.
 */
import type { BlockType, Color, PropertyType, PropertyValue } from './types';

export interface PropertyDefinition {
  type: PropertyType;
  default: PropertyValue;
  values?: readonly string[];
  min?: number;
  max?: number;
  animatable?: boolean;
  /** What people see, when it isn't the name. */
  label?: string;
  /** The same for `values`. */
  labels?: Record<string, string>;
  step?: number;
  /** Kept in radians, shown in degrees. */
  angle?: boolean;
}
type Table = Record<string, PropertyDefinition>;

const bool = (d = false): PropertyDefinition => ({ type: 'Bool', default: d });
const num = (d: number, animatable = false, min?: number, max?: number): PropertyDefinition => ({
  type: 'Float',
  default: d,
  animatable,
  min,
  max,
});
const dbl = (d: number, min?: number): PropertyDefinition => ({ type: 'Double', default: d, min });
const int = (d: number, animatable = false, min?: number, max?: number): PropertyDefinition => ({
  type: 'Int',
  default: d,
  animatable,
  min,
  max,
});
const turn = (d = 0, animatable = true): PropertyDefinition => ({
  type: 'Float',
  default: d,
  animatable,
  angle: true,
});
const str = (d = ''): PropertyDefinition => ({ type: 'String', default: d });
const col = (r: number, g: number, b: number, a = 1): PropertyDefinition => ({
  type: 'Color',
  default: { r, g, b, a } satisfies Color,
  animatable: true,
});
const oneOf = (values: readonly string[], d = values[0]!): PropertyDefinition => ({
  type: 'Enum',
  default: d,
  values,
});
const struct = (d: PropertyValue): PropertyDefinition => ({ type: 'Struct', default: d });

export const BLEND_MODES = [
  'PassThrough',
  'Normal',
  'Darken',
  'Multiply',
  'ColorBurn',
  'LinearBurn',
  'DarkenColor',
  'Lighten',
  'Screen',
  'ColorDodge',
  'LinearDodge',
  'LightenColor',
  'Overlay',
  'SoftLight',
  'HardLight',
  'VividLight',
  'LinearLight',
  'PinLight',
  'HardMix',
  'Difference',
  'Exclusion',
  'Subtract',
  'Divide',
  'Hue',
  'Saturation',
  'Color',
  'Luminosity',
] as const;
export const EASINGS = [
  'Linear',
  'EaseIn',
  'EaseOut',
  'EaseInOut',
  'EaseInQuart',
  'EaseOutQuart',
  'EaseInOutQuart',
  'EaseInQuint',
  'EaseOutQuint',
  'EaseInOutQuint',
  'EaseInBack',
  'EaseOutBack',
  'EaseInOutBack',
  'EaseInSpring',
  'EaseOutSpring',
  'EaseInOutSpring',
] as const;
const DIRECTIONS = ['Right', 'Down', 'Left', 'Up'] as const;

const base: Table = {
  visible: bool(true),
  includedInExport: bool(true),
  transformLocked: bool(),
  selectionEnabled: bool(true),
  alwaysOnTop: bool(),
  alwaysOnBottom: bool(),
  'placeholder/enabled': bool(),
  'placeholder/behavior': bool(),
  'placeholder/overlay': bool(true),
  'placeholder/button': bool(true),
};
const transform: Table = {
  'position/x': num(0, true),
  'position/x/mode': oneOf(['Absolute', 'Percent', 'Auto']),
  'position/y': num(0, true),
  'position/y/mode': oneOf(['Absolute', 'Percent', 'Auto']),
  width: num(100, true, 0),
  'motionBlur/enabled': bool(),
  'motionBlur/shutter': num(180, true, 0, 720),
  'width/mode': oneOf(['Absolute', 'Percent', 'Auto']),
  height: num(100, true, 0),
  'height/mode': oneOf(['Absolute', 'Percent', 'Auto']),
  rotation: num(0, true),
  'flip/horizontal': bool(),
  'flip/vertical': bool(),
  'transform/anchor/x': num(0.5, true),
  'transform/anchor/y': num(0.5, true),
  'transform/scale/x': num(1, true),
  'transform/scale/y': num(1, true),
  'transform/skew': num(0, true),
  /** Which way the slant goes. */
  'transform/skewAxis': turn(),
  /** In front of the picture plane, or behind it when below zero. Counts when the page has a camera set up. */
  'transform/z': num(0, true),
  /** Turned to face along its path of movement. */
  'transform/autoOrient': bool(),
  /** Seen from behind when it has turned away. */
  'transform/backfaceVisible': bool(true),
  'tilt/x': num(0, true),
  'tilt/y': num(0, true),
  'tilt/distance': num(2, true, 0.6, 10),
  'pin/enabled': bool(),
  ...Object.fromEntries(
    ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].flatMap((c) =>
      ['x', 'y'].map((k) => [`pin/${c}/${k}`, num(0, true)]),
    ),
  ),
};
const appearance: Table = {
  opacity: num(1, true, 0, 1),
  'blend/mode': oneOf(BLEND_MODES, 'Normal'),
  clipped: bool(),
  'blur/enabled': bool(true),
};
const stroke: Table = {
  'stroke/enabled': bool(),
  'stroke/color': col(0, 0, 0),
  'stroke/width': num(4, true, 0),
  'stroke/style': oneOf(['Solid', 'Dashed', 'DashedRound', 'Dotted', 'LongDashed', 'LongDashedRound']),
  'stroke/position': oneOf(['Center', 'Inner', 'Outer']),
  'stroke/cornerGeometry': oneOf(['Miter', 'Round', 'Bevel']),
  'stroke/miterLimit': num(35, false, 0, 1000),
  /** Drawn and empty lengths, in pixels. Empty: whatever `stroke/style` says. */
  'stroke/dashArray': struct([]),
  'stroke/dashOffset': num(0, true),
  'stroke/startCap': oneOf(['Butt', 'Round', 'Square']),
  'stroke/endCap': oneOf(['Butt', 'Round', 'Square']),
  'stroke/dashStartCap': oneOf(['Butt', 'Round', 'Square']),
  'stroke/dashEndCap': oneOf(['Butt', 'Round', 'Square']),
};
const shadow: Table = {
  'dropShadow/enabled': bool(),
  'dropShadow/color': col(0, 0, 0, 0.5),
  'dropShadow/offset/x': num(8, true),
  'dropShadow/offset/y': num(8, true),
  'dropShadow/blurRadius/x': num(16, true, 0),
  'dropShadow/blurRadius/y': num(16, true, 0),
  /** Grown before it is blurred. */
  'dropShadow/spread': num(0, true, -500, 500),
  'dropShadow/noise': num(0, true, 0, 1),
  /** Not under the clip itself, for see-through clips. */
  'dropShadow/clip': bool(),
};
const filled: Table = {
  'fill/enabled': bool(true),
  'contentFill/mode': oneOf(['Crop', 'Cover', 'Contain'], 'Cover'),
  'contentFill/horizontalAlignment': oneOf(['Left', 'Center', 'Right'], 'Center'),
  'contentFill/verticalAlignment': oneOf(['Top', 'Center', 'Bottom'], 'Center'),
  'crop/scaleX': num(1, true),
  'crop/scaleY': num(1, true),
  'crop/rotation': num(0, true),
  'crop/scaleRatio': num(1, true),
  'crop/translationX': num(0, true),
  'crop/translationY': num(0, true),
};
const timing: Table = {
  'playback/timeOffset': dbl(0, 0),
  'playback/duration': dbl(5, 0),
  /** On a block: its end is the end of the page. On the page: one of its blocks says so. */
  'playback/durationSource': bool(),
};
/** Mixing, the same on a clip, a track and the whole page. Levels in dB, times in seconds. */
const SOUND: Table = {
  'sound/gain': num(0, false, -24, 24),
  'sound/pan': num(0, false, -1, 1),
  'sound/eq/enabled': bool(),
  'sound/eq/lowCut': num(20, false, 20, 1000),
  'sound/eq/low/frequency': num(120, false, 30, 500),
  'sound/eq/low/gain': num(0, false, -18, 18),
  'sound/eq/lowMid/frequency': num(400, false, 80, 2000),
  'sound/eq/lowMid/gain': num(0, false, -18, 18),
  'sound/eq/lowMid/q': num(1, false, 0.2, 10),
  'sound/eq/highMid/frequency': num(3000, false, 500, 10000),
  'sound/eq/highMid/gain': num(0, false, -18, 18),
  'sound/eq/highMid/q': num(1, false, 0.2, 10),
  'sound/eq/high/frequency': num(8000, false, 1500, 16000),
  'sound/eq/high/gain': num(0, false, -18, 18),
  'sound/eq/highCut': num(20000, false, 1000, 20000),
  'sound/compressor/enabled': bool(),
  'sound/compressor/threshold': num(-24, false, -60, 0),
  'sound/compressor/ratio': num(3, false, 1, 20),
  'sound/compressor/attack': num(0.01, false, 0, 1),
  'sound/compressor/release': num(0.2, false, 0.01, 1),
  'sound/compressor/makeup': num(0, false, 0, 24),
};
const media: Table = {
  ...SOUND,
  'duck/mode': oneOf(['Auto', 'Duck', 'Lead', 'Off']),
  'duck/amount': num(0, false, 0, 40),
  'playback/trimOffset': dbl(0, 0),
  'playback/trimLength': dbl(0, 0),
  'playback/looping': bool(),
  'playback/muted': bool(),
  'playback/volume': num(1, true, 0, 1),
  'playback/speed': num(1, true, 0, 10),
  'playback/reversed': bool(),
  'playback/keepPitch': bool(),
  'playback/fadeIn/duration': dbl(0, 0),
  'playback/fadeIn/easing': oneOf(EASINGS),
  'playback/fadeOut/easing': oneOf(EASINGS),
  'playback/fadeOut/duration': dbl(0, 0),
};
const animation: Table = {
  'playback/duration': dbl(0.6, 0),
  animationEasing: oneOf(EASINGS, 'EaseOut'),
};
const loop: Table = { 'playback/duration': dbl(2, 0.05), animationEasing: oneOf(EASINGS, 'Linear') };

/** Primary and secondary color correction. Every number can be keyframed. */
const wheel = (n: string): Table =>
  Object.fromEntries(['x', 'y', 'level'].map((k) => [`effect/color/${n}/${k}`, num(0, true, -1, 1)]));
const each = (names: string, d = 0, min = -1, max = 1): Table =>
  Object.fromEntries(names.split(' ').map((n) => [`effect/color/${n}`, num(d, true, min, max)]));
const LINE = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];
const FLAT: { x: number; y: number }[] = [];
const GRADE: Table = {
  'effect/enabled': bool(true),
  'effect/color/amount': num(1, true, 0, 1),
  ...each('temperature tint'),
  'effect/color/exposure': num(0, true, -5, 5),
  ...each('contrast highlights shadows whites blacks saturation vibrance hue'),
  ...wheel('lift'),
  ...wheel('gamma'),
  ...wheel('gain'),
  ...wheel('offset'),
  ...Object.fromEntries(
    ['master', 'red', 'green', 'blue'].map((n) => [`effect/color/curve/${n}`, struct(LINE)]),
  ),
  ...Object.fromEntries(
    ['hueHue', 'hueSaturation', 'hueLuma'].map((n) => [`effect/color/curve/${n}`, struct(FLAT)]),
  ),
  'effect/color/key/enabled': bool(),
  'effect/color/key/show': bool(),
  'effect/color/key/invert': bool(),
  'effect/color/key/hue': num(0, true, 0, 1),
  'effect/color/key/hueWidth': num(0.12, true, 0, 1),
  'effect/color/key/saturationMin': num(0.15, true, 0, 1),
  'effect/color/key/saturationMax': num(1, true, 0, 1),
  'effect/color/key/lumaMin': num(0, true, 0, 1),
  'effect/color/key/lumaMax': num(1, true, 0, 1),
  'effect/color/key/softness': num(0.15, true, 0, 1),
  ...each('key/shiftHue key/saturation key/exposure key/temperature key/tint'),
  'effect/color/lut/fileURI': str(''),
  'effect/color/lut/intensity': num(1, true, 0, 1),
  'effect/color/lut/when': oneOf(['Last', 'First']),
};

/** What happens to each letter, word or line: where it is moved from and in what order they go. Distances are in letter heights. */
function LETTERS(type: string, d: { y: number; opacity: number }, live = false): Table {
  const at = (k: string): string => `${type}/${k}`;
  return {
    [at('unit')]: oneOf(['Character', 'Word', 'Line']),
    [at('order')]: oneOf(['Forward', 'Backward', 'Center', 'Edges', 'Random']),
    ...(live ? {} : { [at('overlap')]: num(0.8, false, 0, 1) }),
    [at('x')]: num(0, live),
    [at('y')]: num(d.y, live),
    [at('scale')]: num(1, live, 0, 10),
    [at('rotation')]: num(0, live),
    [at('opacity')]: num(d.opacity, live, 0, 1),
    [at('blur')]: num(0, live, 0, 2),
    [at('spread')]: num(0, live, -2, 5),
  };
}
/** Looks at a page from a distance: clips with a `transform/z` come nearer or go farther, and out of focus. */
const CAMERA: Table = {
  'camera/offset/x': num(0, true),
  'camera/offset/y': num(0, true),
  'camera/z': num(0, true),
  'camera/zoom': num(1, true, 0.01, 100),
  'camera/rotation': turn(),
  /** How far away it stands, in pixels: near makes depth stronger. */
  'camera/perspective': num(1000, true, 1, 100000),
  'camera/aperture': num(0, true, 0, 200),
  'camera/focusZ': num(0, true),
  'camera/sortByDepth': bool(),
};
export const TYPES: Record<string, Table> = {
  scene: {
    'scene/mode': oneOf(['Video', 'Design']),
    'scene/frameRate': num(30, false, 1, 120),
    'scene/designUnit': oneOf(['Pixel', 'Millimeter', 'Inch']),
    'scene/pageDimensions/width': num(1920),
    'scene/pageDimensions/height': num(1080),
    /** What sizes of letters are counted in. A point is `scene/dpi` / 72 pixels. */
    'scene/fontSizeUnit': oneOf(['Pixel', 'Point']),
    'scene/dpi': num(300, false, 1, 2400),
    'scene/angleUnit': oneOf(['Radian', 'Degree']),
  },
  page: {
    ...base,
    ...timing,
    ...CAMERA,
    /** The moment a still of the page shows. */
    'playback/coverTime': dbl(0, 0),
    'playback/coverTimeEnabled': bool(),
    'playback/duration': dbl(0, 0),
    width: num(1920),
    height: num(1080),
    'fill/enabled': bool(true),
    clipped: bool(true),
    'playback/looping': bool(),
    'playback/muted': bool(),
    'playback/volume': num(1, false, 0, 1),
    ...SOUND,
    'duck/enabled': bool(true),
  },
  track: {
    ...base,
    ...timing,
    ...SOUND,
    'playback/volume': num(1, false, 0, 1),
    'playback/solo': bool(),
    'track/role': oneOf(['Auto', 'Dialogue', 'Music', 'Effects', 'Ambience']),
    'duck/enabled': bool(true),
    'duck/amount': num(0, false, 0, 40),
    'duck/threshold': num(-50, false, -60, 0),
    'duck/attack': num(0.12, false, 0, 2),
    'duck/hold': num(0.15, false, 0, 3),
    'duck/release': num(0.4, false, 0, 5),
    'duck/lookahead': num(0.12, false, 0, 1),
    'playback/muted': bool(),
    'track/automaticallyManageBlockOffsets': bool(true),
    'track/kind': oneOf(['Auto', 'Video', 'Audio']),
  },
  graphic: { ...base, ...transform, ...appearance, ...stroke, ...shadow, ...filled, ...timing },
  text: {
    ...base,
    ...transform,
    ...appearance,
    ...stroke,
    ...shadow,
    ...timing,
    'fill/enabled': bool(true),
    'width/mode': oneOf(['Absolute', 'Percent', 'Auto'], 'Auto'),
    'height/mode': oneOf(['Absolute', 'Percent', 'Auto'], 'Auto'),
    'text/text': str(''),
    'text/fontSize': num(96, true, 1),
    'text/typeface': struct({ name: 'Inter, Helvetica Neue, Arial, sans-serif', fonts: [] }),
    'text/fontFileUri': str(''),
    'text/fontWeight': oneOf(
      ['normal', 'bold', 'thin', 'extraLight', 'light', 'medium', 'semiBold', 'extraBold', 'heavy'],
      'bold',
    ),
    'text/fontStyle': oneOf(['normal', 'italic']),
    'text/horizontalAlignment': oneOf(['Left', 'Center', 'Right', 'Auto', 'Justify']),
    'text/verticalAlignment': oneOf(['Top', 'Center', 'Bottom']),
    'text/letterSpacing': num(0, true),
    'text/lineHeight': num(1.15, true, 0.1),
    /** Smaller letters when the words don't fit their box; `text/fontSize` is the largest they get. */
    'text/automaticFontSizeEnabled': bool(),
    'text/case': oneOf(['Normal', 'Uppercase', 'Lowercase', 'Titlecase']),
    'text/underline': bool(),
    'text/strikethrough': bool(),
    'text/overline': bool(),
    'text/runs': struct([]),
    'text/lists': struct([]),
    'text/timings': struct([]),
    'text/highlight/mode': oneOf(['None', 'Word', 'Spoken', 'Reveal']),
    'text/highlight/color': col(1, 0.85, 0.24),
    'text/highlight/scale': num(1, true, 0.5, 3),
    'text/highlight/box': bool(),
    'text/highlight/boxColor': col(1, 0.33, 0.44),
    'text/highlight/boxRadius': num(0.18, true, 0, 1),
    /** A line for the letters to stand on, as an SVG path in the block's own pixels. Empty: they stand on straight lines. */
    'text/path': str(''),
    /** Along the path, as part of its length. */
    'text/pathOffset': num(0, true, -1, 1),
    /** On the other side of the path, running the other way. */
    'text/pathFlipped': bool(),
    'text/warpStyle': oneOf([
      'None',
      'Arc',
      'ArcLower',
      'ArcUpper',
      'Arch',
      'Bulge',
      'ShellLower',
      'ShellUpper',
      'Flag',
      'Wave',
      'Fish',
      'Rise',
      'Fisheye',
      'Inflate',
      'Squeeze',
      'Twist',
    ]),
    'text/warpBend': num(0.5, true, -1, 1),
    'text/warpHorizontalDistortion': num(0, true, -1, 1),
    'text/warpVerticalDistortion': num(0, true, -1, 1),
    /** Extra room after a line break that was typed, in pixels. */
    'text/paragraphSpacing': num(0, true),
    'text/minAutomaticFontSize': num(-1),
    'text/maxAutomaticFontSize': num(-1),
    /** Lines that don't fit the box are left out. */
    'text/clipLinesOutsideOfFrame': bool(),
    /** The last line that fits ends in dots. */
    'text/ellipsizeOverflow': bool(),
    'text/wrapStyle': oneOf(['Auto', 'Balance', 'Pretty']),
    'text/languageTag': str(''),
    'text/superscriptFontScale': num(0.583, false, 0.1, 2),
    'text/superscriptVerticalShift': num(0.333, false, -2, 2),
    'text/subscriptFontScale': num(0.583, false, 0.1, 2),
    'text/subscriptVerticalShift': num(0.333, false, -2, 2),
    'text/useKerning': bool(true),
    'text/useLigatures': bool(true),
    'text/useDiscretionaryLigatures': bool(),
    'text/useContextualLigatures': bool(true),
    'text/useContextualAlternates': bool(true),
    'backgroundColor/enabled': bool(),
    'backgroundColor/color': col(0, 0, 0, 0.6),
    'backgroundColor/paddingLeft': num(16, true),
    'backgroundColor/paddingRight': num(16, true),
    'backgroundColor/paddingTop': num(8, true),
    'backgroundColor/paddingBottom': num(8, true),
    'backgroundColor/cornerRadius': num(0, true),
  },
  adjustment: { ...base, opacity: num(1, true, 0, 1), 'blur/enabled': bool(true), ...timing },
  audio: {
    ...base,
    ...timing,
    ...media,
    'audio/fileURI': str(''),
    'audio/totalDuration': dbl(0),
    /** Which soundtrack of the file. -1 is its main one. */
    'audio/trackIndex': int(-1),
  },
  group: {
    ...base,
    ...transform,
    ...appearance,
    ...timing,
    'playback/duration': dbl(0, 0),
    'group/trimOffset': dbl(0),
  },

  'fill/color': { 'fill/color/value': col(0.42, 0.45, 0.95) },
  'fill/gradient/linear': {
    'fill/gradient/colors': struct([
      { color: { r: 0.42, g: 0.35, b: 0.95, a: 1 }, stop: 0 },
      { color: { r: 0.95, g: 0.45, b: 0.6, a: 1 }, stop: 1 },
    ]),
    'fill/gradient/linear/startPointX': num(0, true),
    'fill/gradient/linear/startPointY': num(0, true),
    'fill/gradient/linear/endPointX': num(1, true),
    'fill/gradient/linear/endPointY': num(1, true),
  },
  'fill/gradient/radial': {
    'fill/gradient/colors': struct([
      { color: { r: 1, g: 1, b: 1, a: 1 }, stop: 0 },
      { color: { r: 0.42, g: 0.35, b: 0.95, a: 1 }, stop: 1 },
    ]),
    'fill/gradient/radial/centerPointX': num(0.5, true),
    'fill/gradient/radial/centerPointY': num(0.5, true),
    'fill/gradient/radial/radius': num(0.5, true, 0),
  },
  'fill/gradient/conical': {
    'fill/gradient/colors': struct([
      { color: { r: 1, g: 1, b: 1, a: 1 }, stop: 0 },
      { color: { r: 0.42, g: 0.35, b: 0.95, a: 1 }, stop: 1 },
    ]),
    'fill/gradient/conical/centerPointX': num(0.5, true),
    'fill/gradient/conical/centerPointY': num(0.5, true),
    'fill/gradient/conical/angle': turn(),
    'fill/gradient/conical/spread': num(1, true, 0, 1),
  },
  'fill/stripe': {
    'fill/stripe/color': col(0.42, 0.45, 0.95),
    'fill/stripe/width': num(16, true, 0.5, 1000),
    'fill/stripe/gap': num(16, true, 0, 1000),
    'fill/stripe/angle': turn(0.7853981634),
  },
  'fill/pixelStream': {
    'fill/pixelStream/orientation': oneOf([
      'Up',
      'Down',
      'Left',
      'Right',
      'UpMirrored',
      'DownMirrored',
      'LeftMirrored',
      'RightMirrored',
    ]),
  },
  'fill/lottie': {
    'fill/lottie/fileURI': str(''),
    'fill/lottie/width': int(0),
    'fill/lottie/height': int(0),
    'fill/lottie/duration': dbl(0, 0),
    'fill/lottie/speed': num(1, true, 0, 10),
    'fill/lottie/looping': bool(true),
  },
  'fill/image': {
    'fill/image/imageFileURI': str(''),
    'fill/image/sourceSet': struct([]),
    /** Shown while the picture itself loads. */
    'fill/image/previewFileURI': str(''),
    'fill/image/tileMode': oneOf(['None', 'Repeat', 'Mirror']),
    'fill/image/tileWidth': num(100, true, 1),
    'fill/image/tileHeight': num(100, true, 1),
    'fill/image/tileOffsetX': num(0, true),
    'fill/image/tileOffsetY': num(0, true),
  },
  'fill/video': {
    ...media,
    'fill/video/fileURI': str(''),
    'fill/video/sourceSet': struct([]),
    'fill/video/totalDuration': dbl(0),
    'fill/video/width': int(0),
    'fill/video/height': int(0),
  },

  'shape/rect': {
    'shape/rect/cornerRadiusTL': num(0, true, 0),
    'shape/rect/cornerRadiusTR': num(0, true, 0),
    'shape/rect/cornerRadiusBL': num(0, true, 0),
    'shape/rect/cornerRadiusBR': num(0, true, 0),
  },
  'shape/ellipse': {},
  'shape/line': {},
  'shape/polygon': {
    'shape/polygon/sides': int(5, false, 3, 64),
    'shape/polygon/cornerRadius': num(0, true, 0),
  },
  'shape/star': {
    'shape/star/points': int(5, false, 3, 64),
    'shape/star/innerDiameter': num(0.45, true, 0, 1),
    'shape/star/cornerRadius': num(0, true, 0),
  },
  'shape/vector_path': {
    'shape/vector_path/path': str('M 0 0 L 100 0 L 100 100 L 0 100 Z'),
    'shape/vector_path/width': num(100),
    'shape/vector_path/height': num(100),
    'shape/vector_path/cornerRadius': num(0, true, 0),
    'shape/vector_path/fillRule': oneOf(['NonZero', 'EvenOdd']),
  },
  /** Several shapes as one, which stay shapes: see `combine` with `editable`. */
  'shape/compound': {
    'shape/compound/mode': oneOf(['Merge', 'Add', 'Subtract', 'Intersect', 'Exclude']),
    'shape/compound/fillRule': oneOf(['NonZero', 'EvenOdd']),
    'shape/compound/width': num(100),
    'shape/compound/height': num(100),
  },

  'modifier/trim': {
    'modifier/trim/start': num(0, true, 0, 1),
    'modifier/trim/end': num(1, true, 0, 1),
    'modifier/trim/offset': num(0, true),
    'modifier/trim/mode': oneOf(['Simultaneous', 'Individual']),
  },
  'modifier/offset': {
    'modifier/offset/amount': num(0, true, -500, 500),
    'modifier/offset/join': oneOf(['Miter', 'Bevel', 'Round']),
    'modifier/offset/miterLimit': num(4, false, 1, 100),
  },
  'modifier/round_corners': { 'modifier/round_corners/radius': num(0, true, 0, 1000) },
  'modifier/pucker_bloat': {
    /** Below zero the sides pull in, above it they swell, all the way at 1. */
    'modifier/pucker_bloat/amount': num(0, true, -1, 1),
  },
  'modifier/twist': {
    'modifier/twist/angle': turn(),
    'modifier/twist/centerX': num(0, true),
    'modifier/twist/centerY': num(0, true),
  },
  'modifier/zigzag': {
    'modifier/zigzag/size': num(0, true, -500, 500),
    'modifier/zigzag/ridges': num(5, true, 0, 50),
    'modifier/zigzag/pointType': oneOf(['Corner', 'Smooth']),
  },
  'modifier/repeater': {
    'modifier/repeater/copies': int(3, true, 1, 100),
    'modifier/repeater/offset': num(0, true),
    'modifier/repeater/positionX': num(100, true),
    'modifier/repeater/positionY': num(0, true),
    'modifier/repeater/rotation': num(0, true),
    'modifier/repeater/scaleX': num(1, true),
    'modifier/repeater/scaleY': num(1, true),
    'modifier/repeater/anchorX': num(0, true),
    'modifier/repeater/anchorY': num(0, true),
    /** Whether each copy lies under the one before or over it. */
    'modifier/repeater/composite': oneOf(['Below', 'Above']),
    'modifier/repeater/startOpacity': num(1, true, 0, 1),
    'modifier/repeater/endOpacity': num(1, true, 0, 1),
  },

  'modifier/text': {
    'modifier/text/start': num(0, true, 0, 1),
    'modifier/text/end': num(1, true, 0, 1),
    'modifier/text/offset': num(0, true, -1, 1),
    'modifier/text/softness': num(0.2, true, 0, 1),
    'modifier/text/amount': num(1, true, -1, 1),
    /** Distances in page units, not letter heights, and a height of its own for `scale`. */
    'modifier/text/absolute': bool(),
    'modifier/text/scaleY': num(1, true, 0, 10),
    /** Extra room between letters, in letter heights. */
    'modifier/text/tracking': num(0, true, -1000, 1000),
    'modifier/text/skew': num(0, true, -1.5, 1.5),
    'modifier/text/colorEnabled': bool(),
    'modifier/text/color': col(1, 0.85, 0.24),
    'modifier/text/strokeEnabled': bool(),
    'modifier/text/strokeColor': col(0, 0, 0),
    'modifier/text/strokeWidth': num(4, true, 0, 200),
    /** How the strength runs across the range. */
    'modifier/text/shape': oneOf(['Even', 'RampUp', 'RampDown', 'Triangle', 'Round', 'Smooth']),
    /** Only words that are, were or will be spoken, by `text/timings`. */
    'modifier/text/spoken': oneOf(['Any', 'Now', 'Past', 'Next']),
    ...LETTERS('modifier/text', { y: 0, opacity: 0 }, true),
  },

  'modifier/mask': {
    'modifier/mask/enabled': bool(true),
    'modifier/mask/mode': oneOf(['Add', 'Subtract', 'Intersect', 'Lighten', 'Darken', 'Difference']),
    /** Grown by so many pixels, or shrunk. */
    'modifier/mask/expansion': num(0, true, -1000, 1000),
    'modifier/mask/inverted': bool(),
    'modifier/mask/path': { ...struct([]), animatable: true },
    /** A painted mask in place of a path: a picture over the layer's whole box that shows it where it is opaque. */
    'modifier/mask/imageFileURI': str(''),
    'modifier/mask/feather': num(0, true, 0, 1000),
    'modifier/mask/opacity': num(1, true, 0, 1),
    'modifier/mask/x': num(0, true),
    'modifier/mask/y': num(0, true),
    'modifier/mask/scaleX': num(1, true, 0, 20),
    'modifier/mask/scaleY': num(1, true, 0, 20),
    'modifier/mask/rotation': num(0, true),
  },

  'blur/uniform': {
    'blur/uniform/intensity': num(0.3, true, 0, 1),
    /** `Fill` softens what is inside and keeps the edge. `Block` softens the clip as a whole. */
    'blur/uniform/mode': oneOf(['Block', 'Fill']),
  },
  'blur/linear': {
    'blur/linear/blurRadius': num(30, true, 0, 500),
    'blur/linear/x1': num(0, true),
    'blur/linear/y1': num(0.5, true),
    'blur/linear/x2': num(1, true),
    'blur/linear/y2': num(0.5, true),
  },
  'blur/mirrored': {
    'blur/mirrored/blurRadius': num(30, true, 0, 500),
    'blur/mirrored/size': num(75, true, 0, 4000),
    'blur/mirrored/gradientSize': num(50, true, 0, 4000),
    'blur/mirrored/x1': num(0, true),
    'blur/mirrored/y1': num(0.5, true),
    'blur/mirrored/x2': num(1, true),
    'blur/mirrored/y2': num(0.5, true),
  },
  'blur/radial': {
    'blur/radial/blurRadius': num(30, true, 0, 500),
    'blur/radial/radius': num(75, true, 0, 4000),
    'blur/radial/gradientRadius': num(50, true, 0, 4000),
    'blur/radial/x': num(0.5, true),
    'blur/radial/y': num(0.5, true),
  },

  'effect/color': GRADE,
  'effect/adjustments': {
    'effect/enabled': bool(true),
    'effect/adjustments/brightness': num(0, true, -1, 1),
    'effect/adjustments/contrast': num(0, true, -1, 1),
    'effect/adjustments/saturation': num(0, true, -1, 1),
    'effect/adjustments/exposure': num(0, true, -1, 1),
    'effect/adjustments/gamma': num(0, true, -1, 1),
    ...Object.fromEntries(
      ['highlights', 'shadows', 'whites', 'blacks', 'clarity', 'sharpness', 'temperature'].map((k) => [
        `effect/adjustments/${k}`,
        num(0, true, -1, 1),
      ]),
    ),
  },
  'effect/glow': {
    'effect/enabled': bool(true),
    'effect/glow/size': num(0.3, true, 0, 1),
    'effect/glow/amount': num(0.6, true, 0, 1),
    'effect/glow/darkness': num(0.45, true, 0, 1),
  },
  'effect/green_screen': {
    'effect/enabled': bool(true),
    'effect/green_screen/fromColor': col(0, 1, 0),
    'effect/green_screen/colorMatch': num(0.4, true, 0, 1),
    'effect/green_screen/smoothness': num(0.1, true, 0, 1),
    'effect/green_screen/spill': num(0.1, true, 0, 1),
  },
  'effect/duotone_filter': {
    'effect/enabled': bool(true),
    'effect/duotone_filter/darkColor': col(0.12, 0.11, 0.29),
    'effect/duotone_filter/lightColor': col(0.96, 0.45, 0.71),
    'effect/duotone_filter/intensity': num(1, true, 0, 1),
  },
  'effect/pixelize': {
    'effect/enabled': bool(true),
    'effect/pixelize/horizontalPixelSize': int(12, true, 1, 500),
    /** 0: as wide as they are high. */
    'effect/pixelize/verticalPixelSize': int(0, true, 0, 500),
  },
  'effect/half_tone': {
    'effect/enabled': bool(true),
    'effect/half_tone/scale': num(0.3, true, 0, 1),
    'effect/half_tone/angle': num(0, true, -180, 180),
  },
  'effect/posterize': { 'effect/enabled': bool(true), 'effect/posterize/levels': int(4, true, 2, 12) },
  'effect/vignette': {
    'effect/enabled': bool(true),
    'effect/vignette/darkness': num(0.6, true, 0, 1),
    'effect/vignette/offset': num(0.5, true, 0, 1),
  },
  'effect/tilt_shift': {
    'effect/enabled': bool(true),
    'effect/tilt_shift/amount': num(0.4, true, 0, 1),
    'effect/tilt_shift/position': num(0.5, true, 0, 1),
  },
  'effect/tv_glitch': {
    'effect/enabled': bool(true),
    'effect/tv_glitch/distortion': num(0.5, true, 0, 1),
    'effect/tv_glitch/speed': num(0, true, 0, 10),
  },
  'effect/shifter': {
    'effect/enabled': bool(true),
    'effect/shifter/amount': num(0.3, true, 0, 1),
    'effect/shifter/angle': num(0, true, -180, 180),
  },
  'effect/threshold': { 'effect/enabled': bool(true), 'effect/threshold/level': num(0.5, true, 0, 1) },
  'effect/mirror': {
    'effect/enabled': bool(true),
    'effect/mirror/side': oneOf(['Left', 'Right', 'Top', 'Bottom']),
  },

  'animation/slide': {
    ...animation,
    'animation/slide/direction': num(0),
    'animation/slide/fade': bool(true),
  },
  'animation/pan': {
    ...animation,
    'animation/pan/direction': num(0),
    'animation/pan/distance': num(0.1, false, 0, 10),
    'animation/pan/fade': bool(true),
  },
  'animation/fade': { ...animation },
  'animation/blur': {
    ...animation,
    'animation/blur/intensity': num(1, false, 0, 1),
    'animation/blur/fade': bool(true),
  },
  'animation/zoom': { ...animation, 'animation/zoom/fade': bool(true) },
  'animation/pop': { ...animation, animationEasing: oneOf(EASINGS, 'EaseOutBack') },
  'animation/spin': {
    ...animation,
    'animation/spin/direction': oneOf(['Clockwise', 'CounterClockwise']),
    'animation/spin/intensity': num(0.5, false, 0, 1),
    'animation/spin/fade': bool(true),
  },
  'animation/wipe': { ...animation, 'animation/wipe/direction': oneOf(DIRECTIONS) },
  'animation/grow': {
    ...animation,
    'animation/grow/direction': oneOf([
      'All',
      'Horizontal',
      'Vertical',
      'TopLeft',
      'TopRight',
      'BottomLeft',
      'BottomRight',
    ]),
    'animation/grow/scaleFactor': num(0, false, 0, 5),
  },
  'animation/baseline': {
    ...animation,
    'animation/baseline/direction': oneOf(['Up', 'Right', 'Down', 'Left']),
  },
  'animation/crop_zoom': {
    ...animation,
    'animation/crop_zoom/scale': num(1.25, false, 0.1, 5),
    'animation/crop_zoom/fade': bool(true),
  },
  'animation/ken_burns': {
    ...animation,
    'playback/duration': dbl(5, 0),
    animationEasing: oneOf(EASINGS, 'Linear'),
    'animation/ken_burns/direction': oneOf(['Right', 'Down', 'Left', 'Up']),
    'animation/ken_burns/travelDistanceRatio': num(1, false, 0, 1),
    'animation/ken_burns/zoomIntensity': num(0.5, false, 0, 1),
    'animation/ken_burns/fade': bool(),
  },
  'animation/block_swipe_text': {
    ...animation,
    'animation/block_swipe_text/direction': oneOf(['Right', 'Down', 'Left', 'Up']),
    'animation/block_swipe_text/useTextColor': bool(true),
    'animation/block_swipe_text/blockColor': { ...col(0, 0, 0), animatable: false },
  },
  'animation/merge_text': {
    ...animation,
    'animation/merge_text/direction': oneOf(['Left', 'Right']),
    'animation/merge_text/intensity': num(0.5, false, 0, 1),
  },
  'animation/spread_text': {
    ...animation,
    'animation/spread_text/intensity': num(0.5, false, 0, 1),
    'animation/spread_text/fade': bool(true),
  },
  'animation/blur_loop': { ...loop, 'animation/blur_loop/intensity': num(0.5, false, 0, 1) },
  'animation/squeeze_loop': { ...loop },
  'animation/typewriter_text': {
    ...animation,
    /** Words come in when they are spoken, by `text/timings`. */
    textAnimationFollowTextTimings: bool(),
    'playback/duration': dbl(1.2, 0),
    animationEasing: oneOf(EASINGS, 'Linear'),
    'animation/typewriter_text/writingStyle': oneOf(['Character', 'Word']),
  },
  'animation/letters_text': {
    ...animation,
    textAnimationFollowTextTimings: bool(),
    'playback/duration': dbl(1.2, 0),
    ...LETTERS('animation/letters_text', { y: 0.6, opacity: 0 }),
  },
  'animation/letters_text_loop': {
    ...loop,
    ...LETTERS('animation/letters_text_loop', { y: -0.18, opacity: 1 }),
  },
  'animation/spin_loop': {
    ...loop,
    'animation/spin_loop/direction': oneOf(['Clockwise', 'CounterClockwise']),
  },
  'animation/fade_loop': { ...loop },
  'animation/pulsating_loop': { ...loop, 'animation/pulsating_loop/intensity': num(0.4, false, 0, 1) },
  'animation/breathing_loop': { ...loop, 'animation/breathing_loop/intensity': num(0.3, false, 0, 1) },
  'animation/sway_loop': { ...loop, 'animation/sway_loop/intensity': num(0.4, false, 0, 1) },
  'animation/jump_loop': {
    ...loop,
    'animation/jump_loop/intensity': num(0.4, false, 0, 1),
    'animation/jump_loop/direction': oneOf(['Up', 'Right', 'Down', 'Left']),
  },

  'transition/cross-fade': { 'transition/easing': oneOf(EASINGS), 'playback/duration': dbl(0.5, 0) },
  'transition/fade-to-black': { 'transition/easing': oneOf(EASINGS), 'playback/duration': dbl(0.8, 0) },
  'transition/fade-to-white': { 'transition/easing': oneOf(EASINGS), 'playback/duration': dbl(0.8, 0) },
  'transition/push': {
    'transition/easing': oneOf(EASINGS, 'EaseInOut'),
    'playback/duration': dbl(0.6, 0),
    'transition/push/direction': oneOf(DIRECTIONS, 'Left'),
  },
  'transition/slide': {
    'transition/easing': oneOf(EASINGS, 'EaseInOut'),
    'playback/duration': dbl(0.6, 0),
    'transition/slide/direction': oneOf(DIRECTIONS, 'Left'),
  },
  'transition/wipe': {
    'transition/easing': oneOf(EASINGS, 'EaseInOut'),
    'playback/duration': dbl(0.6, 0),
    'transition/wipe/direction': oneOf(DIRECTIONS),
  },
  'transition/cross-zoom': {
    'transition/easing': oneOf(EASINGS, 'EaseInOut'),
    'playback/duration': dbl(0.6, 0),
    'transition/cross-zoom/zoom': num(0.4, false, 0, 2),
  },
};

for (const [t, table] of Object.entries(TYPES)) {
  if (t.startsWith('shape/')) {
    Object.assign(
      table,
      /* Its place in a shape made of several. */ {
        'shape/position/x': num(0, true),
        'shape/position/y': num(0, true),
        'shape/width': num(100, true, 0),
        'shape/height': num(100, true, 0),
        'shape/anchor/x': num(0, true),
        'shape/anchor/y': num(0, true),
        'shape/rotation': turn(),
        'shape/scale/x': num(1, true),
        'shape/scale/y': num(1, true),
        'shape/skew': turn(),
        'shape/skewAxis': turn(),
      } satisfies Table,
    );
  }
}

export const PREFIX = '//ly.img.ubq/';
/** Accepts `graphic`, `//…/graphic` and, given a family, `rect` or `shape/rect`. */
export function shortType(type: string, family = ''): string {
  const t = type.startsWith(PREFIX) ? type.slice(PREFIX.length) : type;
  return family && !t.startsWith(`${family}/`) ? `${family}/${t}` : t;
}
export const isKnownType = (type: string): type is BlockType => type in TYPES;
/** Add a type at runtime, for plugins. */
export function registerType(type: string, properties: Table): void {
  TYPES[type] = properties;
  Object.assign(everywhere, properties);
}
export const propertiesOf = (type: string): Table => TYPES[type] ?? {};
export type { Table as PropertyTable };
const everywhere: Table = Object.assign({}, ...Object.values(TYPES));
export const definitionOf = (type: string, property: string): PropertyDefinition | undefined =>
  TYPES[type]?.[property];
export const anyDefinition = (property: string): PropertyDefinition | undefined => everywhere[property];
/** Types that work but aren't listed, because something else on the list does the same. */
export const twins = new Set<string>();
/** The types of a family anyone can pick. Shaders that belong to one project are listed by `edits.shaders`. */
export const typesOf = (family: string): string[] =>
  Object.keys(TYPES)
    .filter((t) => t.startsWith(`${family}/`) && !twins.has(t) && !/\/(shader-|custom[-_]shader$)/.test(t))
    .map((t) => t.slice(family.length + 1));
