/** In, loop and out animations and track transitions, reduced to a handful of numbers per frame. */
import { ease, elastic } from '../scene/document/easing';
import { spoken } from './rich';
import { customAnimations, customTransitions, valuesOf } from '../scene/effects/custom-effects';
import type { Evaluator } from '../scene/document/evaluator';
import { type TextTiming, wordsOf } from '../scene/text/rich-text';
import type { Color, DesignBlockId } from '../scene/document/types';

export type Edge = 'Left' | 'Right' | 'Up' | 'Down';
export interface Motion {
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
  alpha: number;
  blur: number;
  reveal: number;
  edge: Edge;
  text: number;
  words: boolean;
  letters: Letters[];
  /** Stretched on its own, around a point of the box. */
  sx: number;
  sy: number;
  ax: number;
  ay: number;
  /** The picture inside its frame, moved in parts of its size and grown. */
  inner: {
    x: number;
    y: number;
    zoom: number;
  } | null;
  /** A block of color that passes over, and what it has uncovered. */
  swipe: {
    p: number;
    edge: Edge;
    color: Color | null;
  } | null;
}
/** How far each letter, word or line is from rest, and where away from rest is. */
export interface Letters {
  unit: 'Character' | 'Word' | 'Line';
  amount: (index: number, count: number, /** Which word the letter is in. */ word: number) => number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  blur: number;
  spread: number;
  /** Distances are in page units, not letter heights. */
  absolute?: boolean;
  /** Height, where it differs from the width. */
  scaleY?: number;
  /** Extra room, in letter heights or page units. */
  tracking?: number;
  skew?: number;
  color?: Color;
  stroke?: { color: Color; width: number };
}
const VECTORS: Record<Edge, [number, number]> = { Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] };
export const still = (): Motion => ({
  dx: 0,
  dy: 0,
  scale: 1,
  rotation: 0,
  alpha: 1,
  blur: 0,
  reveal: 1,
  edge: 'Right',
  text: 1,
  words: false,
  letters: [],
  sx: 1,
  sy: 1,
  ax: 0.5,
  ay: 0.5,
  inner: null,
  swipe: null,
});

