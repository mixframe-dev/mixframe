/** The wider vocabulary of the API: calls that combine what the engine already does. */
import { type BooleanOperation, contoursOf } from '../shapes/vector';
import type { JoinVideosOptions } from '../../media/video/join';
import type { AudioTrackInfo } from '../runtime';
import { checkSources, largest, readdress, SETS, setKey, type Source, urisOf } from '../document/source-sets';
import { BLANK, compact, embed } from './scene';
import { EngineError, NotSupportedError } from '../../core/errors';
import {
  type CustomShaderInputBinding,
  type CustomShaderProgramDefinition,
  learnShaders,
} from '../effects/shaders';
import type { SceneEngine } from '../engine';
import { CORNERS, onto, pinsOf, PLACES, type Quad } from '../canvas/perspective';
import { definitionOf } from '../document/schema';
import type { AssetResult } from './asset';
import type { ExportImageOptions, ExportVideoOptions } from '../runtime';
import type {
  Block,
  Color,
  DesignBlockId,
  GradientColorStop,
  SceneState,
  Vec2,
  XYWH,
} from '../document/types';
import { transformPoint, invert } from '../document/evaluator';

type Id = DesignBlockId;
export interface DominantColor {
  r: number;
  g: number;
  b: number;
  weight: number;
}
const list = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);
const COPIED = 'nle-blocks';
const sameColor = (a: Color, b: Color): boolean =>
  (['r', 'g', 'b', 'a'] as const).every((k) => Math.abs((a[k] ?? 1) - (b[k] ?? 1)) < 1 / 512);
const wholeText = (from?: number): void => {
  if (from !== undefined && from > 0) {
    throw new NotSupportedError('This text style applies to the whole text, not to a part of it');
  }
};
const isColor = (v: unknown): v is Color => !!v && typeof v === 'object' && 'r' in v && 'g' in v && 'b' in v;

