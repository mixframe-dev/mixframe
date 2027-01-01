/** Pure reads over a scene state: values at a time, timeline placement and world geometry. */
import { applyEasing } from './easing';
import { definitionOf, isKnownType } from './schema';
import { cornersOf, lookOf } from '../canvas/perspective';
import type {
  Block,
  Color,
  DesignBlockId,
  Keyframe,
  KeyframeValue,
  PropertyValue,
  SceneState,
  XYWH,
} from './types';

export type Matrix = readonly [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** Apply `b` first, then `a`. */
export const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
export const transformPoint = (m: Matrix, x: number, y: number): { x: number; y: number } => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
});

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Interpolate keyframes at a time measured from the block's start. */
export function interpolate(keyframes: readonly Keyframe[], time: number): KeyframeValue {
  const first = keyframes[0]!;
  const last = keyframes[keyframes.length - 1]!;
  if (time <= first.time) {
    return first.value;
  }
  if (time >= last.time) {
    return last.value;
  }
  let i = 0;
  while (keyframes[i + 1]!.time <= time) {
    i++;
  }
  const from = keyframes[i]!;
  const to = keyframes[i + 1]!;
  const p = applyEasing(from.easing, (time - from.time) / (to.time - from.time));
  if (from.value.type === 'Float' && to.value.type === 'Float') {
    return { type: 'Float', value: mix(from.value.value, to.value.value, p) };
  }
  if (from.value.type === 'Color' && to.value.type === 'Color') {
    const a = from.value.value;
    const b = to.value.value;
    return {
      type: 'Color',
      value: { r: mix(a.r, b.r, p), g: mix(a.g, b.g, p), b: mix(a.b, b.b, p), a: mix(a.a, b.a, p) },
    };
  }
  const a = from.value.value as unknown;
  const b = to.value.value as unknown;
  // Curves with the same points change shape smoothly; otherwise the first one holds.
  if (
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.length > 0 &&
    typeof a[0] === 'object'
  ) {
    return {
      type: 'Discrete',
      value: a.map((v, i) => {
        const w = b[i] as Record<string, number>;
        const u = v as Record<string, number>;
        return Object.fromEntries(
          [...new Set([...Object.keys(u), ...Object.keys(w)])].map((k) => [k, mix(u[k] ?? 0, w[k] ?? 0, p)]),
        );
      }) as never,
    };
  }
  return from.value;
}

/** From a clip's own time to how much of its source has played, for constant and changing speed. */
export interface Remap {
  constant: number | null;
  /** Source seconds played by `local`. */
  at(local: number): number;
  /** When `source` seconds have played. */
  inverse(source: number): number;
  speed(local: number): number;
}
const remaps = new WeakMap<readonly Keyframe[], Remap>();
export function remapOf(keys: readonly Keyframe[] | undefined, speed: number): Remap {
  if (!keys?.length) {
    return {
      constant: speed,
      at: (t) => t * speed,
      inverse: (s) => (speed > 0 ? s / speed : Infinity),
      speed: () => speed,
    };
  }
  let map = remaps.get(keys);
  if (map) {
    return map;
  }
  const value = (t: number): number => Math.max(0, interpolate(keys, t).value as number);
  const from = keys[0]!.time;
  const to = keys[keys.length - 1]!.time;
  const first = value(from);
  const last = value(to);
  const steps = Math.max(1, Math.min(40000, Math.ceil((to - from) * 120)));
  const step = (to - from) / steps;
  const sums = new Float64Array(steps + 1);
  for (let i = 1; i <= steps; i++) {
    sums[i] = sums[i - 1]! + ((value(from + (i - 1) * step) + value(from + i * step)) / 2) * step;
  }
  const total = sums[steps]!;
  const since = (t: number): number => {
    if (t <= from) {
      return (t - from) * first;
    }
    if (t >= to) {
      return total + (t - to) * last;
    }
    const i = Math.min(steps - 1, Math.floor((t - from) / step));
    return sums[i]! + (sums[i + 1]! - sums[i]!) * ((t - from) / step - i);
  };
  const zero = since(0);
  map = {
    constant: null,
    speed: value,
    at: (t) => since(t) - zero,
    inverse(source) {
      const want = source + zero;
      if (want <= 0) {
        return first > 0 ? from + want / first : want < 0 ? -Infinity : from;
      }
      if (want >= total) {
        return last > 0 ? to + (want - total) / last : Infinity;
      }
      let lo = 0;
      let hi = steps;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (sums[mid]! <= want) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      return from + (lo + (want - sums[lo]!) / Math.max(1e-9, sums[hi]! - sums[lo]!)) * step;
    },
  };
  remaps.set(keys, map);
  return map;
}