export function motionAt(
  ev: Evaluator,
  id: DesignBlockId,
  time: number,
  frame: { width: number; height: number },
): Motion {
  const m = still();
  const b = ev.block(id);
  const local = time - ev.start(id);
  const duration = ev.duration(id);
  const enter = (a: DesignBlockId | null, elapsed: number): void => {
    if (a === null || !ev.block(a)) {
      return;
    }
    const length = Math.min(ev.raw<number>(a, 'playback/duration'), duration);
    if (length <= 0 || elapsed >= length) {
      return;
    }
    apply(
      m,
      ev,
      a,
      ease(ev.raw<string>(a, 'animationEasing'), Math.max(0, elapsed) / length),
      frame,
      elapsed / length,
    );
  };
  if (!asSpoken(m, ev, id, b.inAnimation, local)) {
    enter(b.inAnimation, local);
  }
  enter(b.outAnimation, duration - local);
  if (b.loopAnimation !== null && ev.block(b.loopAnimation)) {
    loop(m, ev, b.loopAnimation, local, frame);
  }
  if (b.type === 'text') {
    for (const x of b.modifiers) {
      if (ev.block(x)?.type === 'modifier/text') {
        m.letters.push(heldLetters(ev, x, local, id));
      }
    }
  }
  return m;
}
/** Words that come in at the moment they are spoken, instead of one after another. */
function asSpoken(
  m: Motion,
  ev: Evaluator,
  id: DesignBlockId,
  a: DesignBlockId | null,
  local: number,
): boolean {
  if (a === null || ev.block(id).type !== 'text' || !ev.block(a)?.props.textAnimationFollowTextTimings) {
    return false;
  }
  const { type } = ev.block(a);
  const timings = ev.raw<TextTiming[]>(id, 'text/timings');
  if (!timings.length || !/letters_text$|typewriter_text$/.test(type)) {
    return false;
  }
  const starts = startsOf(ev.raw<string>(id, 'text/text'), timings);
  const length = Math.max(0.01, ev.raw<number>(a, 'playback/duration'));
  const curve = ev.raw<string>(a, 'animationEasing');
  if (type === 'animation/typewriter_text') {
    m.words = true;
    m.text = Math.min(m.text, starts.filter((s) => s <= local + 1e-6).length / starts.length + 1e-9);
    return true;
  }
  m.letters.push({
    ...lettersOf(ev, a, 0),
    amount: (_, __, word) =>
      1 - ease(curve, Math.min(1, Math.max(0, (local - (starts[word] ?? 0)) / length))),
  });
  return true;
}
const known = new WeakMap<readonly TextTiming[], number[]>();
/** When each word of a text is spoken. A word nobody timed, such as a dash, comes with the one after it. */
function startsOf(text: string, timings: readonly TextTiming[]): number[] {
  let s = known.get(timings);
  if (s) {
    return s;
  }
  const words = wordsOf(text);
  s = words.map((w) => timings.find((t) => t.from < w.to && t.to > w.from)?.start ?? NaN);
  for (let i = s.length - 1, next = timings[timings.length - 1]!.start; i >= 0; i--) {
    if (Number.isNaN(s[i]!)) {
      s[i] = next;
    } else {
      next = s[i]!;
    }
  }
  known.set(timings, s);
  return s;
}
/** `p` runs 0 → 1 as the block arrives; out animations play the same thing backwards. */
function apply(
  m: Motion,
  ev: Evaluator,
  a: DesignBlockId,
  p: number,
  frame: { width: number; height: number },
  linear: number,
): void {
  const type = ev.block(a).type;
  if (custom(m, ev, a, p, frame)) {
    return;
  }
  const get = <T>(key: string): T => ev.raw(a, `${type}/${key}`) as T;
  const fade = (): void => {
    m.alpha *= Math.min(1, Math.max(0, p));
  };
  const q = 1 - p;
  switch (type) {
    case 'animation/slide': {
      const angle = get<number>('direction');
      m.dx -= Math.cos(angle) * frame.width * q;
      m.dy -= Math.sin(angle) * frame.height * q;
      if (get('fade')) {
        fade();
      }
      break;
    }
    case 'animation/pan': {
      const angle = get<number>('direction');
      const d = get<number>('distance') * frame.width;
      m.dx -= Math.cos(angle) * d * q;
      m.dy -= Math.sin(angle) * d * q;
      if (get('fade')) {
        fade();
      }
      break;
    }
    case 'animation/fade':
      fade();
      break;
    case 'animation/blur':
      m.blur += get<number>('intensity') * frame.height * 0.06 * Math.max(0, q);
      if (get('fade')) {
        fade();
      }
      break;
    case 'animation/zoom':
      m.scale *= Math.max(0, 2.5 - 1.5 * p);
      if (get('fade')) {
        fade();
      }
      break;
    case 'animation/pop':
      m.scale *= Math.max(0, elastic(linear));
      m.alpha *= Math.min(1, linear * 2);
      break;
    case 'animation/spin':
      m.rotation += (get('direction') === 'Clockwise' ? -1 : 1) * get<number>('intensity') * Math.PI * 2 * q;
      if (get('fade')) {
        fade();
      }
      break;
    case 'animation/wipe':
      m.reveal = Math.min(m.reveal, Math.max(0, p));
      m.edge = get('direction');
      break;
    case 'animation/letters_text': {
      const overlap = get<number>('overlap');
      const curve = ev.raw<string>(a, 'animationEasing');
      const order = get<string>('order');
      m.letters.push({
        ...lettersOf(ev, a, 0),
        amount: (i, n) => {
          const step = 1 - overlap;
          const d = 1 / (1 + (n - 1) * step);
          const q = Math.min(1, Math.max(0, (linear - rank(order, i, n) * (1 - d)) / d));
          return 1 - ease(curve, q);
        },
      });
      break;
    }
    case 'animation/grow': {
      const way = get<string>('direction');
      const k = get<number>('scaleFactor');
      const s = k + (1 - k) * p;
      if (way !== 'Vertical') {
        m.sx *= Math.max(0, s);
      }
      if (way !== 'Horizontal') {
        m.sy *= Math.max(0, s);
      }
      if (/Left|Right/.test(way)) {
        m.ax = way.endsWith('Left') ? 0 : 1;
        m.ay = way.startsWith('Top') ? 0 : 1;
      }
      break;
    }
    case 'animation/baseline': {
      const [vx, vy] = VECTORS[get<Edge>('direction')];
      m.inner = { x: -vx * q, y: -vy * q, zoom: 1 };
      break;
    }
    case 'animation/crop_zoom':
      m.inner = { x: 0, y: 0, zoom: 1 + (get<number>('scale') - 1) * q };
      if (get('fade')) {
        fade();
      }
      break;
    case 'animation/ken_burns': {
      const [vx, vy] = VECTORS[get<Edge>('direction')];
      const zoom = 1 + get<number>('zoomIntensity');
      const way = ((zoom - 1) / 2) * get<number>('travelDistanceRatio') * (2 * linear - 1);
      m.inner = { x: vx * way, y: vy * way, zoom };
      if (get('fade')) {
        m.alpha *= Math.min(1, linear * 5);
      }
      break;
    }
    case 'animation/block_swipe_text':
      m.swipe = {
        p: Math.min(1, Math.max(0, p)),
        edge: get('direction'),
        color: get('useTextColor') ? null : ev.raw<Color>(a, 'animation/block_swipe_text/blockColor'),
      };
      break;
    case 'animation/merge_text': {
      const way = get('direction') === 'Left' ? 1 : -1;
      const far = get<number>('intensity') * frame.width;
      m.letters.push({
        unit: 'Line',
        x: far,
        y: 0,
        scale: 1,
        rotation: 0,
        opacity: 1,
        blur: 0,
        spread: 0,
        absolute: true,
        amount: (i) => q * way * (i % 2 ? -1 : 1),
      });
      fade();
      break;
    }
    case 'animation/spread_text':
      m.letters.push({
        unit: 'Character',
        x: 0,
        y: 0,
        scale: 1,
        rotation: 0,
        opacity: 1,
        blur: 0,
        spread: -Math.min(1, get<number>('intensity')),
        amount: () => q,
      });
      if (get('fade')) {
        fade();
      }
      break;
    case 'animation/typewriter_text':
      m.text = Math.min(m.text, Math.max(0, p));
      m.words = get('writingStyle') === 'Word';
      break;
  }
}
/** 0 for the first to go, 1 for the last. */
function rank(order: string, i: number, n: number): number {
  if (n < 2) {
    return 0;
  }
  const p = i / (n - 1);
  switch (order) {
    case 'Backward':
      return 1 - p;
    case 'Center':
      return Math.abs(2 * p - 1);
    case 'Edges':
      return 1 - Math.abs(2 * p - 1);
    case 'Random':
      return shuffled(n)[i]! / (n - 1);
    default:
      return p;
  }
}
const shuffles = new Map<number, number[]>();
function shuffled(n: number): number[] {
  let list = shuffles.get(n);
  if (!list) {
    const score = (i: number): number => {
      const x = Math.sin((i + 1) * 127.1 + n * 11.7) * 43758.5453;
      return x - Math.floor(x);
    };
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => score(a) - score(b));
    list = [];
    order.forEach((at, r) => {
      list![at] = r;
    });
    shuffles.set(n, list);
  }
  return list;
}
function lettersOf(ev: Evaluator, a: DesignBlockId, t: number): Omit<Letters, 'amount'> {
  const type = ev.block(a).type;
  const n = (k: string): number => ev.num(a, `${type}/${k}`, t);
  return {
    unit: ev.raw(a, `${type}/unit`),
    x: n('x'),
    y: n('y'),
    scale: n('scale'),
    rotation: n('rotation'),
    opacity: n('opacity'),
    blur: n('blur'),
    spread: n('spread'),
  };
}
/** A text modifier: a range of letters, held away from rest for as long as the clip runs. */
function heldLetters(ev: Evaluator, id: DesignBlockId, t: number, text: DesignBlockId): Letters {
  const n = (k: string): number => ev.num(id, `modifier/text/${k}`, t);
  const off = n('offset');
  const a = n('start') + off;
  const b = n('end') + off;
  const soft = Math.max(1e-4, n('softness') * 0.5);
  const k = n('amount');
  const order = ev.raw<string>(id, 'modifier/text/order');
  const up = (x: number): number => {
    const c = Math.min(1, Math.max(0, x));
    return c * c * (3 - 2 * c);
  };
  const absolute = ev.raw<boolean>(id, 'modifier/text/absolute');
  const tracking = n('tracking');
  const skew = n('skew');
  const shape = ev.raw<string>(id, 'modifier/text/shape');
  const when = ev.raw<string>(id, 'modifier/text/spoken');
  const flag = (x: string): boolean => ev.raw<boolean>(id, `modifier/text/${x}`);
  const timings = when === 'Any' ? [] : ev.raw<TextTiming[]>(text, 'text/timings');
  const places = timings.length ? wordsOf(ev.raw<string>(text, 'text/text')) : [];
  // Where a letter is inside the range, from 0 to 1, decides how strongly it is moved.
  const within = (p: number): number => {
    if (shape === 'Even') {
      return 1;
    }
    const q = Math.min(1, Math.max(0, (p - a) / Math.max(1e-6, b - a)));
    switch (shape) {
      case 'RampUp':
        return q;
      case 'RampDown':
        return 1 - q;
      case 'Triangle':
        return 1 - Math.abs(2 * q - 1);
      case 'Round':
        return Math.sqrt(Math.max(0, 1 - (2 * q - 1) ** 2));
      default:
        return (1 - Math.cos(q * Math.PI * 2)) / 2;
    }
  };
  const heard = (word: number): number => {
    if (when === 'Any') {
      return 1;
    }
    const w = places[word];
    if (!w) {
      return 0;
    }
    const s = spoken(timings, w.from, w.to, t);
    return s === (when === 'Now' ? 'now' : when === 'Past' ? 'past' : 'next') ? 1 : 0;
  };
  return {
    ...lettersOf(ev, id, t),
    ...(absolute ? { absolute, scaleY: n('scaleY') } : {}),
    ...(tracking ? { tracking } : {}),
    ...(skew ? { skew } : {}),
    ...(flag('colorEnabled') ? { color: ev.color(id, 'modifier/text/color', t) } : {}),
    ...(flag('strokeEnabled')
      ? { stroke: { color: ev.color(id, 'modifier/text/strokeColor', t), width: n('strokeWidth') } }
      : {}),
    amount: (i, count, word) => {
      const p = (rank(order, i, count) * (count - 1) + 0.5) / count;
      return (
        k *
        heard(word) *
        within(p) *
        (b >= 1 && a <= 0 && off === 0 ? 1 : up((p - a) / soft + 0.5) * up((b - p) / soft + 0.5))
      );
    },
  };
}
function custom(
  m: Motion,
  ev: Evaluator,
  a: DesignBlockId,
  progress: number,
  frame: { width: number; height: number },
): boolean {
  const type = ev.block(a).type;
  const c = customAnimations.get(type);
  if (!c) {
    return false;
  }
  const f = c.frame({ progress, ...frame, values: valuesOf(type, (k) => ev.raw(a, k)) });
  m.dx += f.x ?? 0;
  m.dy += f.y ?? 0;
  m.scale *= f.scale ?? 1;
  m.rotation += f.rotation ?? 0;
  m.alpha *= Math.min(1, Math.max(0, f.opacity ?? 1));
  m.blur += f.blur ?? 0;
  return true;
}
function loop(
  m: Motion,
  ev: Evaluator,
  a: DesignBlockId,
  local: number,
  frame: { width: number; height: number },
): void {
  const type = ev.block(a).type;
  const phase = (local / ev.raw<number>(a, 'playback/duration')) % 1;
  if (custom(m, ev, a, phase, frame)) {
    return;
  }
  const wave = Math.sin(phase * Math.PI * 2);
  const pulse = (1 - Math.cos(phase * Math.PI * 2)) / 2;
  const amount = (ev.raw<number>(a, `${type}/intensity`) as number | undefined) ?? 0;
  switch (type) {
    case 'animation/spin_loop':
      m.rotation += (ev.raw(a, `${type}/direction`) === 'Clockwise' ? 1 : -1) * phase * Math.PI * 2;
      break;
    case 'animation/letters_text_loop': {
      const spread = 1 - (ev.raw<number>(a, `${type}/overlap`) as number);
      const order = ev.raw<string>(a, `${type}/order`);
      m.letters.push({
        ...lettersOf(ev, a, 0),
        amount: (i, n) =>
          (1 - Math.cos((phase - rank(order, i, n) * (n - 1) * spread * 0.25) * Math.PI * 2)) / 2,
      });
      break;
    }
    case 'animation/blur_loop':
      m.blur += amount * frame.height * 0.06 * pulse;
      break;
    case 'animation/squeeze_loop':
      m.sx *= 1 + 0.1 * wave;
      m.sy *= 1 - 0.1 * wave;
      break;
    case 'animation/fade_loop':
      m.alpha *= 1 - pulse;
      break;
    case 'animation/pulsating_loop':
      m.scale *= 1 + 0.35 * amount * pulse;
      break;
    case 'animation/breathing_loop':
      m.scale *= 1 + 0.12 * amount * wave;
      break;
    case 'animation/sway_loop':
      m.rotation += 0.25 * amount * wave;
      break;
    case 'animation/jump_loop': {
      const d = Math.abs(wave) * amount * frame.height * 0.08;
      const to = ev.raw<string>(a, `${type}/direction`);
      m.dx += to === 'Right' ? d : to === 'Left' ? -d : 0;
      m.dy += to === 'Down' ? d : to === 'Up' ? -d : 0;
    }
  }
}

