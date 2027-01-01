/** Shapes and lines on the timeline: joined, cut out of one another, taken apart into points, and text set along them. */
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import { type Matrix, multiply } from '../document/evaluator';
import type { SceneEngine } from '../engine';
import {
  type BooleanOperation,
  boundsOf,
  combinePaths,
  type Contour,
  contoursOf,
  type Curve,
  curveFor,
  dataOf,
  dataOfShape,
  moveContours,
} from './vector';
import { mould } from './outline';
import type { Color, DesignBlockId } from '../document/types';

type Id = DesignBlockId;
const BENDS = /\/(offset|round_corners|pucker_bloat|twist|zigzag)$/;
export class Figures {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private get b() {
    return this.engine.block;
  }

  private get ev() {
    return this.engine.runtime.evaluator;
  }

  private when(id: Id): number {
    return Math.min(this.ev.end(id) - 1e-3, Math.max(this.ev.start(id), this.edits.now()));
  }

  /** A clip whose outline can be used: a shape, or a picture cut to one. */
  is(id: Id): boolean {
    return (
      this.b.isValid(id) &&
      this.b.getType(id).endsWith('/graphic') &&
      this.b.getShape(id) !== null &&
      !this.b.getType(this.b.getShape(id)!).endsWith('/line')
    );
  }

  /** The outline of a clip in the pixels of its own box. */
  outline(id: Id, plain = false): string {
    const at = this.when(id);
    const { width, height } = this.ev.size(id, at);
    const t = at - this.ev.start(id);
    const shape = this.b.getShape(id);
    const type = shape === null ? '' : this.ev.block(shape).type;
    const d = (): string => dataOfShape(this.ev, shape, t, width, height);
    return plain
      ? d()
      : (mould(
          this.ev,
          [...(shape === null ? [] : this.ev.block(shape).modifiers), ...this.ev.block(id).modifiers],
          t,
          d,
          width,
          height,
          /polygon|star|vector_path/.test(type) ? this.ev.num(shape!, `${type}/cornerRadius`, t) : 0,
        ) ?? d());
  }

  /** @internal */
  solid(id: Id): Contour[] {
    return contoursOf(this.outline(id));
  }

  /** Lowest first, as they lie on the page. */
  sorted(ids: readonly Id[]): Id[] {
    const { b } = this;
    const list = [...new Set(ids)];
    if (!list.length || !list.every((id) => this.is(id))) {
      throw new EngineError('Pick two or more shapes to combine');
    }
    const depth = (id: Id): number[] => {
      const out: number[] = [];
      for (let at: Id | null = id; at !== null;) {
        const p: Id | null = b.getParent(at);
        if (p !== null) {
          out.unshift(b.getChildren(p).indexOf(at));
        }
        at = p;
      }
      return out;
    };
    return list
      .map((id) => ({ id, d: depth(id) }))
      .sort((x, y) => {
        for (let i = 0; i < Math.max(x.d.length, y.d.length); i++) {
          const v = (x.d[i] ?? -1) - (y.d[i] ?? -1);
          if (v) {
            return v;
          }
        }
        return 0;
      })
      .map((x) => x.id);
  }

  around(ids: readonly Id[]): { x: number; y: number; width: number; height: number } {
    return boundsOf(
      ids.flatMap((id) => moveContours(this.solid(id), this.ev.worldMatrix(id, this.when(id)))),
    );
  }

  /** What a compound shape covers, in its own pixels. */
  frameOf(shape: Id): { x: number; y: number; width: number; height: number } {
    const { ev } = this;
    return boundsOf(
      contoursOf(
        dataOfShape(
          ev,
          shape,
          0,
          ev.raw<number>(shape, 'shape/compound/width'),
          ev.raw<number>(shape, 'shape/compound/height'),
        ),
      ),
    );
  }