/** Text size depends on font metrics, so whoever can measure provides this. */
export type MeasureText = (
  state: SceneState,
  id: DesignBlockId,
  time: number,
  wrapWidth: number | null,
) => { width: number; height: number };

/** The clips of one track in the order they play, and which of them follow each other. */
interface Layout {
  order: readonly DesignBlockId[];
  next: ReadonlyMap<DesignBlockId, DesignBlockId>;
  previous: ReadonlyMap<DesignBlockId, DesignBlockId>;
}
/** Seconds that everything in a still scene lasts, for whatever asks. */
const STILL = 1;
interface Worked {
  state: SceneState;
  revision: number;
  starts: Map<DesignBlockId, number>;
  lengths: Map<DesignBlockId, number>;
  offsets: Map<DesignBlockId, Map<DesignBlockId, number>>;
  layouts: Map<DesignBlockId, Layout>;
  still?: boolean;
}

export class Evaluator {
  /** `revision` has to change whenever the state is changed in place. A state that never is needs none. */
  constructor(
    private readonly getState: () => SceneState,
    public measureText: MeasureText,
    private readonly revision: () => number = () => 0,
  ) {}

  private worked: Worked | null = null;
  /** Where things are in time, worked out once for each version of the document. Asking for one clip at a time would go through its whole track for every clip. */
  private get kept(): Worked {
    const state = this.getState();
    const revision = this.revision();
    const w = this.worked;
    return w && w.state === state && w.revision === revision
      ? w
      : (this.worked = {
          state,
          revision,
          starts: new Map(),
          lengths: new Map(),
          offsets: new Map(),
          layouts: new Map(),
        });
  }

  get state(): SceneState {
    return this.getState();
  }

  block(id: DesignBlockId): Block {
    return this.state.blocks[id]!;
  }

  /** The stored value, or the default for the block's type. Ignores keyframes. */
  raw<T extends PropertyValue>(id: DesignBlockId, property: string): T {
    const block = this.block(id);
    const value = block.props[property];
    if (value !== undefined) {
      return value as T;
    }
    // A plugin that isn't loaded leaves types nobody knows. They take no time and draw nothing.
    return (definitionOf(block.type, property)?.default ??
      (property === 'playback/duration' && !isKnownType(block.type) ? 0 : undefined)) as T;
  }

  /** The value at `local` seconds from the start of the block the property belongs to. */
  at<T extends PropertyValue>(id: DesignBlockId, property: string, local: number): T {
    const keyframes = this.block(id).keyframes[property];
    return keyframes?.length ? (interpolate(keyframes, local).value as T) : this.raw<T>(id, property);
  }

  /** All of a block's own values at a time, for change detection. */
  findValues(id: DesignBlockId, local: number): Record<string, PropertyValue> {
    const block = this.block(id);
    const animated = Object.keys(block.keyframes);
    return animated.length
      ? { ...block.props, ...Object.fromEntries(animated.map((k) => [k, this.at(id, k, local)])) }
      : block.props;
  }

  num = (id: DesignBlockId, property: string, local = 0): number => this.at<number>(id, property, local);
  color = (id: DesignBlockId, property: string, local = 0): Color => this.at<Color>(id, property, local);

  /** A picture, a deck or a print, where everything is there all the time. A film has a timeline. */
  get still(): boolean {
    const { kept } = this;
    if (kept.still === undefined) {
      const { scene } = this.state;
      kept.still = scene !== null && this.block(scene)?.props['scene/mode'] === 'Design';
    }
    return kept.still;
  }