export function blockMore(engine: SceneEngine) {
  const B = () => engine.block;
  const ev = () => engine.runtime.evaluator;
  const store = engine.store;
  const E = () => engine.edits;
  const page = (id: Id): Id => {
    const p = ev().page(id);
    if (p === null) {
      throw new EngineError('This block is not on a page');
    }
    return p;
  };
  const now = (id: Id): number => E().now() - ev().start(id);
  /** Every color in a block and what is inside it, with a way to change each. */
  const colors = (id: Id): { owner: Id; block: Id; color: Color; set(c: Color): void }[] => {
    const out: ReturnType<typeof colors> = [];
    const visit = (o: Id): void => {
      const b = store.get(o);
      const on = (k: string): boolean => ev().raw<boolean>(o, k) !== false;
      const take = (block: Id, key: string): void => {
        const c = ev().raw<Color>(block, key);
        if (isColor(c)) {
          out.push({ owner: o, block, color: c, set: (v) => B().setColor(block, key, v) });
        }
      };
      if (b.fill !== null && on('fill/enabled')) {
        const f = b.fill;
        const type = store.get(f).type;
        if (type === 'fill/color') {
          take(f, 'fill/color/value');
        } else if (type.startsWith('fill/gradient')) {
          ev()
            .raw<GradientColorStop[]>(f, 'fill/gradient/colors')
            .forEach((s, i) =>
              out.push({
                owner: o,
                block: f,
                color: s.color,
                set: (c) =>
                  B().setGradientColorStops(
                    f,
                    'fill/gradient/colors',
                    B()
                      .getGradientColorStops(f, 'fill/gradient/colors')
                      .map((x, j) => (j === i ? { ...x, color: c } : x)),
                  ),
              }),
            );
        }
      }
      if (b.type === 'text') {
        B()
          .getTextRuns(o)
          .forEach((r) => {
            if (r.color) {
              const { from, to } = r as { from: number; to: number };
              out.push({ owner: o, block: o, color: r.color, set: (c) => B().setTextColor(o, c, from, to) });
            }
          });
      }
      for (const [key, sw] of [
        ['stroke/color', 'stroke/enabled'],
        ['dropShadow/color', 'dropShadow/enabled'],
        ['backgroundColor/color', 'backgroundColor/enabled'],
      ] as const) {
        if (definitionOf(b.type, key) && ev().raw<boolean>(o, sw)) {
          take(o, key);
        }
      }
      b.children.forEach(visit);
    };
    visit(id);
    return out;
  };
  const text = (ids: Id | Id[], from: number | undefined, key: string, value: unknown): void => {
    wholeText(from);
    for (const id of list(ids)) {
      if (store.get(id).type !== 'text') {
        throw new EngineError('This is not a text');
      }
      engine.asset.setAny(id, key, value);
    }
  };
  const spread = (ids: Id[], axis: 'x' | 'y'): void => {
    const size = axis === 'x' ? 'width' : 'height';
    const boxes = ids
      .map((id) => ({ id, box: ev().bounds(id, E().now()) }))
      .sort((a, b) => a.box[axis] + a.box[size] / 2 - b.box[axis] - b.box[size] / 2);
    if (ids.length < 3) {
      throw new EngineError('Pick three or more blocks to spread out');
    }
    const first = boxes[0]!.box;
    const last = boxes[boxes.length - 1]!.box;
    const room = last[axis] + last[size] - first[axis] - boxes.reduce((s, b) => s + b.box[size], 0);
    const gap = room / (boxes.length - 1);
    let at = first[axis];
    for (const { id, box } of boxes) {
      B().setFloat(id, `position/${axis}`, B().getFloat(id, `position/${axis}`) + at - box[axis]);
      at += box[size] + gap;
    }
  };
  const revive = (content: string): Id[] => {
    let data: {
      format?: string;
      roots?: Id[];
      blocks?: (Partial<Block> & { id: Id })[];
      files?: Record<string, string>;
    };
    try {
      data = JSON.parse(content);
    } catch {
      throw new EngineError('These are not saved blocks');
    }
    if (data.format !== COPIED || !Array.isArray(data.roots) || !Array.isArray(data.blocks)) {
      throw new EngineError('These are not saved blocks');
    }
    const blocks = Object.fromEntries(
      data.blocks.map((b) => [
        b.id,
        {
          ...BLANK,
          ...b,
          props: Object.fromEntries(
            Object.entries(b.props ?? {}).map(([k, v]) => [k, readdress(k, v, (u) => data.files?.[u] ?? u)]),
          ),
        } as Block,
      ]),
    );
    for (const b of Object.values(blocks)) {
      if (b.matte && !blocks[b.matte.source]) {
        b.matte = null;
      }
      if (b.transformParent !== null && !blocks[b.transformParent]) {
        b.transformParent = null;
      }
    }
    learnShaders(Object.values(blocks));
    return data.roots.map((r) => B().revive(blocks as Record<number, Block>, r));
  };
  const pack = (ids: Id[]): { format: string; roots: Id[]; blocks: Partial<Block>[] } => {
    const seen = new Set<Id>();
    const add = (id: Id): void => {
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
      const b = store.get(id);
      for (const c of [
        b.fill,
        b.strokeFill ?? null,
        b.shape,
        b.blur,
        b.inAnimation,
        b.loopAnimation,
        b.outAnimation,
        b.transition,
        b.headTransition,
        b.tailTransition,
        ...b.effects,
        ...b.modifiers,
        ...b.children,
      ]) {
        if (c !== null) {
          add(c);
        }
      }
    };
    ids.forEach(add);
    return { format: COPIED, roots: ids, blocks: [...seen].map((x) => compact(store.get(x))) };
  };
  const fetched = async (url: string): Promise<string> => {
    const r = await fetch(engine.editor.getAbsoluteURI(url));
    if (!r.ok) {
      throw new EngineError(`Could not load ${url} (${r.status})`);
    }
    return r.text();
  };
  const words = (id: Id): void => {
    if (store.get(id).type !== 'text') {
      throw new EngineError('This is not a text');
    }
  };
  let hovered: Id | null = null;
  const under = (id: Id): Id[] => store.get(id).children.flatMap((c) => [c, ...under(c)]);
  const soundsOf = (id: Id): AudioTrackInfo[] => {
    const fill = store.get(id).type === 'graphic' ? store.get(id).fill : id;
    if (fill === null || store.get(fill).type !== 'fill/video') {
      throw new EngineError('This is not a video fill');
    }
    const l = engine.runtime.sounds(B().getString(fill, 'fill/video/fileURI'));
    if (!l) {
      throw new EngineError('The video has not been read yet. Wait for `forceLoadAVResource` first');
    }
    if (!l.length) {
      throw new EngineError('This video has no sound');
    }
    return l.map((t) => ({ ...t }));
  };
  /** Masks and text animators sit among a block's other modifiers; their numbering counts only their own kind. */
  const part = (id: Id, kind: 'mask' | 'text'): Id[] => {
    if (kind === 'mask' ? !B().supportsModifiers(id) : store.get(id).type !== 'text') {
      throw new EngineError(`This block cannot have ${kind === 'mask' ? 'masks' : 'text animators'}`);
    }
    return store.get(id).modifiers.filter((m) => store.get(m).type === `modifier/${kind}`);
  };
  const insert = (id: Id, m: Id, index: number, kind: 'mask' | 'text'): void => {
    const now = part(id, kind);
    if (store.get(m).type !== `modifier/${kind}`) {
      throw new EngineError(`This is not a ${kind === 'mask' ? 'mask' : 'text animator'}`);
    }
    if (!(index >= 0 && index <= now.length)) {
      throw new EngineError(`There is no place ${index}`);
    }
    const all = store.get(id).modifiers.filter((x) => x !== m);
    const next = now.filter((x) => x !== m)[index];
    all.splice(next === undefined ? all.length : all.indexOf(next), 0, m);
    store.patch(id, { modifiers: all });
  };
  const drop = (id: Id, index: number, kind: 'mask' | 'text'): void => {
    const m = part(id, kind)[index];
    if (m === undefined) {
      throw new EngineError(`No entry at index ${index}`);
    }
    store.patch(id, { modifiers: store.get(id).modifiers.filter((x) => x !== m) });
  };
  const add = async (
    id: Id,
    property: string,
    uri: string,
    read: (uri: string) => Promise<{ width: number; height: number; duration?: number }>,
    signal?: AbortSignal,
  ): Promise<void> => {
    const [t, k] = B().resolve(id, property);
    const file = SETS[setKey(store.get(t).type, k)]!;
    const { width, height, duration } = await read(uri);
    const main = ev().raw<string>(t, file);
    let now = ev().raw<never>(t, k) as Source[];
    // The file that was there is the first of the sizes.
    if (!now.length && main && main !== uri) {
      const s = await read(main);
      now = [{ uri: main, width: s.width, height: s.height }];
    }
    signal?.throwIfAborted();
    if (!store.has(t)) {
      return;
    }
    if (!width) {
      throw new EngineError('This file has no picture');
    }
    const next = [...now.filter((s) => s.width !== width), { uri, width, height }];
    store.setProp(t, k, next as never);
    const top = largest(next)!;
    store.setProp(t, file, top.uri);
    if (k === 'fill/video/sourceSet') {
      store.setProp(t, 'fill/video/width', top.width);
      store.setProp(t, 'fill/video/height', top.height);
      if (top.uri === uri && duration) {
        store.setProp(t, 'fill/video/totalDuration', duration);
      }
    }
  };

  return {
    // --- perspective ---
    /** Pin the corners to eight numbers in the parent's coordinates: x and y of the top left, top right, bottom right and bottom left. */
    setCornerPin(id: Id, quad: number[]): void {
      if (quad.length !== 8 || !quad.every(Number.isFinite)) {
        throw new EngineError(
          'A corner pin takes eight numbers: x and y for each corner, clockwise from the top left',
        );
      }
      const { width, height } = ev().size(id, E().now());
      const back = invert(ev().localMatrix(id, E().now()));
      const own = [0, 1, 2, 3].map((i) => {
        const p = transformPoint(back, quad[i * 2]!, quad[i * 2 + 1]!);
        return [p.x, p.y] as const;
      });
      if (!onto(width, height, own as unknown as Quad)) {
        throw new EngineError('Those corners do not make a surface');
      }
      B().setBool(id, 'pin/enabled', true);
      own.forEach(([x, y], i) => {
        B().setFloat(id, `pin/${CORNERS[i]!}/x`, x / width - PLACES[i]![0]);
        B().setFloat(id, `pin/${CORNERS[i]!}/y`, y / height - PLACES[i]![1]);
      });
    },
    getCornerPin(id: Id): number[] {
      const { width, height } = ev().size(id, E().now());
      const m = ev().localMatrix(id, E().now());
      const q = B().hasCornerPin(id)
        ? pinsOf(ev(), id, now(id), width, height)
        : PLACES.map(([x, y]) => [x * width, y * height] as const);
      return q.flatMap(([x, y]) => {
        const p = transformPoint(m, x, y);
        return [p.x, p.y];
      });
    },
    hasCornerPin(id: Id): boolean {
      return (
        !!definitionOf(store.get(id).type, 'pin/enabled') &&
        ev().raw<boolean>(id, 'pin/enabled') &&
        CORNERS.some((c) => ['x', 'y'].some((k) => Math.abs(ev().num(id, `pin/${c}/${k}`, now(id))) > 1e-6))
      );
    },
    resetCornerPin(id: Id): void {
      E().unpin(id);
    },

    // --- parts of a scene on their own ---
    /** Blocks as text, to put into this or another scene later. */
    async saveToString(ids: Id[]): Promise<string> {
      return JSON.stringify(pack(ids));
    },
    /** The same with every media file inside. */
    async saveToArchive(ids: Id[]): Promise<Blob> {
      const data = pack(ids) as ReturnType<typeof pack> & { files?: Record<string, string> };
      data.files = await embed(data.blocks, (u) => engine.editor.getAbsoluteURI(u));
      return new Blob([JSON.stringify(data)], { type: 'application/json' });
    },
    /** Bring saved blocks back. They belong to nothing until they are placed with `appendChild`. */
    async loadFromString(content: string): Promise<Id[]> {
      return revive(content);
    },
    async loadFromURL(url: string): Promise<Id[]> {
      return revive(await fetched(url));
    },
    async loadFromArchiveURL(url: string): Promise<Id[]> {
      return revive(await fetched(url));
    },

    // --- shaders of your own ---
    /** Add a program to the scene. It is compiled first, so a mistake throws here. */
    registerCustomShaderProgram(id: string, definition: CustomShaderProgramDefinition): void {
      E().shaders.register(id, definition);
    },
    /** Change a program and every block that runs it. Settings keep their values by name. */
    replaceCustomShaderProgram(id: string, definition: CustomShaderProgramDefinition): void {
      E().shaders.replace(id, definition);
    },
    getCustomShaderProgram(id: string): CustomShaderProgramDefinition {
      return E().shaders.get(id).definition;
    },
    findAllCustomShaderPrograms(): string[] {
      return E()
        .shaders.list()
        .map((p) => p.id);
    },
    removeCustomShaderProgram(id: string): void {
      E().shaders.remove(id);
    },
    /** Give an effect (`custom_shader`) or a transition (`custom-shader`) a program. An empty id takes it away. */
    setCustomShaderProgram(blocks: Id | Id[], id: string): void {
      E().shaders.assign(blocks, id);
    },
    getCustomShaderProgramId(id: Id): string {
      return E().shaders.programOf(id);
    },
    /** Image fills for the channels that name one. */
    setCustomShaderInputs(blocks: Id | Id[], inputs: CustomShaderInputBinding[]): void {
      E().shaders.setInputs(blocks, inputs);
    },
    getCustomShaderInputs(id: Id): CustomShaderInputBinding[] {
      return E().shaders.inputs(id);
    },

    // --- components: an original, and copies that follow it ---
    convertToComponent(id: Id): void {
      engine.components.convert(id);
    },
    /** A copy that follows the original in everything it doesn't change for itself. It belongs to nothing until it is placed. */
    createInstance(component: Id): Id {
      return engine.components.instance(component);
    },
    getMainComponent(instance: Id): Id {
      const m = engine.components.main(instance);
      if (m === null) {
        throw new EngineError('This is not a copy of a component');
      }
      return m;
    },
    isComponent(id: Id): boolean {
      return engine.components.isComponent(id);
    },
    isInstance(id: Id): boolean {
      return engine.components.isInstance(id);
    },
    detachInstance(instance: Id): void {
      engine.components.detach(instance);
    },
    resetInstance(instance: Id): void {
      engine.components.reset(instance);
    },
    /** Give a property of something inside a component a name that its copies can set. */
    addComponentProperty(component: Id, name: string, target: Id, property: string): void {
      engine.components.publish(component, name, target, property);
    },
    findAllComponentProperties(component: Id): string[] {
      return engine.components.names(component);
    },
    getComponentProperty(instance: Id, name: string): string {
      return engine.components.read(instance, name);
    },
    setComponentProperty(instance: Id, name: string, value: string): void {
      engine.components.write(instance, name, value);
    },

    // --- layout ---
    isDistributable(ids: Id[]): boolean {
      return ids.length > 2 && B().isAlignable(ids);
    },
    /** Equal gaps between blocks. The outer two stay. */
    distributeHorizontally(ids: Id[]): void {
      spread(ids, 'x');
    },
    distributeVertically(ids: Id[]): void {
      spread(ids, 'y');
    },
    getScreenSpaceBoundingBoxXYWH(ids: Id[]): XYWH {
      const r = ids.map((id) => ev().bounds(id, E().now()));
      const k = engine.scene.getZoomLevel();
      const x = Math.min(...r.map((b) => b.x));
      const y = Math.min(...r.map((b) => b.y));
      return {
        x: x * k,
        y: y * k,
        width: (Math.max(...r.map((b) => b.x + b.width)) - x) * k,
        height: (Math.max(...r.map((b) => b.y + b.height)) - y) * k,
      };
    },
    getVec2(id: Id, property: string): Vec2 {
      return { x: B().getFloat(id, `${property}/x`), y: B().getFloat(id, `${property}/y`) };
    },
    setVec2(ids: Id | Id[], property: string, v: Vec2): void {
      for (const id of list(ids)) {
        B().setFloat(id, `${property}/x`, v.x);
        B().setFloat(id, `${property}/y`, v.y);
      }
    },
    hasTransformAnchor(id: Id): boolean {
      return ['x', 'y'].some((k) => ev().num(id, `transform/anchor/${k}`, now(id)) !== 0.5);
    },
    hasSameValue(ids: Id[], property: string): boolean {
      return new Set(ids.map((id) => JSON.stringify(ev().raw(id, property)))).size < 2;
    },
    enterGroup(id: Id): void {
      if (store.get(id).type !== 'group') {
        throw new EngineError('This is not a group');
      }
      if (E().isNest(id)) {
        E().enter(id);
        return;
      }
      const c = store.get(id).children[0];
      if (c !== undefined) {
        B().select(c);
      }
    },
    exitGroup(id: Id): void {
      const p = store.get(id).parent;
      if (p !== null && store.get(p).type === 'group') {
        B().select(p);
      } else {
        E().enter(null);
      }
    },
    isHovered(id: Id): boolean {
      return hovered === id;
    },
    setHovered(id: Id, on: boolean): void {
      hovered = on ? id : hovered === id ? null : hovered;
      store.emit('state');
    },

    // --- crop ---
    flipCropHorizontal(ids: Id | Id[]): void {
      for (const id of list(ids)) {
        B().setCropScaleX(id, -B().getCropScaleX(id));
      }
    },
    flipCropVertical(ids: Id | Id[]): void {
      for (const id of list(ids)) {
        B().setCropScaleY(id, -B().getCropScaleY(id));
      }
    },
    setCropAspectRatioLocked(ids: Id | Id[], locked: boolean): void {
      for (const id of list(ids)) {
        if (locked) {
          B().setMetadata(id, 'crop/locked', '1');
        } else if (B().hasMetadata(id, 'crop/locked')) {
          B().removeMetadata(id, 'crop/locked');
        }
      }
    },
    isCropAspectRatioLocked(id: Id): boolean {
      return B().hasMetadata(id, 'crop/locked');
    },
    canRevertToOriginalRatio(id: Id): boolean {
      const f = store.get(id).fill;
      return (
        f !== null &&
        (store.get(f).type === 'fill/video'
          ? ev().raw<number>(f, 'fill/video/width') > 0
          : store.get(f).type === 'fill/image' && !!ev().raw<string>(f, 'fill/image/imageFileURI'))
      );
    },

    // --- look ---
    getUsedColors(id: Id): Color[] {
      const out: Color[] = [];
      for (const { color } of colors(id)) {
        if (!out.some((c) => sameColor(c, color))) {
          out.push({ ...color });
        }
      }
      return out;
    },
    replaceColor(id: Id, from: Color, to: Color): void {
      for (const c of colors(id)) {
        if (sameColor(c.color, from)) {
          c.set({ ...to });
        }
      }
    },
    findBlocksByColor(id: Id, color: Color): Id[] {
      return [
        ...new Set(
          colors(id)
            .filter((c) => sameColor(c.color, color))
            .map((c) => c.owner),
        ),
      ];
    },
    /** The colors there is most of in the picture of a block, by weight. */
    async getDominantColors(
      id: Id,
      { count = 5, ignoreWhite = false }: { count?: number; ignoreWhite?: boolean } = {},
    ): Promise<DominantColor[]> {
      const p = page(id);
      const picture = await createImageBitmap(
        await engine.runtime.exportImage(p, { mimeType: 'image/png', targetHeight: 90, time: E().now() }),
      );
      const box =
        id === p
          ? { x: 0, y: 0, width: B().getWidth(p), height: B().getHeight(p) }
          : ev().bounds(id, E().now());
      const k = picture.height / B().getHeight(p);
      const c = new OffscreenCanvas(
        Math.max(1, Math.round(box.width * k)),
        Math.max(1, Math.round(box.height * k)),
      );
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(picture, -box.x * k, -box.y * k);
      picture.close();
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const points: number[][] = [];
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3]! < 128 || (ignoreWhite && Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 240)) {
          continue;
        }
        points.push([d[i]! / 255, d[i + 1]! / 255, d[i + 2]! / 255]);
      }
      if (!points.length) {
        return [];
      }
      const far = (a: number[], b: number[]): number =>
        (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2;
      const centers = [points[0]!];
      while (centers.length < count) {
        let best = points[0]!;
        let most = 0;
        for (const q of points) {
          const m = Math.min(...centers.map((x) => far(q, x)));
          if (m > most) {
            most = m;
            best = q;
          }
        }
        if (most < 1e-3) {
          break;
        }
        centers.push(best);
      }
      let sums: number[][] = [];
      for (let n = 0; n < 12; n++) {
        sums = centers.map(() => [0, 0, 0, 0]);
        for (const q of points) {
          let at = 0;
          for (let i = 1; i < centers.length; i++) {
            if (far(q, centers[i]!) < far(q, centers[at]!)) {
              at = i;
            }
          }
          const s = sums[at]!;
          s[0]! += q[0]!;
          s[1]! += q[1]!;
          s[2]! += q[2]!;
          s[3]!++;
        }
        sums.forEach((s, i) => {
          if (s[3]) {
            centers[i] = [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!];
          }
        });
      }
      return centers
        .map((x, i) => ({ r: x[0]!, g: x[1]!, b: x[2]!, weight: sums[i]![3]! / points.length }))
        .filter((x) => x.weight > 0)
        .sort((a, b) => b.weight - a.weight);
    },
    applyDropShadow(
      id: Id,
      o: { color?: Color; offset?: { x?: number; y?: number }; blurRadius?: { x?: number; y?: number } } = {},
    ): void {
      const b = B();
      b.setDropShadowEnabled(id, true);
      if (o.color) {
        b.setDropShadowColor(id, o.color);
      }
      if (o.offset?.x !== undefined) {
        b.setDropShadowOffsetX(id, o.offset.x);
      }
      if (o.offset?.y !== undefined) {
        b.setDropShadowOffsetY(id, o.offset.y);
      }
      if (o.blurRadius?.x !== undefined) {
        b.setDropShadowBlurRadiusX(id, o.blurRadius.x);
      }
      if (o.blurRadius?.y !== undefined) {
        b.setDropShadowBlurRadiusY(id, o.blurRadius.y);
      }
    },
    supportsBlurType(id: Id, type: string): boolean {
      return B().supportsBlur(id) && /uniform$/.test(type);
    },
    isIncludedInExport(id: Id): boolean {
      return ev().raw<boolean>(id, 'includedInExport') !== false;
    },
    /** Left out, a block still shows while editing, and is missing from every export. */
    setIncludedInExport(ids: Id | Id[], on: boolean): void {
      for (const id of list(ids)) {
        B().setBool(id, 'includedInExport', on);
      }
    },

    // --- text ---
    setTextBackgroundColor(ids: Id | Id[], c: Color, from?: number, _to?: number): void {
      text(ids, from, 'backgroundColor/color', c);
    },
    getTextBackgroundColors(id: Id): Color[] {
      return [{ ...ev().raw<Color>(id, 'backgroundColor/color') }];
    },
    setTextBackgroundColorEnabled(ids: Id | Id[], on: boolean, from?: number, _to?: number): void {
      text(ids, from, 'backgroundColor/enabled', on);
    },
    getTextBackgroundColorEnabled(id: Id): boolean[] {
      return [ev().raw<boolean>(id, 'backgroundColor/enabled')];
    },
    setTextStrokeColor(ids: Id | Id[], c: Color, from?: number, _to?: number): void {
      text(ids, from, 'stroke/color', c);
    },
    getTextStrokeColors(id: Id): Color[] {
      return [{ ...ev().raw<Color>(id, 'stroke/color') }];
    },
    setTextStrokeWidth(ids: Id | Id[], w: number, from?: number, _to?: number): void {
      text(ids, from, 'stroke/width', w);
    },
    getTextStrokeWidths(id: Id): number[] {
      return [ev().raw<number>(id, 'stroke/width')];
    },
    setTextStrokeEnabled(ids: Id | Id[], on: boolean, from?: number, _to?: number): void {
      text(ids, from, 'stroke/enabled', on);
    },
    getTextStrokeEnabled(id: Id): boolean[] {
      return [ev().raw<boolean>(id, 'stroke/enabled')];
    },
    getTextEffectiveHorizontalAlignment(id: Id): string {
      return ev().raw<string>(id, 'text/horizontalAlignment');
    },
    /** Type at the cursor, over what is selected there. */
    insertTextAtCursor(value: string): void {
      const r = B().getTextCursorRange();
      const id = B()
        .findAllSelected()
        .find((x) => store.get(x).type === 'text');
      if (id === undefined || r.from < 0) {
        throw new EngineError('There is no text cursor');
      }
      B().replaceText(id, value, r.from, r.to);
      const at = r.from + value.length;
      B().setTextCursorRange({ from: at, to: at }, id);
    },

    // --- time ---
    /** When a block starts on its page, in seconds. */
    getPlayedTimeOffset(id: Id): number {
      return ev().start(id);
    },
    getPlayedDuration(id: Id): number {
      return ev().duration(id);
    },
    setCaptionStart(id: Id, time: number): void {
      E().startAt(id, Math.max(0, time));
    },
    getKeyframeTimeAt(id: Id, time: number): number {
      if (!(time >= 0 && time <= 1)) {
        throw new EngineError('The time runs from 0 to 1 over the block');
      }
      return time;
    },
    getTimeOfKeyframe(id: Id, time: number): number {
      if (!(time >= 0 && time <= 1)) {
        throw new EngineError('The block never shows that time');
      }
      return time;
    },
    getKeyframeMode(id: Id, property: string): 'Absolute' {
      if (!B().getTimedKeyframes(id, property).length) {
        throw new EngineError(`"${property}" has no keyframes`);
      }
      return 'Absolute';
    },
    getKeyframeTimeBase(_id: Id): 'Block' {
      return 'Block';
    },
    setKeyframeTimeBase(_id: Id | Id[], base: string): void {
      if (base !== 'Block') {
        throw new NotSupportedError('Keyframes timed by the media');
      }
    },

    // --- sound of a video ---
    /** Put a video's sound on a track of its own. Returns the new clips. */
    separateAudio(id: Id): Id[] {
      return [E().cuts.detachAudio(id)];
    },
    getAudioInfoFromVideo(fill: Id): AudioTrackInfo[] {
      return soundsOf(fill);
    },
    getAudioTrackCountFromVideo(fill: Id): number {
      return soundsOf(fill).length;
    },
    createAudiosFromVideo(
      fill: Id,
      o: { keepTrimSettings?: boolean; muteOriginalVideo?: boolean } = {},
    ): Id[] {
      return soundsOf(fill).map((t) => this.createAudioFromVideo(fill, t.trackIndex, o));
    },
    createAudioFromVideo(
      fill: Id,
      track: number,
      o: { keepTrimSettings?: boolean; muteOriginalVideo?: boolean } = {},
    ): Id {
      if (store.get(fill).type !== 'fill/video') {
        throw new EngineError('This is not a video fill');
      }
      // The first can be made before the file has been read.
      const unread = track === 0 && !engine.runtime.sounds(B().getString(fill, 'fill/video/fileURI'));
      const sounds = unread ? [] : soundsOf(fill);
      if (!unread && !sounds[track]) {
        throw new EngineError(
          `This video has ${sounds.length === 1 ? 'one soundtrack' : `${sounds.length} soundtracks`}, counted from 0`,
        );
      }
      const b = B();
      const a = b.create('audio', true);
      const total = b.getAVResourceTotalDuration(fill);
      const trim = o.keepTrimSettings !== false;
      b.setString(a, 'audio/fileURI', b.getString(fill, 'fill/video/fileURI'));
      b.setDouble(a, 'audio/totalDuration', total);
      b.setInt(a, 'audio/trackIndex', unread ? -1 : track);
      if (trim) {
        for (const k of [
          'playback/trimOffset',
          'playback/trimLength',
          'playback/speed',
          'playback/looping',
          'playback/volume',
          'playback/muted',
          'playback/reversed',
          'playback/keepPitch',
          'playback/fadeIn/duration',
          'playback/fadeOut/duration',
        ]) {
          engine.asset.setAny(a, k, ev().raw(fill, k));
        }
        for (const k of ['playback/volume', 'playback/speed']) {
          const keys = b.getTimedKeyframes(fill, k);
          if (keys.length) {
            b.setTimedKeyframes(a, k, keys);
          }
        }
      } else {
        b.setTrimLength(a, total);
      }
      const owner = store.all().find((x) => x.fill === fill);
      b.setDuration(a, trim && owner ? ev().duration(owner.id) : total);
      if (o.muteOriginalVideo !== false) {
        b.setMuted(fill, true);
      }
      return a;
    },

    // --- one file in several sizes ---
    getSourceSet(id: Id, property: string): Source[] {
      const [t, k] = B().resolve(id, property);
      return structuredClone(ev().raw<never>(t, setKey(store.get(t).type, k)) as Source[]);
    },
    /** The largest one also becomes the block's file. Playback uses the smallest that is sharp, video exports the largest. */
    setSourceSet(id: Id | Id[], property: string, sources: Source[]): void {
      const l = checkSources(sources);
      const at = [...new Set(list(id))].map((x) => {
        const [t, k] = B().resolve(x, property);
        setKey(store.get(t).type, k);
        return [x, t, k] as const;
      });
      const top = largest(l);
      for (const [x, t, k] of at) {
        store.setProp(t, k, l as never);
        if (!top) {
          continue;
        }
        store.setProp(t, SETS[k]!, top.uri);
        if (k === 'fill/video/sourceSet') {
          store.setProp(t, 'fill/video/width', top.width);
          store.setProp(t, 'fill/video/height', top.height);
        }
        const owner = store.get(x).type === 'graphic' ? x : store.all().find((b) => b.fill === t)?.id;
        if (owner !== undefined) {
          B().resetCrop(owner);
          B().setContentFillMode(owner, 'Cover');
        }
      }
    },
    async addImageFileURIToSourceSet(
      id: Id,
      property: string,
      uri: string,
      o: { abortSignal?: AbortSignal } = {},
    ): Promise<void> {
      await add(id, property, uri, (u) => engine.runtime.imageSize(u), o.abortSignal);
    },
    async addVideoFileURIToSourceSet(
      id: Id,
      property: string,
      uri: string,
      o: { abortSignal?: AbortSignal } = {},
    ): Promise<void> {
      await add(id, property, uri, (u) => engine.runtime.probe(u), o.abortSignal);
    },

    // --- masks ---
    /** Give it a shape with `setShape`, or draw it with `modifier/mask/path`. */
    createMask(): Id {
      return B().createModifier('mask', true);
    },
    supportsMasks(id: Id): boolean {
      return B().supportsModifiers(id);
    },
    getMasks(id: Id): Id[] {
      return part(id, 'mask');
    },
    insertMask(id: Id, mask: Id, index: number): void {
      insert(id, mask, index, 'mask');
    },
    appendMask(id: Id, mask: Id): void {
      insert(id, mask, part(id, 'mask').length, 'mask');
    },
    removeMask(id: Id, index: number): void {
      drop(id, index, 'mask');
    },

    // --- shapes and lines ---
    isCombinable(ids: Id[]): boolean {
      return ids.length > 1 && ids.every((x) => E().figures.is(x));
    },
    /** `editable` keeps the shapes, so each can still be changed; see `isCombination`. */
    combine(ids: Id[], op: BooleanOperation, o: { editable?: boolean } = {}): Id {
      return o.editable
        ? (B() as unknown as { combineLive(ids: Id[], op: BooleanOperation): Id }).combineLive(ids, op)
        : E().figures.combine(ids, op);
    },
    isConvertibleToShape(id: Id): boolean {
      return E().figures.is(id);
    },
    convertToShape(id: Id): Id {
      E().figures.toPath(id);
      return id;
    },
    createFromSVG(svg: string): Id {
      return E().figures.fromSVG(svg);
    },
    async convertSVGFillToBlocks(id: Id): Promise<Id> {
      return E().figures.explode(id);
    },
    /** A line for the text to follow, in the block's own coordinates. Null: straight lines again. */
    setTextOnPath(ids: Id | Id[], svgPath: string | null): void {
      if (svgPath && contoursOf(svgPath).length !== 1) {
        throw new EngineError('Text follows one line without gaps');
      }
      for (const x of list(ids)) {
        words(x);
        B().setString(x, 'text/path', svgPath ?? '');
      }
    },
    getTextOnPath(id: Id): string | null {
      words(id);
      return B().getString(id, 'text/path') || null;
    },
    setTextOnPathOffset(ids: Id | Id[], offset: number): void {
      for (const x of list(ids)) {
        words(x);
        B().setFloat(x, 'text/pathOffset', offset);
      }
    },
    getTextOnPathOffset(id: Id): number {
      words(id);
      return B().getFloat(id, 'text/pathOffset');
    },
    setTextOnPathFlipped(ids: Id | Id[], flipped: boolean): void {
      for (const x of list(ids)) {
        words(x);
        B().setBool(x, 'text/pathFlipped', flipped);
      }
    },
    getTextOnPathFlipped(id: Id): boolean {
      words(id);
      return B().getBool(id, 'text/pathFlipped');
    },

    // --- letters ---
    /** Moves a range of letters. Positions are in page units. */
    createTextAnimator(): Id {
      const a = B().createModifier('text', true);
      for (const [k, v] of [
        ['absolute', true],
        ['opacity', 1],
        ['y', 0],
        ['softness', 0],
      ] as const) {
        store.setProp(a, `modifier/text/${k}`, v);
      }
      return a;
    },
    supportsTextAnimators(id: Id): boolean {
      return store.get(id).type === 'text';
    },
    getTextAnimators(id: Id): Id[] {
      return part(id, 'text');
    },
    insertTextAnimator(id: Id, animator: Id, index: number): void {
      if (store.all().some((b) => b.modifiers.includes(animator))) {
        throw new EngineError('This text animator already belongs to a block');
      }
      insert(id, animator, index, 'text');
    },
    appendTextAnimator(id: Id, animator: Id): void {
      this.insertTextAnimator(id, animator, part(id, 'text').length);
    },
    removeTextAnimator(id: Id, index: number): void {
      drop(id, index, 'text');
    },

    // --- how long the page is ---
    supportsPageDurationSource(p: Id, id: Id): boolean {
      return (
        store.get(p).type === 'page' &&
        ev().page(id) === p &&
        ['graphic', 'audio', 'text', 'group', 'track'].includes(store.get(id).type)
      );
    },
    /** The page ends where this block ends, whatever else is on it. */
    setPageDurationSource(p: Id, id: Id): void {
      if (!this.supportsPageDurationSource(p, id)) {
        throw new EngineError('This block cannot set the length of that page');
      }
      const old = ev().durationSource(p);
      if (old !== null) {
        store.setProp(old, 'playback/durationSource', false);
      }
      store.setProp(p, 'playback/durationSource', true);
      store.setProp(id, 'playback/durationSource', true);
    },
    isPageDurationSource(id: Id): boolean {
      const p = ev().page(id);
      return p !== null && p !== id && ev().durationSource(p) === id;
    },
    removePageDurationSource(ids: Id | Id[]): void {
      const l = list(ids);
      l.forEach((x) => store.get(x));
      for (const x of l) {
        for (const b of [x, ...under(x)]) {
          if (store.get(b).props['playback/durationSource']) {
            store.setProp(b, 'playback/durationSource', false);
          }
        }
      }
    },
    moveToBackgroundTrack(id: Id): void {
      const p = page(id);
      const bottom = B()
        .getChildren(p)
        .find(
          (c) => store.get(c).type === 'track' && B().trackKind(c) !== 'audio' && c !== store.get(id).parent,
        );
      const at = ev().start(id);
      const t = bottom ?? E().newTrack(0);
      if (B().trackKind(t) === 'audio') {
        throw new EngineError('There is no track for pictures');
      }
      B().appendChild(t, id);
      if (!ev().isAutoTrack(t)) {
        E().startAt(id, at);
      }
      E().tidy();
    },

    // --- export ---
    async exportPreview(id: Id): Promise<Blob> {
      return B().export(id, { mimeType: 'image/jpeg', targetHeight: 360, bare: true });
    },
    async generateThumbnailAtTimeOffset(height: number, time: number): Promise<Blob> {
      const p = engine.scene.getCurrentPage();
      if (p === null) {
        throw new EngineError('There is no page');
      }
      return B().export(p, { mimeType: 'image/png', targetHeight: height, time });
    },
    async exportToStream(
      id: Id,
      writable: WritableStream<Uint8Array>,
      o: ExportImageOptions = {},
    ): Promise<void> {
      await (await B().export(id, o)).stream().pipeTo(writable as WritableStream<Uint8Array<ArrayBuffer>>);
    },
    async exportVideoToStream(
      id: Id,
      writable: WritableStream<Uint8Array>,
      o: ExportVideoOptions = {},
    ): Promise<void> {
      await (
        await B().exportVideo(id, o)
      )
        .stream()
        .pipeTo(writable as WritableStream<Uint8Array<ArrayBuffer>>);
    },
    /** Puts exports of neighboring stretches of one video back together, without encoding again. */
    async joinVideos(partURIs: string[], options: JoinVideosOptions = {}): Promise<Blob> {
      return (await import('../../media/video/join')).joinVideos(
        partURIs,
        (u) => engine.editor.getAbsoluteURI(u.startsWith('buffer:') ? engine.editor.bufferURL(u) : u),
        options,
      );
    },
    /** Resolves once the player has drawn the block as it is now. */
    async awaitDrawn(_id: Id): Promise<boolean> {
      return new Promise((done) => {
        const off = engine.runtime.watchFrames(() => {
          queueMicrotask(() => off());
          done(true);
        });
        setTimeout(() => {
          off();
          done(false);
        }, 3000);
      });
    },
  };
}