  /** Give a clip another shape and put it upright into a frame on the page. */
  stand(id: Id, box: { x: number; y: number; width: number; height: number }, shape: Id): void {
    const { b, ev } = this;
    const parent = b.getParent(id);
    const home: Matrix = parent === null ? [1, 0, 0, 1, 0, 0] : ev.worldMatrix(parent, this.when(id));
    const old = b.getShape(id);
    b.setShape(id, shape);
    if (old !== null && b.isValid(old)) {
      b.destroy(old);
    }
    this.upright(id, box, home);
    for (const m of [...b.getModifiers(id)]) {
      if (BENDS.test(b.getType(m))) {
        b.removeModifier(id, b.getModifiers(id).indexOf(m));
        b.destroy(m);
      }
    }
  }

  private upright(
    keep: Id,
    box: { x: number; y: number; width: number; height: number },
    home: Matrix,
  ): void {
    const { b } = this;
    for (const k of [
      'rotation',
      'transform/skew',
      'transform/scale/x',
      'transform/scale/y',
      'position/x',
      'position/y',
      'width',
      'height',
      'flip/horizontal',
      'flip/vertical',
    ]) {
      if (b.getTimedKeyframes(keep, k).length) {
        b.removeKeyframes(keep, k);
      }
    }
    b.setFloat(keep, 'rotation', 0);
    b.setFloat(keep, 'transform/skew', 0);
    b.setFloat(keep, 'transform/scale/x', 1);
    b.setFloat(keep, 'transform/scale/y', 1);
    b.setBool(keep, 'flip/horizontal', false);
    b.setBool(keep, 'flip/vertical', false);
    b.setWidthMode(keep, 'Absolute');
    b.setHeightMode(keep, 'Absolute');
    b.setWidth(keep, box.width);
    b.setHeight(keep, box.height);
    b.setPosition(keep, box.x - home[4], box.y - home[5]);
  }

  // --- points ---
  /** Turn a rectangle, a star or anything else into a path, so its points can be moved. It looks the same. */
  toPath(id: Id): void {
    const { b } = this;
    const old = b.getShape(id);
    if (old === null) {
      throw new EngineError('This clip has no shape');
    }
    if (b.getType(old).endsWith('/vector_path')) {
      return;
    }
    const at = this.when(id);
    const { width, height } = this.ev.size(id, at);
    const type = b.getType(old);
    const corner = /polygon|star/.test(type)
      ? this.ev.num(old, `${type.slice(type.indexOf('shape/'))}/cornerRadius`, at - this.ev.start(id))
      : 0;
    this.draw(id, contoursOf(this.outline(id, true)), width, height);
    if (corner) {
      b.setFloat(b.getShape(id)!, 'shape/vector_path/cornerRadius', corner);
    }
  }

  private draw(id: Id, list: readonly Contour[], width: number, height: number): void {
    const { b } = this;
    const s = b.createShape('vector_path', true);
    const old = b.getShape(id);
    b.setString(s, 'shape/vector_path/path', dataOf(list));
    b.setFloat(s, 'shape/vector_path/width', Math.max(0.01, width));
    b.setFloat(s, 'shape/vector_path/height', Math.max(0.01, height));
    b.setShape(id, s);
    if (old !== null && b.isValid(old)) {
      b.destroy(old);
    }
  }

  /** The points of a path, in the pixels of its block. */
  points(id: Id): Contour[] {
    const { b } = this;
    if (b.getType(id).endsWith('/text')) {
      const d = b.getString(id, 'text/path');
      return d ? contoursOf(d) : [];
    }
    return contoursOf(this.outline(id, true));
  }

  /** Put changed points back. The box grows or shrinks with the shape, and nothing on screen jumps. */
  setPoints(id: Id, list: readonly Contour[]): void {
    const { b, ev } = this;
    if (b.getType(id).endsWith('/text')) {
      b.setString(id, 'text/path', dataOf(list));
      return;
    }
    const at = this.when(id);
    const t = at - ev.start(id);
    const m = ev.localMatrix(id, at);
    const box = boundsOf(list);
    const w = Math.max(1, box.width);
    const h = Math.max(1, box.height);
    this.draw(id, moveContours(list, [1, 0, 0, 1, -box.x, -box.y]), w, h);
    if (b.getWidthMode(id) !== 'Absolute') {
      b.setWidthMode(id, 'Absolute');
    }
    if (b.getHeightMode(id) !== 'Absolute') {
      b.setHeightMode(id, 'Absolute');
    }
    b.setWidth(id, w);
    b.setHeight(id, h);
    const now = ev.localMatrix(id, at);
    const want = [m[0] * box.x + m[2] * box.y + m[4], m[1] * box.x + m[3] * box.y + m[5]] as const;
    for (const [k, d] of [
      ['position/x', want[0] - now[4]],
      ['position/y', want[1] - now[5]],
    ] as const) {
      this.edits.set(id, k, ev.num(id, k, t) + d);
    }
  }