  // --- timeline ---
  /** The block that carries media properties: a video's fill, or an audio block itself. */
  media(id: DesignBlockId): DesignBlockId | null {
    const block = this.block(id);
    if (block.type === 'audio' || block.type === 'fill/video') {
      return id;
    }
    return block.fill !== null && this.block(block.fill)?.type === 'fill/video' ? block.fill : null;
  }

  /** How a media block's speed maps clip time to source time. */
  remap(media: DesignBlockId): Remap {
    return remapOf(this.block(media).keyframes['playback/speed'], this.raw<number>(media, 'playback/speed'));
  }

  reversed(media: DesignBlockId): boolean {
    return this.raw<boolean>(media, 'playback/reversed') === true;
  }

  /** Length of the file a media block plays. */
  fileLength(media: DesignBlockId): number {
    return (
      this.raw<number>(
        media,
        this.block(media).type === 'audio' ? 'audio/totalDuration' : 'fill/video/totalDuration',
      ) ?? 0
    );
  }

  /**
   * The second of the file showing at a time on the clip. A reversed clip's trim counts from the end of the file,
   * as if the file itself were turned around, so every cutting tool works on it unchanged.
   */
  sourceAt(media: DesignBlockId, local: number): number {
    const span = this.raw<number>(media, 'playback/trimLength');
    const all = this.fileLength(media);
    let played = this.remap(media).at(local);
    if (span > 0 && this.raw<boolean>(media, 'playback/looping')) {
      played %= span;
    }
    const x = this.raw<number>(media, 'playback/trimOffset') + played;
    return this.reversed(media) ? Math.max(0, all - x) : x;
  }

  /** The part of the file a stretch of the clip plays, start before end. */
  sourceRange(media: DesignBlockId, from: number, to: number): { from: number; to: number } {
    const trim = this.raw<number>(media, 'playback/trimOffset');
    const map = this.remap(media);
    const a = trim + map.at(from);
    const b = trim + map.at(to);
    const all = this.fileLength(media);
    return this.reversed(media) ? { from: Math.max(0, all - b), to: all - a } : { from: a, to: b };
  }

  isAutoTrack(id: DesignBlockId | null): boolean {
    return (
      id !== null &&
      this.block(id)?.type === 'track' &&
      this.raw<boolean>(id, 'track/automaticallyManageBlockOffsets')
    );
  }

  transitionDuration(id: DesignBlockId): number {
    const transition = this.block(id).transition;
    return transition === null || this.still
      ? 0
      : Math.min(this.raw<number>(transition, 'playback/duration'), this.duration(id));
  }

  /** Lengths of a clip's own start and end transitions. An end that blends into the next clip has none of its own. */
  edges(id: DesignBlockId): { head: number; tail: number } {
    if (this.still) {
      return { head: 0, tail: 0 };
    }
    const b = this.block(id);
    const all = this.duration(id);
    const length = (t: DesignBlockId | null | undefined): number =>
      t != null && this.block(t) ? Math.min(this.raw<number>(t, 'playback/duration'), all) : 0;
    const head = length(b.headTransition);
    const tail = b.transition !== null ? 0 : length(b.tailTransition);
    return head + tail > all
      ? { head: (head / (head + tail)) * all, tail: (tail / (head + tail)) * all }
      : { head, tail };
  }

  /** Start time relative to the parent, in seconds. */
  offset(id: DesignBlockId): number {
    const { parent } = this.block(id);
    if (!this.isAutoTrack(parent)) {
      return this.raw<number>(id, 'playback/timeOffset') ?? 0;
    }
    const { offsets } = this.kept;
    let all = offsets.get(parent!);
    if (!all) {
      all = new Map();
      let time = 0;
      for (const c of this.block(parent!).children) {
        all.set(c, time);
        time += this.duration(c) - this.transitionDuration(c);
      }
      offsets.set(parent!, all);
    }
    return all.get(id) ?? 0;
  }