export interface TransitionFrame {
  motion: Partial<Motion>;
  hidden?: boolean;
  cover?: { color: number; alpha: number };
}
/** What a transition does to one side of the cut at progress `p`. */
export function transitionAt(
  ev: Evaluator,
  transition: DesignBlockId,
  role: 'out' | 'in',
  p: number,
  frame: { width: number; height: number },
): TransitionFrame {
  const type = ev.block(transition).type;
  const own = customTransitions.get(type);
  if (own?.frame) {
    const f = own.frame({
      role,
      progress: p,
      ...frame,
      values: valuesOf(type, (k) => ev.raw(transition, k)),
    });
    return {
      hidden: f.hidden,
      motion: {
        ...(f.x !== undefined ? { dx: f.x } : {}),
        ...(f.y !== undefined ? { dy: f.y } : {}),
        ...(f.scale !== undefined ? { scale: f.scale } : {}),
        ...(f.opacity !== undefined ? { alpha: f.opacity } : {}),
        ...(f.reveal !== undefined ? { reveal: f.reveal, edge: f.edge ?? 'Right' } : {}),
      },
    };
  }
  const [vx, vy] =
    VECTORS[(ev.raw<string>(transition, `${type}/direction`) as Edge) ?? 'Left'] ?? VECTORS.Left;
  p = ease(ev.raw<string>(transition, 'transition/easing') ?? 'Linear', p);
  const e = p;
  switch (type) {
    case 'transition/fade-to-black':
    case 'transition/fade-to-white':
      return {
        motion: {},
        hidden: role === 'out' ? p >= 0.5 : p < 0.5,
        cover: { color: type.endsWith('black') ? 0x000000 : 0xffffff, alpha: 1 - Math.abs(2 * p - 1) },
      };
    case 'transition/push':
      return {
        motion:
          role === 'out'
            ? { dx: vx * frame.width * e, dy: vy * frame.height * e }
            : { dx: -vx * frame.width * (1 - e), dy: -vy * frame.height * (1 - e) },
      };
    case 'transition/slide':
      return {
        motion: role === 'out' ? {} : { dx: -vx * frame.width * (1 - e), dy: -vy * frame.height * (1 - e) },
      };
    case 'transition/wipe':
      return { motion: role === 'out' ? {} : { reveal: e, edge: ev.raw(transition, `${type}/direction`) } };
    case 'transition/cross-zoom': {
      const z = ev.raw<number>(transition, `${type}/zoom`);
      return { motion: role === 'out' ? { scale: 1 + z * e } : { scale: 1 + z * (1 - e), alpha: p } };
    }
    default:
      return { motion: role === 'out' ? {} : { alpha: p } };
  }
}
const OPPOSITE: Record<string, string> = {
  Left: 'Right',
  Right: 'Left',
  Up: 'Down',
  Down: 'Up',
  Top: 'Bottom',
  Bottom: 'Top',
};
/** One side of a transition with nothing on the other. `full`: the clip is a picture that a dip to a color can cover. */
export function edgeAt(
  ev: Evaluator,
  transition: DesignBlockId,
  role: 'out' | 'in',
  p: number,
  frame: { width: number; height: number },
  full: boolean,
): TransitionFrame {
  const type = ev.block(transition).type;
  const e = ease(ev.raw<string>(transition, 'transition/easing') ?? 'Linear', p);
  const shown = role === 'in' ? e : 1 - e;
  if (type === 'transition/fade-to-black' || type === 'transition/fade-to-white') {
    return full
      ? { motion: {}, cover: { color: type.endsWith('black') ? 0x000000 : 0xffffff, alpha: 1 - shown } }
      : { motion: { alpha: shown } };
  }
  if (type === 'transition/cross-fade') {
    return { motion: { alpha: shown } };
  }
  if (type === 'transition/cross-zoom') {
    const z = ev.raw<number>(transition, `${type}/zoom`);
    return { motion: { scale: 1 + z * (role === 'in' ? 1 - e : e), alpha: shown } };
  }
  const f = transitionAt(ev, transition, role, p, frame);
  if (role === 'in') {
    return f;
  }
  const way = ev.raw<string>(transition, `${type}/direction`);
  const [vx, vy] = VECTORS[(way as Edge) ?? 'Left'] ?? VECTORS.Left;
  if (type === 'transition/slide') {
    return { motion: { dx: vx * frame.width * e, dy: vy * frame.height * e } };
  }
  if (type === 'transition/wipe') {
    return { motion: { reveal: Math.max(0, 1 - e), edge: (OPPOSITE[way] ?? way) as Edge } };
  }
  // A plugin's transition may leave the outgoing picture alone and count on the next one to cover it.
  return Object.keys(f.motion).length || f.hidden || f.cover ? f : { motion: { alpha: shown } };
}