  // --- shapes together ---
  /**
   * One shape out of several. For `Difference` the others are cut out of the lowest one, whose look stays; for the rest the
   * look of the highest one stays. The result takes the place and time of the one it looks like.
   */
  combine(ids: readonly Id[], op: BooleanOperation): Id {
    const { b, ev } = this;
    const list = [...new Set(ids)];
    if (list.length < 2 || !list.every((id) => this.is(id))) {
      throw new EngineError('Pick two or more shapes to combine');
    }
    const order = this.sorted(list);
    const keep = op === 'Difference' ? order[0]! : order[order.length - 1]!;
    const time = this.when(keep);
    const toPage = (id: Id): string =>
      dataOf(moveContours(contoursOf(this.outline(id)), ev.worldMatrix(id, this.when(id))));
    const d = combinePaths(order.map(toPage), op);
    const all = contoursOf(d);
    if (!all.length) {
      throw new EngineError('Nothing would be left of these shapes');
    }
    const box = boundsOf(all);
    const parent = b.getParent(keep);
    const home: Matrix = parent === null ? [1, 0, 0, 1, 0, 0] : ev.worldMatrix(parent, time);
    this.draw(keep, moveContours(all, [1, 0, 0, 1, -box.x, -box.y]), box.width, box.height);
    // It is drawn upright now: turning and stretching have become part of the outline.
    this.upright(keep, box, home);
    // What bent its outline is part of it now.
    for (const m of [...b.getModifiers(keep)]) {
      if (BENDS.test(b.getType(m))) {
        b.removeModifier(keep, b.getModifiers(keep).indexOf(m));
        b.destroy(m);
      }
    }
    for (const id of order) {
      if (id !== keep) {
        b.destroy(id);
      }
    }
    this.edits.tidy();
    return keep;
  }