  /** Start time on the page, in seconds. */
  start(id: DesignBlockId): number {
    if (this.still) {
      return 0;
    }
    const { starts } = this.kept;
    const known = starts.get(id);
    if (known !== undefined) {
      return known;
    }
    const { type, parent } = this.block(id);
    let time = 0;
    // A trimmed group starts partway into its contents.
    if (type !== 'page' && type !== 'scene') {
      time =
        this.offset(id) +
        (parent === null
          ? 0
          : this.start(parent) - ((this.block(parent).props['group/trimOffset'] as number | undefined) ?? 0));
    }
    starts.set(id, time);
    return time;
  }

  /** The clips of a track by time. */
  layout(track: DesignBlockId): Layout {
    const { layouts } = this.kept;
    const known = layouts.get(track);
    if (known) {
      return known;
    }
    const { children } = this.block(track);
    const order = [...children].sort((a, b) => this.start(a) - this.start(b));
    const next = new Map<DesignBlockId, DesignBlockId>();
    const previous = new Map<DesignBlockId, DesignBlockId>();
    // Clips that start together are followed by the same one, the first that starts later.
    for (let i = order.length - 2, after = order.length - 1; i >= 0; i--) {
      if (this.start(order[i + 1]!) > this.start(order[i]!)) {
        after = i + 1;
      }
      if (this.start(order[after]!) > this.start(order[i]!)) {
        next.set(order[i]!, order[after]!);
      }
    }
    for (const c of children) {
      const n = next.get(c);
      if (n !== undefined && !previous.has(n) && this.start(n) <= this.end(c) + 0.05) {
        previous.set(n, c);
      }
    }
    const made = { order, next, previous };
    layouts.set(track, made);
    return made;
  }

  duration(id: DesignBlockId): number {
    if (this.still) {
      return STILL;
    }
    const block = this.block(id);
    if (block.type === 'page' && block.props['playback/durationSource']) {
      const lead = this.durationSource(id);
      if (lead !== null) {
        return this.end(lead);
      }
    }
    const explicit = block.props['playback/duration'] as number | undefined;
    const container = block.type === 'page' || block.type === 'track' || block.type === 'group';
    if (!container || explicit) {
      return explicit ?? this.raw<number>(id, 'playback/duration') ?? 0;
    }
    const { lengths } = this.kept;
    const known = lengths.get(id);
    if (known !== undefined) {
      return known;
    }
    let end = 0;
    for (const child of block.children) {
      end = Math.max(end, this.offset(child) + this.duration(child));
    }
    lengths.set(id, end);
    return end;
  }

  /** The block whose end is the end of the page, if one was chosen. */
  durationSource(page: DesignBlockId): DesignBlockId | null {
    const find = (id: DesignBlockId): DesignBlockId | null => {
      for (const c of this.block(id).children) {
        if (this.block(c).props['playback/durationSource']) {
          return c;
        }
        const deep = find(c);
        if (deep !== null) {
          return deep;
        }
      }
      return null;
    };
    return this.block(page).props['playback/durationSource'] ? find(page) : null;
  }

  end(id: DesignBlockId): number {
    return this.start(id) + this.duration(id);
  }

  isActive(id: DesignBlockId, time: number): boolean {
    const start = this.start(id);
    return time >= start - 1e-6 && time < start + this.duration(id) - 1e-6;
  }

  page(id: DesignBlockId): DesignBlockId | null {
    for (let at: DesignBlockId | null = id; at !== null; at = this.block(at)?.parent ?? null) {
      if (this.block(at)?.type === 'page') {
        return at;
      }
    }
    return null;
  }

