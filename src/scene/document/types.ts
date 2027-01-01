import type { ListLine, TextRun, TextTiming } from '../text/rich-text';

/** Blocks are addressed by opaque numeric handles. */
export type DesignBlockId = number;

export interface RGBAColor {
  r: number;
  g: number;
  b: number;
  a: number;
}
export type Color = RGBAColor;
export interface Vec2 {
  x: number;
  y: number;
}
export interface XYWH {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface GradientColorStop {
  color: Color;
  stop: number;
}

export type BlockType =
  | 'scene'
  | 'page'
  | 'track'
  | 'graphic'
  | 'text'
  | 'audio'
  | 'group'
  | 'adjustment'
  | `fill/${string}`
  | `shape/${string}`
  | `effect/${string}`
  | `blur/${string}`
  | `animation/${string}`
  | `transition/${string}`
  | `modifier/${string}`;

export type PropertyType = 'Bool' | 'Int' | 'Float' | 'Double' | 'String' | 'Color' | 'Enum' | 'Struct';
export type PropertyValue =
  | boolean
  | number
  | string
  | Color
  | GradientColorStop[]
  | Point[]
  | Typeface
  | readonly TextRun[]
  | readonly TextTiming[]
  | readonly (ListLine | null)[]
  | null;
/** A point, and on curves its two handles relative to it. */
export interface Point {
  x: number;
  y: number;
  ix?: number;
  iy?: number;
  ox?: number;
  oy?: number;
}

export type AnimationEasing =
  | 'Linear'
  | 'EaseIn'
  | 'EaseOut'
  | 'EaseInOut'
  | 'EaseInQuart'
  | 'EaseOutQuart'
  | 'EaseInOutQuart'
  | 'EaseInQuint'
  | 'EaseOutQuint'
  | 'EaseInOutQuint'
  | 'EaseInBack'
  | 'EaseOutBack'
  | 'EaseInOutBack'
  | 'EaseInSpring'
  | 'EaseOutSpring'
  | 'EaseInOutSpring';

/** `out` and `in` are the two control points of a unit cubic Bézier. */
export type KeyframeEasing =
  { type: 'Preset'; preset: AnimationEasing } | { type: 'Bezier'; out: Vec2; in: Vec2 } | { type: 'Hold' };

export type KeyframeValue =
  | { type: 'Float'; value: number }
  | { type: 'Color'; value: Color }
  | { type: 'Discrete'; value: boolean | number | string };

/** `time` is in seconds from the block's start. `easing` shapes the segment that follows. */
export interface Keyframe {
  time: number;
  value: KeyframeValue;
  easing?: KeyframeEasing;
}

export type MatteMode = 'Alpha' | 'AlphaInverted' | 'Luma' | 'LumaInverted';
export interface BlockMatte {
  source: DesignBlockId;
  mode: MatteMode;
}

export interface Font {
  uri: string;
  subFamily?: string;
  weight?: string;
  style?: 'normal' | 'italic';
}
export interface Typeface {
  name: string;
  fonts: Font[];
}

export interface BlockEvent {
  block: DesignBlockId;
  type: 'Created' | 'Updated' | 'Destroyed';
}
export interface SceneMarker {
  name: string;
  time: number;
  duration?: number;
  /** One of `MARKER_COLORS`, or any CSS color. */
  color?: string;
  note?: string;
  /** The sequence it is on. @internal */
  page?: DesignBlockId;
}

export interface Block {
  readonly id: DesignBlockId;
  readonly uuid: string;
  readonly type: BlockType;
  kind: string;
  name: string;
  parent: DesignBlockId | null;
  children: readonly DesignBlockId[];
  props: Readonly<Record<string, PropertyValue>>;
  keyframes: Readonly<Record<string, readonly Keyframe[]>>;
  meta: Readonly<Record<string, string>>;
  scopes: Readonly<Record<string, boolean>>;
  fill: DesignBlockId | null;
  shape: DesignBlockId | null;
  blur: DesignBlockId | null;
  /** What paints the outline instead of its color. */
  strokeFill?: DesignBlockId | null;
  effects: readonly DesignBlockId[];
  modifiers: readonly DesignBlockId[];
  inAnimation: DesignBlockId | null;
  loopAnimation: DesignBlockId | null;
  outAnimation: DesignBlockId | null;
  /** A transition on this clip alone: from whatever is under it, and back to that. */
  headTransition: DesignBlockId | null;
  tailTransition: DesignBlockId | null;
  transition: DesignBlockId | null;
  matte: BlockMatte | null;
  transformParent: DesignBlockId | null;
}

/** Text is stored as it is; everything else says what it is. */
export type Variable =
  | string
  | { type: 'Color'; value: Color }
  | { type: 'Number'; value: number }
  | { type: 'Image'; value: string }
  | { type: 'Typeface'; value: Typeface };
export interface SceneState {
  blocks: Record<number, Block>;
  scene: DesignBlockId | null;
  variables: Record<string, Variable>;
  markers: readonly SceneMarker[];
}

export type Unsubscribe = () => void;