  // --- SVG ---
  /** Blocks from the shapes of an SVG, in one group when there are several. Fills, outlines and opacity stay; what can't be a shape is refused. */
  fromSVG(source: string): Id {
    if (typeof DOMParser === 'undefined') {
      throw new EngineError('SVG files can only be taken apart in a browser');
    }
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    const root = doc.documentElement;
    if (doc.querySelector('parsererror') || root.localName !== 'svg') {
      throw new EngineError('This is not an SVG file');
    }
    const { b } = this;
    const made: Id[] = [];
    const view = (root.getAttribute('viewBox') ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const W = parseFloat(root.getAttribute('width') ?? '') || view[2] || 100;
    const H = parseFloat(root.getAttribute('height') ?? '') || view[3] || 100;
    const start: Matrix =
      view.length === 4 && view.every(Number.isFinite) && view[2]! > 0
        ? [W / view[2]!, 0, 0, H / view[3]!, (-view[0]! * W) / view[2]!, (-view[1]! * H) / view[3]!]
        : [1, 0, 0, 1, 0, 0];
    const rules = [...doc.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
    const classes = new Map<string, Record<string, string>>();
    for (const r of rules.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const sel of r[1]!.split(',')) {
        const s = sel.trim();
        classes.set(s, { ...classes.get(s), ...declared(r[2]!) });
      }
    }
    const walk = (el: Element, m: Matrix, look: Record<string, string>, opacity: number): void => {
      const tag = el.localName;
      if (
        [
          'defs',
          'title',
          'desc',
          'metadata',
          'style',
          'symbol',
          'linearGradient',
          'radialGradient',
          'clipPath',
          'mask',
          'marker',
          'pattern',
          'script',
        ].includes(tag)
      ) {
        return;
      }
      const own = {
        ...Object.fromEntries(
          [
            'fill',
            'stroke',
            'stroke-width',
            'fill-opacity',
            'stroke-opacity',
            'opacity',
            'display',
            'visibility',
            'color',
            'fill-rule',
          ].flatMap((k) => (el.hasAttribute(k) ? [[k, el.getAttribute(k)!]] : [])),
        ),
        ...classes.get(tag),
        ...Object.assign({}, ...[...el.classList].map((c) => classes.get(`.${c}`) ?? {})),
        ...(el.id ? classes.get(`#${el.id}`) : {}),
        ...declared(el.getAttribute('style') ?? ''),
      } as Record<string, string>;
      if (own.display === 'none' || own.visibility === 'hidden') {
        return;
      }
      const { opacity: _, ...rest } = own;
      const next = { ...look, ...rest };
      const here = multiply(m, transformOf(el.getAttribute('transform') ?? ''));
      const see = opacity * (own.opacity === undefined ? 1 : Number(own.opacity));
      if (['svg', 'g', 'a', 'switch'].includes(tag)) {
        for (const c of el.children) {
          walk(c, here, next, see);
        }
        return;
      }
      if (tag === 'use') {
        const to = doc.getElementById(
          (el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '').slice(1),
        );
        const x = Number(el.getAttribute('x') ?? 0);
        const y = Number(el.getAttribute('y') ?? 0);
        if (to && !to.contains(el)) {
          walk(to, multiply(here, [1, 0, 0, 1, x, y]), next, see);
        }
        return;
      }
      const d = drawn(el);
      if (d === null) {
        throw new EngineError(
          `This SVG has ${tag === 'text' ? 'text' : tag === 'image' ? 'a picture' : `a <${tag}>`} in it, which can’t become a shape`,
        );
      }
      if (!d) {
        return;
      }
      const list = moveContours(contoursOf(d), here);
      const box = boundsOf(list);
      const fill = paint(next.fill ?? '#000', next.color, doc);
      const line = paint(next.stroke ?? 'none', next.color, doc);
      const scale = Math.sqrt(Math.abs(here[0] * here[3] - here[1] * here[2]));
      const thick = (parseFloat(next['stroke-width'] ?? '1') || 0) * scale;
      if (!list.length || (!fill && !line)) {
        return;
      }
      const id = b.create('graphic', true);
      this.draw(id, moveContours(list, [1, 0, 0, 1, -box.x, -box.y]), box.width, box.height);
      b.setSize(id, Math.max(0.5, box.width), Math.max(0.5, box.height));
      b.setPosition(id, box.x, box.y);
      const f = b.createFill('color', true);
      b.setFill(id, f);
      if (fill) {
        b.setColor(f, 'fill/color/value', { ...fill, a: fill.a * Number(next['fill-opacity'] ?? 1) });
      } else {
        b.setFillEnabled(id, false);
      }
      if (line && thick > 0) {
        b.setStrokeEnabled(id, true);
        b.setStrokeWidth(id, thick);
        b.setStrokeColor(id, { ...line, a: line.a * Number(next['stroke-opacity'] ?? 1) });
      }
      b.setOpacity(id, Math.min(1, Math.max(0, see)));
      b.setName(id, el.id || 'Shape');
      made.push(id);
    };
    walk(root, start, {}, 1);
    if (!made.length) {
      throw new EngineError('There is nothing to see in this SVG');
    }
    if (made.length === 1) {
      return made[0]!;
    }
    const g = b.create('group', true);
    for (const id of made) {
      b.appendChild(g, id);
    }
    b.setSize(g, W, H);
    b.setName(g, 'Shapes');
    return g;
  }

  /** Take the SVG a clip shows apart into shapes, in the same place and for the same time. */
  async explode(id: Id): Promise<Id> {
    const { b, ev } = this;
    const fill = b.getType(id).endsWith('/graphic') ? b.getFill(id) : null;
    const uri =
      fill !== null && b.getType(fill).endsWith('/image') ? b.getString(fill, 'fill/image/imageFileURI') : '';
    if (!uri) {
      throw new EngineError('This clip doesn’t show an SVG');
    }
    const made = this.fromSVG(await (await fetch(this.engine.editor.getAbsoluteURI(uri))).text());
    const at = this.when(id);
    const { width, height } = ev.size(id, at);
    const track = b.getParent(id)!;
    const start = ev.start(id);
    const length = ev.duration(id);
    const w = b.getWidth(made) || 1;
    const h = b.getHeight(made) || 1;
    const k = Math.min(width / w, height / h);
    const place = b.getChildren(track).indexOf(id);
    b.insertChild(track, made, place);
    b.setDuration(made, length);
    if (b.getType(made).endsWith('/group')) {
      for (const c of b.getChildren(made)) {
        b.setDuration(c, length);
      }
    }
    if (!ev.isAutoTrack(track)) {
      this.edits.startAt(made, start);
    }
    const x = ev.num(id, 'position/x', at - start) + (width - w * k) / 2;
    const y = ev.num(id, 'position/y', at - start) + (height - h * k) / 2;
    if (b.getType(made).endsWith('/group')) {
      for (const c of b.getChildren(made)) {
        b.setSize(c, b.getWidth(c) * k, b.getHeight(c) * k);
        b.setPosition(c, b.getPositionX(c) * k, b.getPositionY(c) * k);
        if (b.isStrokeEnabled(c)) {
          b.setStrokeWidth(c, b.getStrokeWidth(c) * k);
        }
      }
    }
    b.setSize(made, w * k, h * k);
    b.setPosition(
      made,
      x + (b.getType(made).endsWith('/group') ? 0 : b.getPositionX(made) * k),
      y + (b.getType(made).endsWith('/group') ? 0 : b.getPositionY(made) * k),
    );
    b.setFloat(made, 'rotation', ev.num(id, 'rotation', at - start));
    b.setName(made, b.getName(id) || 'Shapes');
    b.destroy(id);
    return made;
  }

  // --- text on a line ---
  /** Set a text along a ready-made curve that fits it, or on straight lines again with null. Its middle stays where it is. */
  curve(id: Id, kind: Curve | null): void {
    const { b, ev } = this;
    if (!b.getType(id).endsWith('/text')) {
      throw new EngineError('Only text can follow a line');
    }
    const at = this.when(id);
    const t = at - ev.start(id);
    const old = ev.size(id, at);
    const middle = [
      ev.num(id, 'position/x', t) + old.width / 2,
      ev.num(id, 'position/y', t) + old.height / 2,
    ] as const;
    b.setString(id, 'text/path', '');
    b.setWidthMode(id, 'Auto');
    b.setHeightMode(id, 'Auto');
    let size = ev.size(id, at);
    if (kind) {
      const c = curveFor(kind, size.width, ev.num(id, 'text/fontSize', t));
      b.setString(id, 'text/path', c.path);
      b.setWidthMode(id, 'Absolute');
      b.setHeightMode(id, 'Absolute');
      b.setWidth(id, c.width);
      b.setHeight(id, c.height);
      b.setFloat(id, 'text/pathOffset', 0);
      b.setBool(id, 'text/pathFlipped', false);
      size = c;
    }
    for (const [k, v] of [
      ['position/x', middle[0] - size.width / 2],
      ['position/y', middle[1] - size.height / 2],
    ] as const) {
      this.edits.set(id, k, v);
    }
  }
}
const declared = (s: string): Record<string, string> =>
  Object.fromEntries(
    s
      .split(';')
      .map((d) => {
        const i = d.indexOf(':');
        return i < 0
          ? null
          : [
              d.slice(0, i).trim(),
              d
                .slice(i + 1)
                .replace('!important', '')
                .trim(),
            ];
      })
      .filter((x): x is [string, string] => !!x?.[0]),
  );
/** `translate(…) rotate(…)` and the rest, as one matrix. */
export function transformOf(s: string): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of s.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = args!
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const r = ((v[0] ?? 0) * Math.PI) / 180;
    const c = Math.cos(r);
    const i = Math.sin(r);
    const next: Matrix | null =
      name === 'matrix'
        ? (v as unknown as Matrix)
        : name === 'translate'
          ? [1, 0, 0, 1, v[0]!, v[1] ?? 0]
          : name === 'scale'
            ? [v[0]!, 0, 0, v[1] ?? v[0]!, 0, 0]
            : name === 'rotate'
              ? multiply(
                  [1, 0, 0, 1, v[1] ?? 0, v[2] ?? 0],
                  multiply([c, i, -i, c, 0, 0], [1, 0, 0, 1, -(v[1] ?? 0), -(v[2] ?? 0)]),
                )
              : name === 'skewX'
                ? [1, 0, Math.tan(r), 1, 0, 0]
                : name === 'skewY'
                  ? [1, Math.tan(r), 0, 1, 0, 0]
                  : null;
    if (next) {
      m = multiply(m, next);
    }
  }
  return m;
}
function drawn(el: Element): string | null {
  const v = (k: string, d = 0): number => {
    const x = parseFloat(el.getAttribute(k) ?? '');
    return Number.isFinite(x) ? x : d;
  };
  const points = (): string =>
    (el.getAttribute('points') ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .reduce((s, n, i) => s + (i % 2 ? ` ${n}` : `${i ? 'L' : 'M'}${n}`), '');
  switch (el.localName) {
    case 'path':
      return el.getAttribute('d') ?? '';
    case 'line':
      return `M${v('x1')} ${v('y1')}L${v('x2')} ${v('y2')}`;
    case 'polyline':
      return points();
    case 'polygon':
      return points() ? `${points()}Z` : '';
    case 'circle':
    case 'ellipse': {
      const rx = v('r') || v('rx');
      const ry = v('r') || v('ry') || rx;
      const x = v('cx');
      const y = v('cy');
      return rx ? `M${x - rx} ${y}A${rx} ${ry} 0 0 1 ${x + rx} ${y}A${rx} ${ry} 0 0 1 ${x - rx} ${y}Z` : '';
    }
    case 'rect': {
      const w = v('width');
      const h = v('height');
      const x = v('x');
      const y = v('y');
      const rx = Math.min(w / 2, v('rx', v('ry')));
      const ry = Math.min(h / 2, v('ry', v('rx')));
      return !w || !h
        ? ''
        : rx
          ? `M${x + rx} ${y}L${x + w - rx} ${y}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}L${x + w} ${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}L${x + rx} ${y + h}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}L${x} ${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
          : `M${x} ${y}L${x + w} ${y}L${x + w} ${y + h}L${x} ${y + h}Z`;
    }
    default:
      return null;
  }
}
/** A color, or null for none. A gradient gives its first color. */
function paint(s: string, current: string | undefined, doc: Document): Color | null {
  if (s === 'none' || s === 'transparent') {
    return null;
  }
  const ref = /url\(["']?#([^"')]+)/.exec(s);
  if (ref) {
    const stop = doc.getElementById(ref[1]!)?.querySelector('stop');
    const c =
      stop && (declared(stop.getAttribute('style') ?? '')['stop-color'] ?? stop.getAttribute('stop-color'));
    return c ? paint(c, current, doc) : { r: 0.5, g: 0.5, b: 0.5, a: 1 };
  }
  const x = new OffscreenCanvas(1, 1).getContext('2d')!;
  x.fillStyle = '#000';
  x.fillStyle = s === 'currentColor' ? (current ?? '#000') : s;
  const v = x.fillStyle as string;
  const h = /^#(..)(..)(..)$/.exec(v);
  if (h) {
    return { r: parseInt(h[1]!, 16) / 255, g: parseInt(h[2]!, 16) / 255, b: parseInt(h[3]!, 16) / 255, a: 1 };
  }
  const n = v.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 1];
  return { r: n[0]! / 255, g: n[1]! / 255, b: n[2]! / 255, a: n[3] ?? 1 };
}
