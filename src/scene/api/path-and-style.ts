/** The rest of what blocks can be asked for: lines and their ends, live shape combinations, letters in detail, and points on screen. */
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import { dataOf, moveContours, boundsOf, type BooleanOperation } from '../shapes/vector';
import { definitionOf } from '../document/schema';
import type { DesignBlockId, XYWH } from '../document/types';

type Id = DesignBlockId;
export type StrokeCap = 'Butt' | 'Round' | 'Square';
export type ScriptStyle = 'Normal' | 'Superscript' | 'Subscript';
export interface FontAxis {
  tag: string;
  value: number;
}
export interface FontRequest {
  family: string;
  subFamily?: string;
  weight?: string;
  style?: string;
  postScriptName?: string;
}
const many = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);
const MODE: Record<string, string> = {
  Union: 'Add',
  Difference: 'Subtract',
  Intersection: 'Intersect',
  XOR: 'Exclude',
  Merge: 'Merge',
};
const PATHS = /^modifier\/(offset|round_corners|pucker_bloat|twist|zigzag)$/;

export function blockFiner(engine: SceneEngine) {
  const B = () => engine.block;
  const ev = () => engine.runtime.evaluator;
  const store = engine.store;
  const E = () => engine.edits;
  const now = (id: Id): number => E().now() - ev().start(id);
  const type = (id: Id): string => store.get(id).type;
  const text = (id: Id): void => {
    if (type(id) !== 'text') {
      throw new EngineError('This is not a text');
    }
  };
  const span = (id: Id, key: string, value: unknown, from?: number, to?: number): void => {
    text(id);
    B().styleText(id, key as never, value as never, from, to);
  };
  const values = <T>(id: Id, key: string, base: T, from?: number, to?: number): T[] => {
    text(id);
    return B().styleValues(id, key as never, base as never, from, to) as T[];
  };
  const compound = (id: Id): Id | null => {
    const s = store.has(id) ? store.get(id).shape : null;
    return s !== null && s !== undefined && type(s) === 'shape/compound' ? s : null;
  };
  const whole = (id: Id): Id => {
    const s = compound(id);
    if (s === null) {
      throw new EngineError('This is not a combination of shapes');
    }
    return s;
  };
  const kids = (s: Id, children: Id[]): void => {
    store.patch(s, { children });
    for (const c of children) {
      if (store.get(c).parent !== s) {
        store.patch(c, { parent: s });
      }
    }
  };
  /** Shape blocks and compound shapes can both be asked about parts. */
  const holder = (id: Id): Id => {
    if (type(id) === 'shape/compound') {
      return id;
    }
    throw new EngineError('This is not a compound shape');
  };
  /** A clip as a part of a shape: its own shape, placed where the clip was. */
  const partOf = (id: Id, frame: XYWH): Id => {
    const F = E().figures;
    const m = ev().worldMatrix(id, E().now());
    const { width, height } = ev().size(id, E().now());
    const s = store.get(id).shape;
    const plain =
      s !== null &&
      !store.get(id).modifiers.some((x) => PATHS.test(type(x))) &&
      m[1] === 0 &&
      m[2] === 0 &&
      m[0] === 1 &&
      m[3] === 1;
    if (plain) {
      const c = B().duplicate(s, false);
      for (const [k, v] of [
        ['position/x', m[4] - frame.x],
        ['position/y', m[5] - frame.y],
        ['width', width],
        ['height', height],
      ] as const) {
        store.setProp(c, `shape/${k}`, v);
      }
      return c;
    }
    const list = moveContours(F.solid(id), [m[0], m[1], m[2], m[3], m[4] - frame.x, m[5] - frame.y]);
    const box = boundsOf(list);
    const c = B().createShape('vector_path', true);
    store.setProp(c, 'shape/vector_path/path', dataOf(moveContours(list, [1, 0, 0, 1, -box.x, -box.y])));
    for (const [k, v] of [
      ['shape/vector_path/width', box.width],
      ['shape/vector_path/height', box.height],
      ['shape/width', box.width],
      ['shape/height', box.height],
      ['shape/position/x', box.x],
      ['shape/position/y', box.y],
    ] as const) {
      store.setProp(c, k, v);
    }
    return c;
  };
  /** Fit the frame to what the parts cover, without moving anything on screen. */
  const refit = (id: Id): void => {
    const s = whole(id);
    const frame = E().figures.frameOf(s);
    const { width, height } = ev().size(id, E().now());
    const kx = width / Math.max(1e-3, ev().raw<number>(s, 'shape/compound/width'));
    const ky = height / Math.max(1e-3, ev().raw<number>(s, 'shape/compound/height'));
    if (!(frame.width > 0 && frame.height > 0)) {
      return;
    }
    for (const c of store.get(s).children) {
      store.setProp(c, 'shape/position/x', ev().num(c, 'shape/position/x') - frame.x);
      store.setProp(c, 'shape/position/y', ev().num(c, 'shape/position/y') - frame.y);
    }
    store.setProp(s, 'shape/compound/width', frame.width);
    store.setProp(s, 'shape/compound/height', frame.height);
    B().setWidth(id, frame.width * kx);
    B().setHeight(id, frame.height * ky);
    B().setPosition(id, B().getPositionX(id) + frame.x * kx, B().getPositionY(id) + frame.y * ky);
  };
  const cap = (key: string) => ({
    get: (id: Id): StrokeCap => B().getEnum(id, `stroke/${key}`) as StrokeCap,
    set: (id: Id | Id[], v: StrokeCap): void => {
      for (const x of many(id)) {
        B().setEnum(x, `stroke/${key}`, v);
      }
    },
  });
  const start = cap('startCap');
  const end = cap('endCap');
  const dashStart = cap('dashStartCap');
  const dashEnd = cap('dashEndCap');

  return {
    // --- outlines ---
    setStrokeDashArray(id: Id | Id[], lengths: number[]): void {
      if (!lengths.every((v) => Number.isFinite(v) && v >= 0)) {
        throw new EngineError('Dash lengths are numbers from 0');
      }
      const l = lengths.length % 2 ? [...lengths, ...lengths] : lengths;
      for (const x of many(id)) {
        store.setProp(x, 'stroke/dashArray', [...l] as never);
      }
    },
    getStrokeDashArray(id: Id): number[] {
      return [...(ev().raw<never>(id, 'stroke/dashArray') as unknown as number[])];
    },
    setStrokeDashOffset(id: Id | Id[], v: number): void {
      for (const x of many(id)) {
        B().setFloat(x, 'stroke/dashOffset', v);
      }
    },
    getStrokeDashOffset(id: Id): number {
      return B().getFloat(id, 'stroke/dashOffset');
    },
    setStrokeStartCap: start.set,
    getStrokeStartCap: start.get,
    setStrokeEndCap: end.set,
    getStrokeEndCap: end.get,
    setStrokeDashStartCap: dashStart.set,
    getStrokeDashStartCap: dashStart.get,
    setStrokeDashEndCap: dashEnd.set,
    getStrokeDashEndCap: dashEnd.get,
    /** Paint the outline with a gradient, stripes or a picture. Null: its color again. */
    setStrokeFill(id: Id, fill: Id | null): void {
      if (fill !== null) {
        const t = type(fill);
        if (!t.startsWith('fill/') || /video|pixelStream|lottie/.test(t)) {
          throw new EngineError('An outline can be painted with a color, a gradient, stripes or an image');
        }
        if (store.all().some((b) => b.fill === fill)) {
          throw new EngineError('This fill already belongs to a block');
        }
      }
      if (!definitionOf(type(id), 'stroke/width')) {
        throw new EngineError('This block has no outline');
      }
      store.patch(id, { strokeFill: fill });
    },
    getStrokeFill(id: Id): Id | null {
      return store.get(id).strokeFill ?? null;
    },
    setDropShadowClip(id: Id | Id[], on: boolean): void {
      for (const x of many(id)) {
        B().setBool(x, 'dropShadow/clip', on);
      }
    },
    getDropShadowClip(id: Id): boolean {
      return B().getBool(id, 'dropShadow/clip');
    },

    // --- how a picture sits in its frame ---
    setContentFillHorizontalAlignment(id: Id | Id[], v: 'Left' | 'Center' | 'Right'): void {
      for (const x of many(id)) {
        B().setEnum(x, 'contentFill/horizontalAlignment', v);
      }
    },
    getContentFillHorizontalAlignment(id: Id): string {
      return B().getEnum(id, 'contentFill/horizontalAlignment');
    },
    setContentFillVerticalAlignment(id: Id | Id[], v: 'Top' | 'Center' | 'Bottom'): void {
      for (const x of many(id)) {
        B().setEnum(x, 'contentFill/verticalAlignment', v);
      }
    },
    getContentFillVerticalAlignment(id: Id): string {
      return B().getEnum(id, 'contentFill/verticalAlignment');
    },
    /** Move and grow a cropped picture just enough to leave no part of its frame empty. Returns the scale it has now. */
    adjustCropToFillFrame(id: Id, least: number): number {
      const a = Math.abs(ev().num(id, 'crop/rotation', now(id)));
      const { width: w, height: h } = ev().size(id, E().now());
      const f = store.get(id).fill;
      if (f === null) {
        throw new EngineError('This block has no fill');
      }
      const W = ev().raw<number>(f, 'fill/video/width') || w;
      const H = ev().raw<number>(f, 'fill/video/height') || h;
      const base = Math.max(w / W, h / H);
      const bw = w * Math.abs(Math.cos(a)) + h * Math.abs(Math.sin(a));
      const bh = w * Math.abs(Math.sin(a)) + h * Math.abs(Math.cos(a));
      const k = Math.max(least, B().getCropScaleRatio(id), bw / (W * base), bh / (H * base));
      B().setCropScaleRatio(id, k);
      const mx = Math.max(0, (W * base * k - bw) / 2 / w);
      const my = Math.max(0, (H * base * k - bh) / 2 / h);
      const lim = (v: number, m: number): number => Math.min(m, Math.max(-m, v));
      B().setCropTranslationX(id, lim(B().getCropTranslationX(id), mx));
      B().setCropTranslationY(id, lim(B().getCropTranslationY(id), my));
      return k;
    },

    // --- shapes that stay together ---
    isCombination(id: Id): boolean {
      store.get(id);
      return compound(id) !== null;
    },
    /** Several shapes as one block. They stay shapes: each can still be moved, changed or taken out. */
    combineLive(ids: Id[], op: BooleanOperation): Id {
      const F = E().figures;
      const order = F.sorted(ids);
      const keep = op === 'Difference' ? order[0]! : order[order.length - 1]!;
      const frame = F.around(order);
      const s = B().createShape('compound', true);
      const parts = order.map((x) => partOf(x, frame));
      kids(s, parts);
      store.setProp(s, 'shape/compound/mode', MODE[op]!);
      store.setProp(s, 'shape/compound/width', frame.width);
      store.setProp(s, 'shape/compound/height', frame.height);
      F.stand(keep, frame, s);
      for (const x of order) {
        if (x !== keep) {
          B().destroy(x);
        }
      }
      E().tidy();
      return keep;
    },
    /** More clips, or parts of other combinations, put on top of this one. */
    addToCombination(id: Id, ids: Id[]): Id[] {
      const s = whole(id);
      const at = ev().worldMatrix(id, E().now());
      const frame = { x: at[4], y: at[5], width: 0, height: 0 };
      const made = ids.map((x) => {
        if (type(x).startsWith('shape/')) {
          const old = store.get(x).parent;
          if (old !== null) {
            store.patch(old, { children: store.get(old).children.filter((c) => c !== x) });
          }
          return x;
        }
        if (store.get(x).children.length) {
          throw new EngineError('A group cannot become part of a shape');
        }
        const p = partOf(x, frame);
        B().destroy(x);
        return p;
      });
      kids(s, [...store.get(s).children, ...made]);
      refit(id);
      E().tidy();
      return made;
    },
    /** Take parts out again, each as a clip of its own that looks like the whole. */
    releaseCombination(id: Id, parts?: Id[] | null): Id[] {
      const s = whole(id);
      const all = store.get(s).children;
      const out = parts?.length ? parts : [...all];
      const b = store.get(id);
      if (!out.every((p) => all.includes(p))) {
        throw new EngineError('This is not a part of the combination');
      }
      const m = ev().worldMatrix(id, E().now());
      const made = out.map((p) => {
        const c = B().duplicate(id, false);
        const w = ev().num(p, 'shape/width');
        const h = ev().num(p, 'shape/height');
        const own = B().duplicate(p, false);
        const old = store.get(c).shape;
        store.patch(own, { parent: null });
        store.patch(c, { shape: own });
        if (old !== null) {
          B().destroy(old);
        }
        const cx = ev().num(p, 'shape/position/x') + w / 2;
        const cy = ev().num(p, 'shape/position/y') + h / 2;
        B().setWidth(c, w * ev().num(p, 'shape/scale/x'));
        B().setHeight(c, h * ev().num(p, 'shape/scale/y'));
        B().setRotation(c, B().getRotation(id) + ev().num(p, 'shape/rotation'));
        const x = m[0] * cx + m[2] * cy + m[4];
        const y = m[1] * cx + m[3] * cy + m[5];
        const { parent } = b;
        if (parent !== null) {
          const t = E().newTrack();
          B().appendChild(t, c);
          B().setTimeOffset(c, ev().start(id));
        }
        const box = ev().bounds(c, E().now());
        B().setPosition(
          c,
          B().getPositionX(c) + x - box.x - box.width / 2,
          B().getPositionY(c) + y - box.y - box.height / 2,
        );
        return c;
      });
      for (const p of out) {
        store.patch(s, { children: store.get(s).children.filter((c) => c !== p) });
        store.patch(p, { parent: null });
        B().destroy(p);
      }
      if (!store.get(s).children.length) {
        B().destroy(id);
      } else {
        refit(id);
      }
      E().tidy();
      return made;
    },
    /** One path instead of the parts. It looks the same. */
    flattenCombination(id: Id): void {
      whole(id);
      E().figures.toPath(id);
    },
    getSubshapes(id: Id): Id[] {
      return [...store.get(holder(id)).children];
    },
    appendSubshape(id: Id, part: Id): void {
      this.insertSubshape(id, part, store.get(holder(id)).children.length);
    },
    insertSubshape(id: Id, part: Id, index: number): void {
      const h = holder(id);
      const t = type(part);
      if (!t.startsWith('shape/') || t === 'shape/line') {
        throw new EngineError('Only closed shapes can be parts of a shape');
      }
      if (!(index >= 0 && index <= store.get(h).children.length)) {
        throw new EngineError(`There is no place ${index}`);
      }
      for (let at: Id | null = h; at !== null; at = store.get(at).parent) {
        if (at === part) {
          throw new EngineError('A shape cannot be part of itself');
        }
      }
      const old = store.get(part).parent;
      const owner = store.all().find((b) => b.shape === part);
      if (old !== null) {
        store.patch(old, { children: store.get(old).children.filter((c) => c !== part) });
      }
      if (owner) {
        store.patch(owner.id, { shape: null });
      }
      const l = store.get(h).children.filter((c) => c !== part);
      l.splice(index, 0, part);
      kids(h, l);
    },
    removeSubshape(id: Id, index: number): void {
      const h = holder(id);
      const l = [...store.get(h).children];
      const p = l[index];
      if (p === undefined) {
        throw new EngineError(`No entry at index ${index}`);
      }
      l.splice(index, 1);
      store.patch(h, { children: l });
      store.patch(p, { parent: null });
    },
    /** Another shape in the place of this one, as large as it was. */
    replaceSubshape(part: Id, next: Id): void {
      const h = store.get(part).parent;
      if (h === null) {
        throw new EngineError('This shape is not part of another');
      }
      const i = store.get(h).children.indexOf(part);
      for (const k of ['position/x', 'position/y', 'width', 'height', 'rotation', 'scale/x', 'scale/y']) {
        store.setProp(next, `shape/${k}`, ev().raw(part, `shape/${k}`));
      }
      this.removeSubshape(h, i);
      this.insertSubshape(h, next, i);
      B().destroy(part);
    },
    /** The part that handles on the picture move instead of the whole. Not saved. */
    setActiveSubshape(id: Id, part: Id | null): void {
      const s = whole(id);
      if (part !== null && !store.get(s).children.includes(part)) {
        throw new EngineError('This is not a part of the combination');
      }
      active.clear();
      if (part !== null) {
        active.set(id, part);
        if (!B().isSelected(id)) {
          store.select([id]);
        }
      }
      store.emit('state');
    },
    getActiveSubshape(id: Id): Id | null {
      const p = active.get(id);
      return p !== undefined && B().isSelected(id) && store.has(p) ? p : null;
    },
    isLineOrigin(id: Id): boolean {
      const s = store.get(id).shape;
      return s !== null && type(s) === 'shape/line';
    },

    // --- letters ---
    setTextScriptStyle(id: Id | Id[], v: ScriptStyle, from?: number, to?: number): void {
      for (const x of many(id)) {
        span(x, 'script', v, from, to);
      }
    },
    getTextScriptStyles(id: Id, from?: number, to?: number): ScriptStyle[] {
      return values(id, 'script', 'Normal' as ScriptStyle, from, to);
    },
    /** Up from the line, in pixels, or down when below zero. */
    setTextBaselineShift(id: Id | Id[], v: number, from?: number, to?: number): void {
      for (const x of many(id)) {
        span(x, 'shift', v, from, to);
      }
    },
    getTextBaselineShifts(id: Id, from?: number, to?: number): number[] {
      return values(id, 'shift', 0, from, to);
    },
    /** Letters wider or narrower than drawn: 1 is as they are. */
    setTextHorizontalScale(id: Id | Id[], v: number, from?: number, to?: number): void {
      if (!(v >= 0.01 && v <= 10)) {
        throw new EngineError('Letters can be 0.01 to 10 times as wide');
      }
      for (const x of many(id)) {
        span(x, 'stretch', v, from, to);
      }
    },
    getTextHorizontalScales(id: Id, from?: number, to?: number): number[] {
      return values(id, 'stretch', 1, from, to);
    },
    /** Features of the font by their four letters, such as `smcp` or `ss01`. */
    setTextOpenTypeFeatures(id: Id | Id[], v: FontAxis[], from?: number, to?: number): void {
      if (!v.every((f) => /^[ -~]{4}$/.test(f.tag))) {
        throw new EngineError('A feature has a name of four letters');
      }
      for (const x of many(id)) {
        span(x, 'features', v, from, to);
      }
    },
    getTextOpenTypeFeatures(id: Id, from?: number, to?: number): FontAxis[][] {
      return values(id, 'features', [] as FontAxis[], from, to);
    },
    /** Axes of a variable font, such as `wght` or `wdth`. */
    setTextVariationAxes(id: Id | Id[], v: FontAxis[], from?: number, to?: number): void {
      for (const x of many(id)) {
        span(x, 'axes', v, from, to);
      }
    },
    getTextVariationAxes(id: Id, from?: number, to?: number): FontAxis[][] {
      return values(id, 'axes', [] as FontAxis[], from, to);
    },
    setTextAllowedTypefaces(id: Id, names: string[]): void {
      text(id);
      if (names.length) {
        B().setMetadata(id, 'text/fonts', JSON.stringify(names));
      } else if (B().hasMetadata(id, 'text/fonts')) {
        B().removeMetadata(id, 'text/fonts');
      }
    },
    getTextAllowedTypefaces(id: Id): string[] {
      text(id);
      return B().hasMetadata(id, 'text/fonts')
        ? (JSON.parse(B().getMetadata(id, 'text/fonts')) as string[])
        : [];
    },
  };
}
const active = new Map<Id, Id>();
export type BlockFiner = ReturnType<typeof blockFiner>;