export function sceneMore(engine: SceneEngine) {
  const S = () => engine.scene;
  return {
    getCurrentPages(): Id[] {
      const p = S().getCurrentPage();
      return p === null ? [] : [p];
    },
    async zoomToBlocks(_ids: Id[]): Promise<void> {
      const p = S().getCurrentPage();
      if (p !== null) {
        await S().zoomToBlock(p);
      }
    },
    onCurrentPageChanged(callback: () => void): () => void {
      let was = S().getCurrentPage();
      const check = (): void => {
        const is = S().getCurrentPage();
        if (is !== was) {
          was = is;
          callback();
        }
      };
      const a = engine.store.on('active', check);
      const b = engine.store.on('change', check);
      return () => {
        a();
        b();
      };
    },
    getLayout(): 'Free' {
      return 'Free';
    },
    setDesignUnit(unit: string): void {
      const s = S().get();
      if (s === null) {
        throw new EngineError('There is no scene');
      }
      engine.block.setEnum(s, 'scene/designUnit', unit);
    },
    getFontSizeUnit(): 'Pixel' {
      return 'Pixel';
    },
    getAngleUnit(): 'Radian' {
      return 'Radian';
    },
  };
}

type Capability = 'unchecked' | 'pending' | 'supported' | 'unsupported';
export function editorMore(engine: SceneEngine) {
  const { store } = engine;
  const S = () => engine.editor;
  const states = new Map<string, Capability>();
  const buffers = new Map<string, { data: Uint8Array; url: string | null }>();
  const media = (state: SceneState = store.state): string[] => {
    const out = new Set<string>();
    for (const b of Object.values(state.blocks)) {
      for (const [k, v] of Object.entries(b.props)) {
        for (const u of urisOf(k, v)) {
          out.add(u);
        }
      }
    }
    return [...out];
  };
  const buffer = (uri: string): { data: Uint8Array; url: string | null } => {
    const b = buffers.get(uri);
    if (!b) {
      throw new EngineError(`There is no buffer ${uri}`);
    }
    return b;
  };
  const kind = (key: string): 'Bool' | 'Float' | 'String' | 'Color' => {
    const v = S().getSetting(key);
    return typeof v === 'boolean'
      ? 'Bool'
      : typeof v === 'number'
        ? 'Float'
        : typeof v === 'string'
          ? 'String'
          : 'Color';
  };
  const typed = <T>(key: string, want: string): T => {
    if (kind(key) !== want) {
      throw new EngineError(`The setting "${key}" is a ${kind(key)}`);
    }
    return S().getSetting(key) as T;
  };
  return {
    // --- history ---
    /** Everything until the matching `endUndoTransaction` is one undo step. They nest. */
    beginUndoTransaction(): void {
      store.hold();
    },
    endUndoTransaction(): void {
      store.release();
    },
    /** Forget the last undo step. What it changed stays. */
    removeUndoStep(): void {
      store.forget();
    },
    // --- files in the project ---
    findAllMediaURIs(): string[] {
      return media();
    },
    findAllResourceURIs(): string[] {
      return media();
    },
    /** Files that only this browser tab has, which a saved project would lose. */
    findAllTransientResources(): { URL: string; size: number }[] {
      return media()
        .filter((u) => u.startsWith('blob:') || u.startsWith('buffer:'))
        .map((u) => ({ URL: u, size: buffers.get(u)?.data.length ?? 0 }));
    },
    /** Use another address for a file, everywhere it is used and in the undo history. */
    relocateResource(from: string, to: string): void {
      store.relocate(from, to);
    },
    async getResourceBytes(uri: string): Promise<Uint8Array> {
      const b = buffers.get(uri);
      return b ? b.data.slice() : new Uint8Array(await (await fetch(S().getAbsoluteURI(uri))).arrayBuffer());
    },
    async checkFileSupport(
      uri: string,
    ): Promise<{ mimeType: string; extensions: string[]; inspection: 'metadata'; uses: string[] }> {
      const mimeType = await S()
        .getMimeType(uri)
        .catch(() => '');
      const family = mimeType.split('/')[0]!;
      if (family === 'image') {
        await engine.runtime.imageSize(uri);
        return {
          mimeType,
          extensions: [mimeType.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')],
          inspection: 'metadata',
          uses: ['image'],
        };
      }
      const i = await engine.runtime.probe(uri);
      return {
        mimeType,
        extensions: [mimeType.split('/')[1] ?? ''],
        inspection: 'metadata',
        uses: [...(i.width ? ['video'] : []), ...(i.hasAudio ? ['audio'] : [])],
      };
    },
    // --- buffers: bytes with an address, for media that is made in the page ---
    createBuffer(): string {
      const u = `buffer:${globalThis.crypto.randomUUID()}`;
      buffers.set(u, { data: new Uint8Array(0), url: null });
      return u;
    },
    destroyBuffer(uri: string): void {
      const b = buffer(uri);
      if (b.url) {
        URL.revokeObjectURL(b.url);
      }
      buffers.delete(uri);
    },
    setBufferLength(uri: string, length: number): void {
      const b = buffer(uri);
      const d = new Uint8Array(length);
      d.set(b.data.subarray(0, length));
      b.data = d;
      if (b.url) {
        URL.revokeObjectURL(b.url);
        b.url = null;
      }
    },
    getBufferLength(uri: string): number {
      return buffer(uri).data.length;
    },
    setBufferData(uri: string, offset: number, data: Uint8Array): void {
      const b = buffer(uri);
      if (offset + data.length > b.data.length) {
        this.setBufferLength(uri, offset + data.length);
      }
      b.data.set(data, offset);
      if (b.url) {
        URL.revokeObjectURL(b.url);
        b.url = null;
      }
    },
    getBufferData(uri: string, offset: number, length: number): Uint8Array {
      return buffer(uri).data.slice(offset, offset + length);
    },
    /** @internal The address to fetch a buffer from. */
    bufferURL(uri: string): string {
      const b = buffer(uri);
      return (b.url ??= URL.createObjectURL(new Blob([b.data as Uint8Array<ArrayBuffer>])));
    },
    // --- settings by type ---
    getSettingType: kind,
    getSettingColor(key: string): Color {
      return typed(key, 'Color');
    },
    setSettingColor(key: string, v: Color): void {
      S().setSetting(key, v);
    },
    getSettingDouble(key: string): number {
      return typed(key, 'Float');
    },
    setSettingDouble(key: string, v: number): void {
      S().setSetting(key, v);
    },
    getSettingInt(key: string): number {
      return Math.round(typed(key, 'Float'));
    },
    setSettingInt(key: string, v: number): void {
      S().setSetting(key, Math.round(v));
    },
    getSettingEnum(key: string): string {
      return typed(key, 'String');
    },
    setSettingEnum(key: string, v: string): void {
      S().setSetting(key, v);
    },
    // --- what is possible here ---
    async checkCapabilities(): Promise<void> {
      const can = async (
        type: 'Encoder' | 'Decoder',
        family: 'Video' | 'Audio',
        codec: string,
      ): Promise<boolean> => {
        const C = (
          globalThis as unknown as Record<
            string,
            { isConfigSupported(c: unknown): Promise<{ supported?: boolean }> } | undefined
          >
        )[`${family}${type}`];
        if (!C) {
          return false;
        }
        try {
          return !!(
            await C.isConfigSupported(
              family === 'Video'
                ? {
                    codec,
                    ...(type === 'Encoder'
                      ? { width: 1280, height: 720 }
                      : { codedWidth: 1280, codedHeight: 720 }),
                  }
                : { codec, sampleRate: 48000, numberOfChannels: 2 },
            )
          ).supported;
        } catch {
          return false;
        }
      };
      const V = {
        h264: 'avc1.4d001f',
        hevc: 'hev1.1.6.L93.B0',
        vp9: 'vp09.00.31.08',
        vp8: 'vp8',
        av1: 'av01.0.05M.08',
      };
      const A = { aac: 'mp4a.40.2', opus: 'opus', mp3: 'mp3', vorbis: 'vorbis' };
      const jobs: Promise<void>[] = [];
      for (const [f, l] of [
        ['Video', V],
        ['Audio', A],
      ] as const) {
        for (const [n, codec] of Object.entries(l)) {
          for (const t of ['Encoder', 'Decoder'] as const) {
            const key = `${n}${t === 'Encoder' ? 'Encode' : 'Decode'}`;
            states.set(key, 'pending');
            jobs.push(
              can(t, f, codec).then(
                (ok) =>
                  void states.set(
                    key,
                    ok || key === 'aacEncode' || key === 'mp3Encode' ? 'supported' : 'unsupported',
                  ),
              ),
            );
          }
        }
      }
      states.set('concurrentFileRead', 'supported');
      states.set(
        'tempFileStorage',
        typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory ? 'supported' : 'unsupported',
      );
      await Promise.all(jobs);
    },
    getCapabilityState(name: string): Capability {
      return states.get(name) ?? 'unchecked';
    },
    getMaxExportSize(): number {
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
      if (!gl) {
        return 0;
      }
      const n = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return n;
    },
    getUsedMemory(): number {
      return (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
    },
    getAvailableMemory(): number {
      const m = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } })
        .memory;
      return m ? m.jsHeapSizeLimit - m.usedJSHeapSize : 0;
    },
    setSelectionEnabled(ids: Id | Id[], on: boolean): void {
      for (const id of list(ids)) {
        engine.block.setBool(id, 'selectionEnabled', on);
      }
    },
    isSelectionEnabled(id: Id): boolean {
      return engine.block.getBool(id, 'selectionEnabled');
    },
  };
}