  // --- geometry ---
  size(id: DesignBlockId, time: number): { width: number; height: number } {
    const block = this.block(id);
    if (block.type === 'track' || block.type === 'adjustment') {
      return block.parent === null ? { width: 0, height: 0 } : this.size(block.parent, time);
    }
    if (block.type === 'page') {
      return { width: this.raw(id, 'width'), height: this.raw(id, 'height') };
    }
    const local = time - this.start(id);
    const parent = (): { width: number; height: number } =>
      block.parent === null ? { width: 0, height: 0 } : this.size(block.parent, time);
    const wMode = this.raw<string>(id, 'width/mode');
    const hMode = this.raw<string>(id, 'height/mode');
    let width = this.num(id, 'width', local);
    let height = this.num(id, 'height', local);
    if (wMode === 'Percent') {
      width *= parent().width;
    }
    if (hMode === 'Percent') {
      height *= parent().height;
    }
    if (block.type === 'text' && (wMode === 'Auto' || hMode === 'Auto')) {
      const measured = this.measureText(this.state, id, local, wMode === 'Auto' ? null : width);
      if (wMode === 'Auto') {
        width = measured.width;
      }
      if (hMode === 'Auto') {
        height = measured.height;
      }
    }
    return { width, height };
  }

  /** Block space to parent space, without in, loop and out animations. */
  localMatrix(id: DesignBlockId, time: number): Matrix {
    const block = this.block(id);
    if (
      block.type === 'page' ||
      block.type === 'track' ||
      block.type === 'scene' ||
      block.type === 'adjustment'
    ) {
      return IDENTITY;
    }
    const t = time - this.start(id);
    const { width, height } = this.size(id, time);
    let x = this.num(id, 'position/x', t);
    let y = this.num(id, 'position/y', t);
    if (block.parent !== null) {
      if (this.raw(id, 'position/x/mode') === 'Percent') {
        x *= this.size(block.parent, time).width;
      }
      if (this.raw(id, 'position/y/mode') === 'Percent') {
        y *= this.size(block.parent, time).height;
      }
    }
    const ax = this.num(id, 'transform/anchor/x', t) * width;
    const ay = this.num(id, 'transform/anchor/y', t) * height;
    const rotation = this.num(id, 'rotation', t);
    const skew = this.num(id, 'transform/skew', t);
    const sx = this.num(id, 'transform/scale/x', t);
    const fx = this.raw(id, 'flip/horizontal') ? -1 : 1;
    const sy = this.num(id, 'transform/scale/y', t);
    const fy = this.raw(id, 'flip/vertical') ? -1 : 1;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const tan = Math.tan(skew);
    const a = cos * sx;
    const b = sin * sx;
    const c = (cos * tan - sin) * sy;
    const d = (sin * tan + cos) * sy;
    const e = x + ax - (a * ax + c * ay);
    const f = y + ay - (b * ax + d * ay);
    // Flipping happens in place, wherever the clip turns around.
    if (fx > 0 && fy > 0) {
      return [a, b, c, d, e, f];
    }
    const w = fx < 0 ? width : 0;
    const h = fy < 0 ? height : 0;
    return [a * fx, b * fx, c * fy, d * fy, e + a * w + c * h, f + b * w + d * h];
  }

  /** Block space to page space, following transform parents. */
  worldMatrix(id: DesignBlockId, time: number, seen: ReadonlySet<DesignBlockId> = new Set()): Matrix {
    const block = this.block(id);
    if (!block || seen.has(id)) {
      return IDENTITY;
    }
    const via =
      block.transformParent !== null && this.state.blocks[block.transformParent]
        ? block.transformParent
        : block.parent;
    const local = this.localMatrix(id, time);
    return via === null ? local : multiply(this.worldMatrix(via, time, new Set([...seen, id])), local);
  }

  bounds(id: DesignBlockId, time: number): XYWH {
    const m = this.worldMatrix(id, time);
    const { width, height } = this.size(id, time);
    const look = lookOf(this, id, time - this.start(id), width, height);
    const corners =
      (look.kind === 'seen' ? cornersOf(look.map, width, height) : null) ??
      ([
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ] as const);
    const points = corners.map(([x, y]) => transformPoint(m, x, y));
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }

  /** Visual blocks of a page, back to front, groups included. */
  paintOrder(root: DesignBlockId): DesignBlockId[] {
    const children = [...this.block(root).children];
    const rank = (id: DesignBlockId): number =>
      this.raw<boolean>(id, 'alwaysOnTop') ? 1 : this.raw<boolean>(id, 'alwaysOnBottom') ? -1 : 0;
    return children.sort((a, b) => rank(a) - rank(b));
  }
}