export type ApplyMiddleware = (
  sourceId: string,
  asset: AssetResult,
  apply: (sourceId: string, asset: AssetResult) => Promise<Id | undefined>,
) => Promise<Id | undefined>;
export type ApplyToBlockMiddleware = (
  sourceId: string,
  asset: AssetResult,
  block: Id,
  apply: (sourceId: string, asset: AssetResult, block: Id) => Promise<void>,
) => Promise<void>;
interface ShelfFile {
  id: string;
  version?: string;
  assets: (Record<string, unknown> & {
    id: string;
    label?: unknown;
    tags?: unknown;
    groups?: string[];
    meta?: Record<string, unknown>;
    payload?: Record<string, unknown>;
  })[];
}
export function assetMore(engine: SceneEngine) {
  const A = () => engine.asset;
  const middle: ApplyMiddleware[] = [];
  const middleBlock: ApplyToBlockMiddleware[] = [];
  return {
    /** Runs around every `apply`. Call the last argument to go on, or don't. The newest runs first. */
    registerApplyMiddleware(m: ApplyMiddleware): () => void {
      middle.unshift(m);
      return () => {
        const i = middle.indexOf(m);
        if (i >= 0) {
          middle.splice(i, 1);
        }
      };
    },
    registerApplyToBlockMiddleware(m: ApplyToBlockMiddleware): () => void {
      middleBlock.unshift(m);
      return () => {
        const i = middleBlock.indexOf(m);
        if (i >= 0) {
          middleBlock.splice(i, 1);
        }
      };
    },
    /** @internal */
    middle,
    /** @internal */
    middleBlock,
    /** A shelf from a file: `{ id, assets: [{ id, label, tags, groups, meta }] }`. `{{base_url}}` in an address becomes `basePath`. */
    async addLocalAssetSourceFromJSONString(
      content: string,
      basePath = '',
      o: { matcher?: string[] } = {},
    ): Promise<string> {
      let data: ShelfFile;
      try {
        data = JSON.parse(content.replaceAll('{{base_url}}', basePath.replace(/\/$/, '')));
      } catch {
        throw new EngineError('This shelf is not valid JSON');
      }
      if (typeof data.id !== 'string' || !Array.isArray(data.assets)) {
        throw new EngineError('A shelf needs an id and a list of assets');
      }
      const fits = (id: string): boolean =>
        !o.matcher?.length ||
        o.matcher.some((m) =>
          new RegExp(
            `^${m
              .split('*')
              .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
              .join('.*')}$`,
          ).test(id),
        );
      A().addLocalSource(data.id);
      for (const a of data.assets) {
        if (fits(a.id)) {
          A().addAssetToSource(data.id, a as never);
        }
      }
      return data.id;
    },
    async addLocalAssetSourceFromJSONURI(uri: string, o: { matcher?: string[] } = {}): Promise<string> {
      const r = await fetch(uri);
      if (!r.ok) {
        throw new EngineError(`Could not load the shelf (${r.status})`);
      }
      return this.addLocalAssetSourceFromJSONString(
        await r.text(),
        new URL('.', new URL(uri, globalThis.location?.href)).href,
        o,
      );
    },
    getCredits(sourceId: string): { name: string; url?: string } | undefined {
      return A().sourceOf(sourceId).credits;
    },
    getLicense(sourceId: string): { name: string; url?: string } | undefined {
      return A().sourceOf(sourceId).license;
    },
  };
}
export type BlockMore = ReturnType<typeof blockMore>;
export type SceneMore = ReturnType<typeof sceneMore>;
export type EditorMore = ReturnType<typeof editorMore>;
export type AssetMore = ReturnType<typeof assetMore>;
