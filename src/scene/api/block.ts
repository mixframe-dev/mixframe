import { soundOf } from '../sound/soundtracks';
import { fromOwn, nameOf, plainName, toOwn } from '../document/type-names';
import { setOf, type Source } from '../document/source-sets';
import { COMPONENT, INSTANCE, OF, OWN, PUBLIC, retie } from '../templates/components';
import type { ExportAudioOptions, ExportImageOptions, ExportVideoOptions, MediaRuntime } from '../runtime';
import { EngineError, NotSupportedError } from '../../core/errors';
import { shaderMeta, shaderProperty } from '../effects/shaders';
import { type Evaluator, invert, multiply, transformPoint } from '../document/evaluator';
import type { BLEND_MODES } from '../document/schema';
import {
  PREFIX,
  anyDefinition,
  definitionOf,
  isKnownType,
  propertiesOf,
  shortType,
} from '../document/schema';
import {
  type ListLine,
  type ListStyle,
  moved,
  paragraphAt,
  restyle,
  retime,
  runAt,
  type Span,
  type TextCase,
  type TextRun,
  type TextTiming,
  valuesIn,
} from '../text/rich-text';
import { readLottie } from '../../media/lottie';
import { lottieInfo } from '../../media/lottie';
import type { Edits } from '../edits';
import type { SceneEngine } from '../engine';
import { allowed } from '../document/locks';
import { bindable } from '../document/variables';
import { PLAIN } from '../document/serialize';
import type { Store } from '../document/store';
import type {
  AnimationEasing,
  Block,
  BlockMatte,
  Color,
  DesignBlockId,
  GradientColorStop,
  Keyframe,
  KeyframeValue,
  MatteMode,
  PropertyType,
  PropertyValue,
  Typeface,
  Unsubscribe,
  XYWH,
} from '../document/types';

type Id = DesignBlockId;
export interface SplitOptions {
  attachToParent?: boolean;
  createParentTrackIfNeeded?: boolean;
  selectNewBlock?: boolean;
}
export interface AddMediaOptions {
  x?: number;
  y?: number;
  size?: number | { width: number; height: number };
  cornerRadius?: number;
  timeline?: { timeOffset?: number; duration?: number };
  trimOffset?: number;
  loop?: boolean;
  muted?: boolean;
  parent?: Id;
}
const LINES = [
  ['underline', 'Underline'],
  ['strikethrough', 'Strikethrough'],
  ['overline', 'Overline'],
] as const;
const VISUAL = new Set(['graphic', 'text', 'group']);
const FILTERED = new Set([...VISUAL, 'adjustment']);

export class BlockAPI {
  constructor(
    private readonly store: Store,
    private readonly ev: Evaluator,
    private readonly runtime: MediaRuntime,
    private readonly edits: () => Edits,
    private readonly address: (uri: string) => string,
  ) {}

  private get(id: Id): Block {
    return this.store.get(id);
  }

  private type(id: Id): string {
    return this.get(id).type;
  }

  // --- lifecycle ---
  /** `styled` starts from the editor's own look instead of plain values. */
  create(type: string, styled = false): Id {
    const t = shortType(type);
    const start = (id: Id, as = t): Id => {
      if (!styled) {
        for (const [k, v] of Object.entries(PLAIN[as] ?? {})) {
          this.store.setProp(id, k, v);
        }
      }
      return id;
    };
    if (t === 'caption') {
      const id = this.store.create('text');
      this.setFill(id, this.createFill('color', true));
      this.setKind(id, 'caption');
      this.setFillSolidColor(id, 1, 1, 1, 1);
      return start(id);
    }
    if (t === 'captionTrack') {
      const id = this.store.create('track');
      this.setKind(id, 'captionTrack');
      this.setBool(id, 'track/automaticallyManageBlockOffsets', false);
      return id;
    }
    if (!isKnownType(t) || t.includes('/')) {
      throw new NotSupportedError(`Block type "${type}"`);
    }
    if (t === 'scene') {
      throw new EngineError('Use scene.create() to create a scene');
    }
    const id = this.store.create(t);
    if (!styled && t === 'text') {
      this.setFill(id, this.createFill('color'));
    }
    if (!styled && t === 'page') {
      this.setFillSolidColor(id, 1, 1, 1, 1);
    }
    return start(id);
  }

  private createPart(family: string, type: string, styled = false): Id {
    const t = shortType(type, family);
    if (!isKnownType(t)) {
      throw new NotSupportedError(`"${t}"`);
    }
    const own = shaderMeta(t);
    const id = this.store.create(t, own ? { meta: own } : {});
    if (!styled) {
      for (const [k, v] of Object.entries(PLAIN[t] ?? {})) {
        this.store.setProp(id, k, v);
      }
    }
    return id;
  }

  createFill(type: string, styled = false): Id {
    return this.createPart('fill', type, styled);
  }

  createShape(type: string, styled = false): Id {
    return this.createPart('shape', type, styled);
  }

  createEffect(type: string, styled = false): Id {
    return this.createPart('effect', type, styled);
  }

  createBlur(type: string, styled = false): Id {
    return this.createPart('blur', type, styled);
  }

  createAnimation(type: string, styled = false): Id {
    return this.createPart('animation', type, styled);
  }

  createTransition(type: string, styled = false): Id {
    return this.createPart('transition', type, styled);
  }

  createModifier(type: string, styled = false): Id {
    return this.createPart('modifier', type, styled);
  }

  private parts(b: Block): Id[] {
    return [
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
    ].filter((x): x is Id => x !== null);
  }

  private subtree(id: Id): Id[] {
    const b = this.get(id);
    return [
      id,
      ...this.parts(b).flatMap((p) => this.subtree(p)),
      ...b.children.flatMap((c) => this.subtree(c)),
    ];
  }

  destroy(id: Id): void {
    const doomed = new Set(this.subtree(id));
    const { parent } = this.get(id);
    if (parent !== null) {
      this.detach(id);
    }
    for (const other of this.store.all()) {
      if (doomed.has(other.id)) {
        continue;
      }
      // Nothing may keep pointing at a part that is gone.
      const gone = (
        [
          'fill',
          'strokeFill',
          'shape',
          'blur',
          'inAnimation',
          'loopAnimation',
          'outAnimation',
          'transition',
          'headTransition',
          'tailTransition',
        ] as const
      ).filter((k) => other[k] != null && doomed.has(other[k]!));
      if (gone.length) {
        this.store.patch(other.id, Object.fromEntries(gone.map((k) => [k, null])));
      }
      if (other.effects.some((e) => doomed.has(e))) {
        this.store.patch(other.id, { effects: other.effects.filter((e) => !doomed.has(e)) });
      }
      if (other.modifiers.some((e) => doomed.has(e))) {
        this.store.patch(other.id, { modifiers: other.modifiers.filter((e) => !doomed.has(e)) });
      }
      if (other.matte && doomed.has(other.matte.source)) {
        this.store.patch(other.id, { matte: null });
      }
      if (other.transformParent !== null && doomed.has(other.transformParent)) {
        this.store.patch(other.id, { transformParent: null });
      }
    }
    if (this.store.state.scene !== null && doomed.has(this.store.state.scene)) {
      this.store.patchState({ scene: null });
    }
    for (const d of doomed) {
      this.store.remove(d);
    }
  }

  duplicate(id: Id, attachToParent = true): Id {
    const copy = this.revive(this.store.state.blocks, id);
    const { parent } = this.get(id);
    if (attachToParent && parent !== null) {
      this.insertChild(parent, copy, this.get(parent).children.indexOf(id) + 1);
    }
    return copy;
  }

  /** @internal A copy of a block as it was in some state of the project, even if it is gone by now. It belongs to nothing yet. */
  revive(blocks: Readonly<Record<number, Block>>, id: Id, as?: 'follow' | 'plain'): Id {
    const source: Id[] = [];
    const collect = (x: Id): void => {
      const b = blocks[x];
      if (!b) {
        return;
      }
      source.push(x);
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
          collect(c);
        }
      }
    };
    collect(id);
    if (!source.length) {
      throw new EngineError(`There is no block ${id} to copy`);
    }
    const first = this.store.reserveIds(source.length);
    const map = new Map(source.map((s, i) => [s, first + i]));
    const ref = (x: Id | null): Id | null =>
      x === null ? null : (map.get(x) ?? (this.store.has(x) ? x : null));
    // Copying an original makes copies that follow it; anything else keeps the ties it has.
    const kept = new Set(
      this.store
        .all()
        .map((b) => b.meta[COMPONENT])
        .filter(Boolean),
    );
    const under = new Set<Id>();
    const walk = (x: Id, inside: boolean): void => {
      const b = blocks[x];
      if (!b) {
        return;
      }
      const on = inside || (as === undefined && kept.has(b.meta[COMPONENT] ?? ''));
      if (on) {
        under.add(x);
      }
      for (const c of [...this.parts(b), ...b.children]) {
        walk(c, on);
      }
    };
    walk(id, as !== undefined);
    const tie = (b: Block): Block['meta'] => {
      if (!under.has(b.id)) {
        return b.meta;
      }
      const meta = Object.fromEntries(
        Object.entries(b.meta).filter(([k]) => ![COMPONENT, INSTANCE, OF, OWN, PUBLIC].includes(k)),
      );
      const key = b.meta[COMPONENT];
      return as === 'plain'
        ? meta
        : { ...meta, [OF]: b.uuid, ...(as === undefined && key && kept.has(key) ? { [INSTANCE]: key } : {}) };
    };
    const names = new Map(source.map((s) => [blocks[s]!.uuid, globalThis.crypto.randomUUID() as string]));
    const made = source.map((s) => {
      const b = blocks[s]!;
      return {
        ...b,
        id: map.get(s)!,
        uuid: names.get(b.uuid)!,
        meta: tie(b),
        parent: s === id ? null : ref(b.parent),
        children: b.children.map((c) => ref(c)!),
        fill: ref(b.fill),
        ...(b.strokeFill != null ? { strokeFill: ref(b.strokeFill) } : {}),
        shape: ref(b.shape),
        blur: ref(b.blur),
        effects: b.effects.map((e) => ref(e)!),
        modifiers: b.modifiers.map((m) => ref(m)!),
        inAnimation: ref(b.inAnimation),
        loopAnimation: ref(b.loopAnimation),
        outAnimation: ref(b.outAnimation),
        transition: ref(b.transition),
        headTransition: ref(b.headTransition),
        tailTransition: ref(b.tailTransition),
        matte: b.matte && ref(b.matte.source) !== null ? { ...b.matte, source: ref(b.matte.source)! } : null,
        transformParent: ref(b.transformParent),
      };
    });
    // Originals that came from somewhere else bring their ties along.
    this.store.insert(
      source.some((s) => blocks[s]!.meta[COMPONENT] && !under.has(s)) ? retie(made, names) : made,
    );
    return map.get(id)!;
  }

  isValid(id: Id | null): boolean {
    return this.store.has(id);
  }

  // --- identity and lookup ---
  getType(id: Id): string {
    return PREFIX + this.type(id);
  }

  getKind(id: Id): string {
    return this.get(id).kind;
  }

  setKind(id: Id, kind: string): void {
    this.store.patch(id, { kind });
  }

  getName(id: Id): string {
    return this.get(id).name;
  }

  setName(id: Id, name: string): void {
    this.store.patch(id, { name });
  }

  getUUID(id: Id): string {
    return this.get(id).uuid;
  }

  findAll(): Id[] {
    return this.store.all().map((b) => b.id);
  }

  findByName(name: string): Id[] {
    return this.store
      .all()
      .filter((b) => b.name === name)
      .map((b) => b.id);
  }

  findByKind(kind: string): Id[] {
    return this.store
      .all()
      .filter((b) => b.kind === kind)
      .map((b) => b.id);
  }

  findByType(type: string): Id[] {
    const t = shortType(type);
    if (t === 'caption' || t === 'captionTrack') {
      return this.findByKind(t);
    }
    return this.store
      .all()
      .filter((b) => b.type === t || b.type.endsWith(`/${t}`))
      .map((b) => b.id);
  }

  findAllUnused(): Id[] {
    const used = new Set(this.store.state.scene === null ? [] : this.subtree(this.store.state.scene));
    return this.findAll().filter((id) => !used.has(id));
  }

  // --- hierarchy ---
  getParent(id: Id): Id | null {
    return this.get(id).parent;
  }

  getChildren(id: Id): Id[] {
    return [...this.get(id).children];
  }

  private detach(id: Id): void {
    const { parent } = this.get(id);
    if (parent === null) {
      return;
    }
    this.store.patch(parent, { children: this.get(parent).children.filter((c) => c !== id) });
    this.store.patch(id, { parent: null });
  }

  insertChild(parent: Id, child: Id, index: number): void {
    if (this.subtree(child).includes(parent)) {
      throw new EngineError('A block cannot be placed inside itself');
    }
    if (this.type(child).includes('/')) {
      throw new EngineError(`A ${this.type(child)} cannot be a child`);
    }
    if (this.type(parent) === 'track') {
      const wants = this.type(child) === 'audio' ? 'audio' : 'video';
      const kind = this.trackKind(parent, child);
      if (kind !== null && kind !== wants) {
        throw new EngineError(
          kind === 'audio'
            ? 'This is an audio track: picture goes on a video track'
            : 'This is a video track: sound goes on an audio track',
        );
      }
    }
    this.detach(child);
    const children = [...this.get(parent).children];
    children.splice(Math.min(Math.max(index, 0), children.length), 0, child);
    this.store.patch(parent, { children });
    this.store.patch(child, { parent });
  }

  /** Tracks hold either picture or sound. Null while a track is empty and could become either. */
  trackKind(track: Id, except?: Id): 'video' | 'audio' | null {
    const set = this.ev.raw<string>(track, 'track/kind');
    const first = this.get(track).children.find((c) => c !== except);
    return set !== 'Auto'
      ? (set.toLowerCase() as 'video')
      : first === undefined
        ? null
        : this.type(first) === 'audio'
          ? 'audio'
          : 'video';
  }

  appendChild(parent: Id, child: Id): void {
    this.insertChild(parent, child, this.get(parent).children.length);
  }

  getTransformParent(id: Id): Id | null {
    return this.get(id).transformParent;
  }

  /** Follow another block's transform while keeping the current place on the page. */
  setTransformParent(id: Id, parent: Id | null): void {
    if (parent === id) {
      throw new EngineError('A block cannot follow itself');
    }
    for (let at = parent; at !== null; at = this.get(at).transformParent ?? this.get(at).parent) {
      if (at === id) {
        throw new EngineError('Transform parents cannot form a loop');
      }
    }
    const time = this.now(id);
    const world = this.ev.worldMatrix(id, time);
    this.store.patch(id, { transformParent: parent });
    this.placeAt(id, world, time);
  }

  /** Put a block in another group or on the page, where it stays at the same place in the picture. */
  moveInto(id: Id, parent: Id, index: number): void {
    const time = this.now(id);
    const world = this.ev.worldMatrix(id, time);
    this.insertChild(parent, id, index);
    if (this.type(id) !== 'adjustment') {
      this.placeAt(id, world, time);
    }
  }

  /** Set position, rotation and scale so the block's world matrix becomes `world`. */
  private placeAt(
    id: Id,
    world: readonly [number, number, number, number, number, number],
    time: number,
  ): void {
    const b = this.get(id);
    const via = b.transformParent ?? b.parent;
    const local = via === null ? world : multiply(invert(this.ev.worldMatrix(via, time)), world);
    const { width, height } = this.ev.size(id, time);
    const ax = this.getFloat(id, 'transform/anchor/x') * width;
    const ay = this.getFloat(id, 'transform/anchor/y') * height;
    const pivot = transformPoint(local, ax, ay);
    const rotation = Math.atan2(local[1], local[0]);
    const sx = Math.hypot(local[0], local[1]) || 1;
    const sy = (local[0] * local[3] - local[1] * local[2]) / sx;
    const set = (key: string, v: number): void => {
      if (!b.keyframes[key]?.length) {
        this.store.setProp(id, key, v);
      }
    };
    set('position/x', pivot.x - ax);
    set('position/y', pivot.y - ay);
    set('rotation', rotation);
    set('transform/scale/x', Math.abs(sx));
    set('transform/scale/y', Math.abs(sy) || 1);
  }

  // --- order ---
  private reorder(id: Id, to: (index: number, length: number) => number): void {
    const { parent } = this.get(id);
    if (parent === null) {
      return;
    }
    const siblings = this.get(parent).children;
    this.insertChild(parent, id, to(siblings.indexOf(id), siblings.length));
  }

  bringToFront(id: Id): void {
    this.reorder(id, (_, n) => n);
  }

  sendToBack(id: Id): void {
    this.reorder(id, () => 0);
  }

  bringForward(id: Id): void {
    this.reorder(id, (i) => i + 1);
  }

  sendBackward(id: Id): void {
    this.reorder(id, (i) => Math.max(0, i - 1));
  }

  setAlwaysOnTop(id: Id, on: boolean): void {
    this.setBool(id, 'alwaysOnTop', on);
  }

  isAlwaysOnTop(id: Id): boolean {
    return this.getBool(id, 'alwaysOnTop');
  }

  setAlwaysOnBottom(id: Id, on: boolean): void {
    this.setBool(id, 'alwaysOnBottom', on);
  }

  isAlwaysOnBottom(id: Id): boolean {
    return this.getBool(id, 'alwaysOnBottom');
  }

  // --- groups ---
  isGroupable(ids: Id[]): boolean {
    return (
      ids.length > 0 &&
      ids.every((id) => VISUAL.has(this.type(id)) && this.get(id).parent !== null) &&
      !ids.some((a) => ids.some((b) => a !== b && this.subtree(a).includes(b)))
    );
  }

  group(ids: Id[]): Id {
    if (!this.isGroupable(ids)) {
      throw new EngineError('These blocks cannot be grouped');
    }
    const page = this.ev.page(ids[0]!)!;
    const time = this.now(ids[0]!);
    const order = this.flatOrder(page);
    const sorted = [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const starts = new Map(sorted.map((id) => [id, this.ev.start(id)]));
    const worlds = new Map(sorted.map((id) => [id, this.ev.worldMatrix(id, time)]));
    const box = union(sorted.map((id) => this.ev.bounds(id, time)));
    const begin = Math.min(...starts.values());
    const top = sorted[sorted.length - 1]!;
    // A group lives directly on the page, or beside its members when they share a free track.
    const shared = this.get(top).parent!;
    const sameTrack =
      this.type(shared) === 'track' &&
      !this.ev.isAutoTrack(shared) &&
      sorted.every((id) => this.get(id).parent === shared) &&
      this.get(shared).children.every(
        (c) =>
          ids.includes(c) ||
          this.ev.end(c) <= Math.min(...starts.values()) + 1e-3 ||
          this.ev.start(c) >= Math.max(...sorted.map((id) => this.ev.end(id))) - 1e-3,
      );
    const home = sameTrack || this.type(shared) === 'group' ? shared : page;
    let anchor = top;
    while (this.get(anchor).parent !== home && this.get(anchor).parent !== null) {
      anchor = this.get(anchor).parent!;
    }
    const at = this.get(home).children.indexOf(anchor) + 1;
    const homeStart = this.type(home) === 'page' ? 0 : this.ev.start(home);
    const group = this.store.create('group', {
      props: {
        'position/x': box.x,
        'position/y': box.y,
        width: box.width,
        height: box.height,
        'playback/timeOffset': begin - homeStart,
      },
    });
    this.insertChild(home, group, at);
    for (const id of sorted) {
      this.appendChild(group, id);
      this.store.setProp(id, 'playback/timeOffset', starts.get(id)! - begin);
      if (this.get(id).transformParent === null) {
        this.shift(id, -box.x, -box.y, worlds.get(id)!, time);
      }
    }
    this.store.select(this.store.selection.some((s) => ids.includes(s)) ? [group] : this.store.selection);
    return group;
  }

  /** Re-express a block under its new parent; a pure offset keeps its keyframes intact. */
  private shift(
    id: Id,
    dx: number,
    dy: number,
    world: Parameters<typeof transformPoint>[0],
    time: number,
  ): void {
    const { keyframes } = this.get(id);
    if (keyframes['position/x']?.length || keyframes['position/y']?.length) {
      for (const [key, d] of [
        ['position/x', dx],
        ['position/y', dy],
      ] as const) {
        if (keyframes[key]?.length) {
          this.setTimedKeyframes(
            id,
            key,
            keyframes[key].map((k) => ({
              ...k,
              value: { type: 'Float', value: (k.value.value as number) + d },
            })),
          );
        } else {
          this.setFloat(id, key, this.getFloat(id, key) + d);
        }
      }
    } else {
      this.placeAt(id, world, time);
    }
  }

  ungroup(id: Id): void {
    const g = this.get(id);
    if (g.type !== 'group' || g.parent === null) {
      throw new EngineError('Not a group on a page');
    }
    const parent = g.parent;
    const at = this.get(parent).children.indexOf(id);
    const parentStart = this.type(parent) === 'page' ? 0 : this.ev.start(parent);
    const time = this.now(id);
    const children = [...g.children];
    const starts = children.map((c) => this.ev.start(c));
    const worlds = children.map((c) => this.ev.worldMatrix(c, time));
    const simple =
      Math.abs(this.getFloat(id, 'rotation')) < 1e-9 &&
      this.getFloat(id, 'transform/scale/x') === 1 &&
      this.getFloat(id, 'transform/scale/y') === 1;
    const { x, y } = { x: this.ev.num(id, 'position/x'), y: this.ev.num(id, 'position/y') };
    children.forEach((c, i) => {
      this.insertChild(parent, c, at + 1 + i);
      this.store.setProp(c, 'playback/timeOffset', starts[i]! - parentStart);
      if (simple) {
        this.shift(c, x, y, worlds[i]!, time);
      } else {
        this.placeAt(c, worlds[i]!, time);
      }
    });
    const selected = this.store.selection.includes(id);
    this.destroy(id);
    if (selected) {
      this.store.select(children);
    }
  }

  private flatOrder(root: Id): Id[] {
    return this.get(root).children.flatMap((c) => [c, ...this.flatOrder(c)]);
  }

  // --- selection ---
  select(id: Id): void {
    this.get(id);
    this.store.select([id]);
  }

  setSelected(id: Id, selected: boolean): void {
    this.get(id);
    const rest = this.store.selection.filter((s) => s !== id);
    this.store.select(selected ? [...rest, id] : rest);
  }

  isSelected(id: Id): boolean {
    return this.store.selection.includes(id);
  }

  findAllSelected(): Id[] {
    return [...this.store.selection];
  }

  onSelectionChanged = (callback: () => void): Unsubscribe => this.store.on('selection', () => callback());
  private clicks = new Set<(id: Id) => void>();
  onClicked = (callback: (id: Id) => void): Unsubscribe => {
    this.clicks.add(callback);
    return () => void this.clicks.delete(callback);
  };

  /** @internal */
  notifyClicked(id: Id): void {
    for (const fn of this.clicks) {
      fn(id);
    }
  }

  // --- generic properties ---
  /** Resolve shorthand such as `fill/solid/color` to the block that actually owns the property. */
  private owner(id: Id, property: string): [Id, string] {
    const b = this.get(id);
    const other = nameOf(b.type, property);
    if (other) {
      return [id, other.key];
    }
    if (property === 'caption/text') {
      return [id, 'text/text'];
    }
    if (property === 'fill/solid/color') {
      return [b.fill ?? id, 'fill/color/value'];
    }
    if (definitionOf(b.type, property)) {
      return [id, property];
    }
    const own = shaderProperty(b.type, property);
    if (own) {
      return [id, own];
    }
    if (property.startsWith('playback/')) {
      const m = this.ev.media(id);
      if (m !== null && definitionOf(this.type(m), property)) {
        return [m, property];
      }
    }
    for (const part of [b.fill, b.shape, b.blur]) {
      if (part !== null && definitionOf(this.type(part), property)) {
        return [part, property];
      }
    }
    return [id, property];
  }

  findAllProperties(id: Id): string[] {
    return Object.keys(propertiesOf(this.type(id)));
  }

  findBlocksWithProperty(ids: Id[], property: string): Id[] {
    return ids.filter((id) => definitionOf(this.type(id), property));
  }

  isPropertyReadable(property: string): boolean {
    return !!anyDefinition(plainName(property)?.key ?? property);
  }

  isPropertyWritable(property: string): boolean {
    return this.isPropertyReadable(property);
  }

  getPropertyType(property: string): PropertyType {
    const other = plainName(property);
    const d = anyDefinition(other?.key ?? property);
    if (other?.type) {
      return other.type;
    }
    if (!d) {
      throw new EngineError(`Unknown property "${property}"`);
    }
    return d.type;
  }

  getEnumValues(property: string): string[] {
    const n = plainName(property);
    return n?.type === 'Enum'
      ? Object.keys(n.values!)
      : [...(anyDefinition(n?.key ?? property)?.values ?? [])];
  }

  private write(id: Id, property: string, types: PropertyType[], value: PropertyValue): void {
    const [target, key] = this.owner(id, property);
    const type = this.type(target);
    const d = definitionOf(type, key);
    if (!d) {
      throw new EngineError(`"${property}" is not a property of ${type} (block ${id})`);
    }
    if (!types.includes(d.type)) {
      throw new EngineError(`"${property}" is ${d.type}, not ${types.join(' or ')}`);
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new EngineError(`"${property}" needs a finite number`);
      }
      if (d.min !== undefined) {
        value = Math.max(d.min, value);
      }
      if (d.max !== undefined) {
        value = Math.min(d.max, value);
      }
      if (d.type === 'Int') {
        value = Math.round(value);
      }
    }
    if (d.type === 'Enum' && !d.values!.includes(value as string)) {
      throw new EngineError(`"${String(value)}" is not valid for "${property}". Use ${d.values!.join(', ')}`);
    }
    // Turned around, the same part of the file counts from the other end.
    if (key === 'playback/reversed' && !!value !== this.ev.reversed(target)) {
      const all = this.ev.fileLength(target);
      const trim = this.raw(target, 'playback/trimOffset');
      const span = this.raw(target, 'playback/trimLength') || Math.max(0, all - trim);
      if (all > 0) {
        this.store.setProp(target, 'playback/trimOffset', Math.max(0, all - trim - span));
      }
    }
    this.store.setProp(target, key, value);
    // A new file isn't one of the sizes of the old one.
    const sizes = setOf(key);
    const kept = sizes ? (this.get(target).props[sizes] as unknown as Source[] | undefined) : undefined;
    if (kept?.length && !kept.some((x) => x.uri === value)) {
      this.store.setProp(target, sizes!, []);
    }
  }

  private read<T extends PropertyValue>(id: Id, property: string): T {
    const [target, key] = this.owner(id, property);
    if (!definitionOf(this.type(target), key)) {
      throw new EngineError(`"${property}" is not a property of ${this.type(target)} (block ${id})`);
    }
    return this.ev.raw<T>(target, key);
  }

  setBool(id: Id, property: string, value: boolean): void {
    const n = nameOf(this.type(id), property);
    if (n?.type === 'Bool') {
      return this.write(id, property, ['Enum'], toOwn(n, property, !!value) as string);
    }
    this.write(id, property, ['Bool'], !!value);
  }

  getBool(id: Id, property: string): boolean {
    return fromOwn(nameOf(this.type(id), property), this.read(id, property)) as boolean;
  }

  setInt(id: Id, property: string, value: number): void {
    this.write(id, property, ['Int'], value);
  }

  getInt(id: Id, property: string): number {
    return this.read(id, property);
  }

  setFloat(id: Id, property: string, value: number): void {
    this.write(id, property, ['Float', 'Double', 'Int'], value);
  }

  getFloat(id: Id, property: string): number {
    return this.read(id, property);
  }

  setDouble(id: Id, property: string, value: number): void {
    this.write(id, property, ['Double', 'Float'], value);
  }

  getDouble(id: Id, property: string): number {
    return this.read(id, property);
  }

  setString(id: Id, property: string, value: string): void {
    this.write(id, property, ['String'], value);
  }

  getString(id: Id, property: string): string {
    return this.read(id, property);
  }

  setEnum(id: Id, property: string, value: string): void {
    this.write(id, property, ['Enum'], toOwn(nameOf(this.type(id), property), property, value) as string);
  }

  getEnum(id: Id, property: string): string {
    return fromOwn(nameOf(this.type(id), property), this.read(id, property)) as string;
  }

  setColor(id: Id, property: string, value: Color): void {
    this.write(id, property, ['Color'], checkColor(value));
  }

  getColor(id: Id, property: string): Color {
    return { ...this.read<Color>(id, property) };
  }

  setGradientColorStops(id: Id, property: string, stops: GradientColorStop[]): void {
    if (stops.length < 2) {
      throw new EngineError('A gradient needs at least two color stops');
    }
    this.write(
      id,
      property,
      ['Struct'],
      stops.map((s) => ({ stop: s.stop, color: checkColor(s.color) })).sort((a, b) => a.stop - b.stop),
    );
  }

  /** A list or object value, such as the points of a color curve. */
  setStruct(id: Id, property: string, value: PropertyValue): void {
    if (property === 'modifier/mask/path') {
      if (
        !Array.isArray(value) ||
        value.length > 500 ||
        !(value as { x?: unknown }[]).every(
          (p) =>
            p &&
            typeof p === 'object' &&
            ['x', 'y'].every((k) => Number.isFinite((p as Record<string, number>)[k])) &&
            Object.values(p).every((n) => Number.isFinite(n)),
        )
      ) {
        throw new EngineError(
          'A mask path is a list of points like {"x":0.2,"y":0.3}, from 0 to 1 across the clip, with optional handles ix, iy, ox, oy',
        );
      }
      value = (value as { x: number; y: number }[]).map((p) => ({ ...p }));
    }
    if (/^effect\/color\/curve\//.test(property)) {
      if (
        !Array.isArray(value) ||
        value.length > 32 ||
        !(value as { x?: unknown; y?: unknown }[]).every(
          (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y),
        )
      ) {
        throw new EngineError('A curve is a list of up to 32 points like {"x":0.5,"y":0.6}, from 0 to 1');
      }
      value = [...(value as { x: number; y: number }[])]
        .map(({ x, y }) => ({ x, y }))
        .sort((a, b) => a.x - b.x) as never;
    }
    this.write(id, property, ['Struct'], value);
  }

  getStruct(id: Id, property: string): PropertyValue {
    return structuredClone(this.read<PropertyValue>(id, property));
  }

  getGradientColorStops(id: Id, property: string): GradientColorStop[] {
    return structuredClone(this.read<GradientColorStop[]>(id, property));
  }

  // --- metadata, scopes and state ---
  setMetadata(id: Id, key: string, value: string): void {
    this.store.patch(id, { meta: { ...this.get(id).meta, [key]: value } });
  }

  getMetadata(id: Id, key: string): string {
    const v = this.get(id).meta[key];
    if (v === undefined) {
      throw new EngineError(`No metadata "${key}" on block ${id}`);
    }
    return v;
  }

  hasMetadata(id: Id, key: string): boolean {
    return key in this.get(id).meta;
  }

  findAllMetadata(id: Id): string[] {
    return Object.keys(this.get(id).meta);
  }

  removeMetadata(id: Id, key: string): void {
    const { [key]: _, ...meta } = this.get(id).meta;
    this.store.patch(id, { meta });
  }

  private engine!: SceneEngine;
  /** @internal */
  connect(engine: SceneEngine): void {
    this.engine = engine;
  }

  /** Leave a part of a block open, or lock it, for people who aren't the creator. */
  setScopeEnabled(id: Id, scope: string, enabled: boolean): void {
    this.store.patch(id, { scopes: { ...this.get(id).scopes, [scope]: enabled } });
  }

  isScopeEnabled(id: Id, scope: string): boolean {
    return this.get(id).scopes[scope] ?? this.get(id).scopes['*'] ?? false;
  }

  /** Whether the person editing now may do this, by their role, the global setting and the block. */
  isAllowedByScope(id: Id, scope: string): boolean {
    this.get(id);
    return allowed(this.engine, id, scope);
  }

  // --- placeholders ---
  /** Marks a block as something to fill in. */
  setPlaceholderEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'placeholder/enabled', v);
  }

  isPlaceholderEnabled(id: Id): boolean {
    const b = this.get(id);
    return !b.type.includes('/') && b.props['placeholder/enabled'] === true;
  }

  findAllPlaceholders(): Id[] {
    return this.store
      .all()
      .filter((b) => b.props['placeholder/enabled'] === true)
      .map((b) => b.id);
  }

  private slot(id: Id): Id {
    return this.type(id).includes('/') ? (this.store.ownerOf(id) ?? id) : id;
  }

  supportsPlaceholderBehavior(id: Id): boolean {
    return ['graphic', 'text', 'audio'].includes(this.type(this.slot(id)));
  }

  /** Takes a block or its fill. */
  setPlaceholderBehaviorEnabled(id: Id, v: boolean): void {
    this.setBool(this.slot(id), 'placeholder/behavior', v);
  }

  isPlaceholderBehaviorEnabled(id: Id): boolean {
    return this.getBool(this.slot(id), 'placeholder/behavior');
  }

  supportsPlaceholderControls(id: Id): boolean {
    return this.type(id) === 'graphic';
  }

  setPlaceholderControlsOverlayEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'placeholder/overlay', v);
  }

  isPlaceholderControlsOverlayEnabled(id: Id): boolean {
    return this.getBool(id, 'placeholder/overlay');
  }

  setPlaceholderControlsButtonEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'placeholder/button', v);
  }

  isPlaceholderControlsButtonEnabled(id: Id): boolean {
    return this.getBool(id, 'placeholder/button');
  }

  // --- variables ---
  /** @internal */
  resolve(id: Id, property: string): [Id, string] {
    return this.owner(id, property);
  }

  /** Make a property follow a variable. */
  setVariableBinding(id: Id, property: string, key: string): void {
    this.engine.variable.bind(id, property, key);
  }

  getVariableBinding(id: Id, property: string): string | null {
    return this.engine.variable.bound(id, property);
  }

  removeVariableBinding(id: Id, property: string): void {
    this.engine.variable.unbind(id, property);
  }

  findAllVariableBindings(id: Id): { property: string; key: string }[] {
    return Object.entries(this.get(id).meta)
      .filter(([k]) => k.startsWith('bind:'))
      .map(([k, key]) => ({ property: k.slice(5), key }));
  }

  findAllReferencedVariables(id: Id): string[] {
    const own = new Set(this.subtree(id));
    return [
      ...new Set(
        this.engine.variable
          .findAllUses()
          .filter((u) => own.has(u.block))
          .map((u) => u.key),
      ),
    ];
  }

  referencesAnyVariables(id: Id): boolean {
    return this.findAllReferencedVariables(id).length > 0;
  }

  getBindableVariableType(id: Id, property: string): string | null {
    const [t, p] = this.owner(id, property);
    const d = definitionOf(this.type(t), p);
    return d ? bindable(p, d.type) : null;
  }

  /** Another file in a fill: start its framing over. @internal */
  mediaChanged(fill: Id): void {
    const id = this.store.all().find((b) => b.fill === fill)?.id;
    if (id === undefined || this.type(id) !== 'graphic') {
      return;
    }
    const { props } = this.get(id);
    if (!Object.keys(props).some((k) => k.startsWith('crop/')) && this.getContentFillMode(id) !== 'Crop') {
      return;
    }
    this.store.patch(id, {
      props: Object.fromEntries(Object.entries(props).filter(([k]) => !k.startsWith('crop/'))),
    });
    this.setContentFillMode(id, 'Cover');
  }

  // --- layout ---
  private now(id: Id): number {
    const page = this.ev.page(id);
    return page === null ? 0 : (this.store.time.get(page) ?? 0);
  }

  getPositionX(id: Id): number {
    return this.getFloat(id, 'position/x');
  }

  setPositionX(id: Id, v: number): void {
    this.setFloat(id, 'position/x', v);
  }

  getPositionY(id: Id): number {
    return this.getFloat(id, 'position/y');
  }

  setPositionY(id: Id, v: number): void {
    this.setFloat(id, 'position/y', v);
  }

  setPosition(id: Id, x: number, y: number): void {
    this.setPositionX(id, x);
    this.setPositionY(id, y);
  }

  getPositionXMode(id: Id): string {
    return this.getEnum(id, 'position/x/mode');
  }

  setPositionXMode(id: Id, m: string): void {
    this.setEnum(id, 'position/x/mode', m);
  }

  getPositionYMode(id: Id): string {
    return this.getEnum(id, 'position/y/mode');
  }

  setPositionYMode(id: Id, m: string): void {
    this.setEnum(id, 'position/y/mode', m);
  }

  getWidth(id: Id): number {
    return this.getFloat(id, 'width');
  }

  setWidth(id: Id, v: number): void {
    this.fix(id, 'width');
    this.setFloat(id, 'width', v);
  }

  getHeight(id: Id): number {
    return this.getFloat(id, 'height');
  }

  setHeight(id: Id, v: number): void {
    this.fix(id, 'height');
    this.setFloat(id, 'height', v);
  }

  private fix(id: Id, axis: 'width' | 'height'): void {
    if (this.type(id) === 'text' && this.getEnum(id, `${axis}/mode`) === 'Auto') {
      this.setEnum(id, `${axis}/mode`, 'Absolute');
    }
  }

  setSize(id: Id, width: number, height: number): void {
    this.setWidth(id, width);
    this.setHeight(id, height);
  }

  getWidthMode(id: Id): string {
    return this.getEnum(id, 'width/mode');
  }

  setWidthMode(id: Id, m: string): void {
    this.setEnum(id, 'width/mode', m);
  }

  getHeightMode(id: Id): string {
    return this.getEnum(id, 'height/mode');
  }

  setHeightMode(id: Id, m: string): void {
    this.setEnum(id, 'height/mode', m);
  }

  getFrameX(id: Id): number {
    const at = this.now(id);
    const { parent } = this.get(id);
    const v = this.ev.num(id, 'position/x', at - this.ev.start(id));
    return parent !== null && this.ev.raw(id, 'position/x/mode') === 'Percent'
      ? v * this.ev.size(parent, at).width
      : v;
  }

  getFrameY(id: Id): number {
    const at = this.now(id);
    const { parent } = this.get(id);
    const v = this.ev.num(id, 'position/y', at - this.ev.start(id));
    return parent !== null && this.ev.raw(id, 'position/y/mode') === 'Percent'
      ? v * this.ev.size(parent, at).height
      : v;
  }

  getFrameWidth(id: Id): number {
    return this.ev.size(id, this.now(id)).width;
  }

  getFrameHeight(id: Id): number {
    return this.ev.size(id, this.now(id)).height;
  }

  getRotation(id: Id): number {
    return this.getFloat(id, 'rotation');
  }

  /** Turns a block around its middle. With its anchor elsewhere, such as in a corner, its position changes along, so the middle stays. */
  setRotation(id: Id, radians: number): void {
    const at = this.now(id);
    const t = at - this.ev.start(id);
    const { width, height } = this.ev.size(id, at);
    const middle = (): { x: number; y: number } =>
      transformPoint(this.ev.localMatrix(id, at), width / 2, height / 2);
    const was = middle();
    this.setFloat(id, 'rotation', radians);
    const is = middle();
    const dx = was.x - is.x;
    const dy = was.y - is.y;
    if (
      Math.abs(dx) + Math.abs(dy) > 1e-9 &&
      this.getPositionXMode(id) === 'Absolute' &&
      this.getPositionYMode(id) === 'Absolute' &&
      !this.getTimedKeyframes(id, 'position/x').length &&
      !this.getTimedKeyframes(id, 'position/y').length
    ) {
      this.setFloat(id, 'position/x', this.ev.num(id, 'position/x', t) + dx);
      this.setFloat(id, 'position/y', this.ev.num(id, 'position/y', t) + dy);
    }
  }

  getFlipHorizontal(id: Id): boolean {
    return this.getBool(id, 'flip/horizontal');
  }

  setFlipHorizontal(id: Id, v: boolean): void {
    this.flip(id, 'flip/horizontal', v);
  }

  /** Mirrored as it stands on screen: a turned clip leans the other way afterwards. */
  private flip(id: Id, key: string, v: boolean): void {
    if (this.getBool(id, key) === v) {
      return;
    }
    this.setBool(id, key, v);
    const { rotation } = this.get(id).keyframes;
    if (rotation?.length) {
      this.setTimedKeyframes(
        id,
        'rotation',
        rotation.map((k) => ({ ...k, value: { type: 'Float', value: -(k.value.value as number) } })),
      );
    } else if (this.getRotation(id)) {
      this.setRotation(id, -this.getRotation(id));
    }
  }

  getFlipVertical(id: Id): boolean {
    return this.getBool(id, 'flip/vertical');
  }

  setFlipVertical(id: Id, v: boolean): void {
    this.flip(id, 'flip/vertical', v);
  }

  isTransformLocked(id: Id): boolean {
    return this.getBool(id, 'transformLocked');
  }

  setTransformLocked(id: Id, v: boolean): void {
    this.setBool(id, 'transformLocked', v);
  }

  getGlobalBoundingBoxX(id: Id): number {
    return this.ev.bounds(id, this.now(id)).x;
  }

  getGlobalBoundingBoxY(id: Id): number {
    return this.ev.bounds(id, this.now(id)).y;
  }

  getGlobalBoundingBoxWidth(id: Id): number {
    return this.ev.bounds(id, this.now(id)).width;
  }

  getGlobalBoundingBoxHeight(id: Id): number {
    return this.ev.bounds(id, this.now(id)).height;
  }

  /** Resize a block, and everything that should grow with it, around an anchor given in 0..1. */
  scale(target: Id | Id[], factor: number, anchorX = 0, anchorY = 0): void {
    if (!(factor > 0)) {
      throw new EngineError('Scale must be positive');
    }
    for (const id of Array.isArray(target) ? target : [target]) {
      const { width, height } = this.ev.size(id, this.now(id));
      this.setPosition(
        id,
        this.getPositionX(id) - width * (factor - 1) * anchorX,
        this.getPositionY(id) - height * (factor - 1) * anchorY,
      );
      this.grow(id, factor);
    }
  }

  private grow(id: Id, f: number): void {
    const b = this.get(id);
    const mul = (key: string): void => {
      if (b.keyframes[key]?.length) {
        this.setTimedKeyframes(
          id,
          key,
          b.keyframes[key].map((k) => ({
            ...k,
            value: { type: 'Float', value: (k.value.value as number) * f },
          })),
        );
      }
      this.store.setProp(id, key, this.ev.raw<number>(id, key) * f);
    };
    mul('width');
    mul('height');
    if (b.type === 'text') {
      mul('text/fontSize');
      mul('text/letterSpacing');
    }
    if (definitionOf(b.type, 'stroke/width')) {
      mul('stroke/width');
    }
    if (b.shape !== null) {
      for (const key of Object.keys(this.get(b.shape).props)) {
        if (key.includes('cornerRadius')) {
          this.store.setProp(b.shape, key, (this.get(b.shape).props[key] as number) * f);
        }
      }
    }
    for (const c of b.children) {
      this.store.setProp(c, 'position/x', this.getPositionX(c) * f);
      this.store.setProp(c, 'position/y', this.getPositionY(c) * f);
      this.grow(c, f);
    }
  }

  fillParent(id: Id): void {
    const { parent } = this.get(id);
    if (parent === null) {
      return;
    }
    const { width, height } = this.ev.size(parent, this.now(id));
    this.setSize(id, width, height);
    this.setPosition(id, 0, 0);
    this.setRotation(id, 0);
  }

  isAlignable(ids: Id[]): boolean {
    return ids.length > 0 && ids.every((id) => VISUAL.has(this.type(id)));
  }

  private align(ids: Id[], axis: 'x' | 'y', at: number): void {
    const page = this.ev.page(ids[0]!)!;
    const time = this.now(ids[0]!);
    const size = axis === 'x' ? 'width' : 'height';
    const boxes = ids.map((id) => this.ev.bounds(id, time));
    const frame = ids.length === 1 ? { x: 0, y: 0, ...this.ev.size(page, time) } : union(boxes);
    ids.forEach((id, i) => {
      const delta = frame[axis] + (frame[size] - boxes[i]![size]) * at - boxes[i]![axis];
      this.setFloat(id, `position/${axis}`, this.getFloat(id, `position/${axis}`) + delta);
    });
  }

  alignHorizontally(ids: Id[], alignment: 'Left' | 'Center' | 'Right'): void {
    this.align(ids, 'x', { Left: 0, Center: 0.5, Right: 1 }[alignment]);
  }

  alignVertically(ids: Id[], alignment: 'Top' | 'Center' | 'Bottom'): void {
    this.align(ids, 'y', { Top: 0, Center: 0.5, Bottom: 1 }[alignment]);
  }

  // --- appearance ---
  isVisible(id: Id): boolean {
    return this.getBool(id, 'visible');
  }

  setVisible(id: Id, v: boolean): void {
    this.setBool(id, 'visible', v);
  }

  isClipped(id: Id): boolean {
    return this.getBool(id, 'clipped');
  }

  setClipped(id: Id, v: boolean): void {
    this.setBool(id, 'clipped', v);
  }

  supportsOpacity(id: Id): boolean {
    return FILTERED.has(this.type(id));
  }

  setOpacity(id: Id, v: number): void {
    this.setFloat(id, 'opacity', v);
  }

  getOpacity(id: Id): number {
    return this.getFloat(id, 'opacity');
  }

  supportsBlendMode(id: Id): boolean {
    return VISUAL.has(this.type(id));
  }

  setBlendMode(id: Id, mode: (typeof BLEND_MODES)[number]): void {
    this.setEnum(id, 'blend/mode', mode);
  }

  getBlendMode(id: Id): string {
    return this.getEnum(id, 'blend/mode');
  }

  getMatte(id: Id): BlockMatte | null {
    const m = this.get(id).matte;
    return m && { ...m };
  }

  /** Show a block only where another block is opaque (or bright). The source stops drawing on its own. */
  setMatte(id: Id, source: Id | null, mode: MatteMode = 'Alpha'): void {
    if (source === null) {
      return this.store.patch(id, { matte: null });
    }
    if (source === id || this.subtree(source).includes(id) || this.subtree(id).includes(source)) {
      throw new EngineError('A block cannot be its own matte');
    }
    if (!VISUAL.has(this.type(source))) {
      throw new EngineError('A matte must be a graphic, text or group');
    }
    this.store.patch(id, { matte: { source, mode } });
  }

  // --- fill ---
  supportsFill(id: Id): boolean {
    return ['graphic', 'page', 'text'].includes(this.type(id));
  }

  getFill(id: Id): Id | null {
    return this.get(id).fill;
  }

  setFill(id: Id, fill: Id): void {
    this.swapPart(id, 'fill', fill, 'fill/');
  }

  isFillEnabled(id: Id): boolean {
    return this.getBool(id, 'fill/enabled');
  }

  setFillEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'fill/enabled', v);
  }

  setFillSolidColor(id: Id, r: number, g: number, b: number, a = 1): void {
    const { fill } = this.get(id);
    if (fill === null || this.type(fill) !== 'fill/color') {
      this.setFill(id, this.createFill('color', true));
    }
    this.setColor(this.get(id).fill!, 'fill/color/value', { r, g, b, a });
  }

  getFillSolidColor(id: Id): [number, number, number, number] {
    const c = this.getColor(id, 'fill/solid/color');
    return [c.r, c.g, c.b, c.a];
  }

  private swapPart(
    id: Id,
    slot:
      | 'fill'
      | 'shape'
      | 'blur'
      | 'inAnimation'
      | 'loopAnimation'
      | 'outAnimation'
      | 'transition'
      | 'headTransition'
      | 'tailTransition',
    part: Id | null,
    family: string,
  ): void {
    if (part !== null && !this.type(part).startsWith(family)) {
      throw new EngineError(`Expected a ${family.slice(0, -1)}, got ${this.type(part)}`);
    }
    const old = this.get(id)[slot];
    if (old === part) {
      return;
    }
    this.store.patch(id, { [slot]: part });
    // A part can be shared by several blocks; it goes away with its last user.
    if (old !== null && this.store.has(old) && !this.store.all().some((b) => this.parts(b).includes(old))) {
      for (const d of this.subtree(old)) {
        this.store.remove(d);
      }
    }
  }

  supportsContentFillMode(id: Id): boolean {
    return this.type(id) === 'graphic';
  }

  setContentFillMode(id: Id, m: 'Crop' | 'Cover' | 'Contain'): void {
    this.setEnum(id, 'contentFill/mode', m);
  }

  getContentFillMode(id: Id): string {
    return this.getEnum(id, 'contentFill/mode');
  }

  // --- crop ---
  supportsCrop(id: Id): boolean {
    return this.type(id) === 'graphic';
  }

  private crop(id: Id, key: string, v: number): void {
    if (this.getContentFillMode(id) !== 'Crop') {
      this.setContentFillMode(id, 'Crop');
    }
    this.setFloat(id, `crop/${key}`, v);
  }

  setCropScaleX(id: Id, v: number): void {
    this.crop(id, 'scaleX', v);
  }

  getCropScaleX(id: Id): number {
    return this.getFloat(id, 'crop/scaleX');
  }

  setCropScaleY(id: Id, v: number): void {
    this.crop(id, 'scaleY', v);
  }

  getCropScaleY(id: Id): number {
    return this.getFloat(id, 'crop/scaleY');
  }

  setCropScaleRatio(id: Id, v: number): void {
    this.crop(id, 'scaleRatio', v);
  }

  getCropScaleRatio(id: Id): number {
    return this.getFloat(id, 'crop/scaleRatio');
  }

  setCropRotation(id: Id, v: number): void {
    this.crop(id, 'rotation', v);
  }

  getCropRotation(id: Id): number {
    return this.getFloat(id, 'crop/rotation');
  }

  setCropTranslationX(id: Id, v: number): void {
    this.crop(id, 'translationX', v);
  }

  getCropTranslationX(id: Id): number {
    return this.getFloat(id, 'crop/translationX');
  }

  setCropTranslationY(id: Id, v: number): void {
    this.crop(id, 'translationY', v);
  }

  getCropTranslationY(id: Id): number {
    return this.getFloat(id, 'crop/translationY');
  }

  resetCrop(id: Id): void {
    for (const k of ['scaleX', 'scaleY', 'scaleRatio']) {
      this.setFloat(id, `crop/${k}`, 1);
    }
    for (const k of ['rotation', 'translationX', 'translationY']) {
      this.setFloat(id, `crop/${k}`, 0);
    }
    this.setContentFillMode(id, 'Cover');
  }

  // --- shape, modifiers, effects, blur ---
  supportsShape(id: Id): boolean {
    return this.type(id) === 'graphic' || this.type(id) === 'modifier/mask';
  }

  getShape(id: Id): Id | null {
    return this.get(id).shape;
  }

  /** On a mask, the shape is stretched over the clip and used until its path is drawn by hand. */
  setShape(id: Id, shape: Id): void {
    this.swapPart(id, 'shape', shape, 'shape/');
  }

  supportsModifiers(id: Id): boolean {
    const t = this.type(id);
    return FILTERED.has(t) || t.startsWith('shape/');
  }

  getModifiers(id: Id): Id[] {
    return [...this.get(id).modifiers];
  }

  insertModifier(id: Id, modifier: Id, index: number): void {
    this.insertPart(id, 'modifiers', modifier, index, 'modifier/');
  }

  appendModifier(id: Id, modifier: Id): void {
    this.insertModifier(id, modifier, Infinity);
  }

  removeModifier(id: Id, index: number): void {
    this.removePart(id, 'modifiers', index);
  }

  supportsEffects(id: Id): boolean {
    return FILTERED.has(this.type(id));
  }

  getEffects(id: Id): Id[] {
    return [...this.get(id).effects];
  }

  insertEffect(id: Id, effect: Id, index: number): void {
    this.insertPart(id, 'effects', effect, index, 'effect/');
  }

  appendEffect(id: Id, effect: Id): void {
    this.insertEffect(id, effect, Infinity);
  }

  /** Put an effect at another place. They work from the first to the last, so the order changes the picture. */
  moveEffect(id: Id, from: number, to: number): void {
    const effect = this.getEffects(id)[from];
    if (effect === undefined) {
      throw new EngineError(`No effect at index ${from}`);
    }
    this.insertEffect(id, effect, Math.max(0, to));
  }

  removeEffect(id: Id, index: number): void {
    this.removePart(id, 'effects', index);
  }

  setEffectEnabled(effect: Id, v: boolean): void {
    this.setBool(effect, 'effect/enabled', v);
  }

  isEffectEnabled(effect: Id): boolean {
    return this.getBool(effect, 'effect/enabled');
  }

  private insertPart(id: Id, slot: 'effects' | 'modifiers', part: Id, index: number, family: string): void {
    if (!this.type(part).startsWith(family)) {
      throw new EngineError(`Expected a ${family.slice(0, -1)}, got ${this.type(part)}`);
    }
    const list = this.get(id)[slot].filter((p) => p !== part);
    list.splice(Math.min(index, list.length), 0, part);
    this.store.patch(id, { [slot]: list });
  }

  private removePart(id: Id, slot: 'effects' | 'modifiers', index: number): void {
    const part = this.get(id)[slot][index];
    if (part === undefined) {
      throw new EngineError(`No entry at index ${index}`);
    }
    this.store.patch(id, { [slot]: this.get(id)[slot].filter((_, i) => i !== index) });
    this.store.remove(part);
  }

  supportsBlur(id: Id): boolean {
    return FILTERED.has(this.type(id));
  }

  setBlur(id: Id, blur: Id): void {
    this.swapPart(id, 'blur', blur, 'blur/');
  }

  getBlur(id: Id): Id | null {
    return this.get(id).blur;
  }

  setBlurEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'blur/enabled', v);
  }

  isBlurEnabled(id: Id): boolean {
    return this.getBool(id, 'blur/enabled');
  }

  // --- stroke ---
  supportsStroke(id: Id): boolean {
    return ['graphic', 'text'].includes(this.type(id));
  }

  setStrokeEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'stroke/enabled', v);
  }

  isStrokeEnabled(id: Id): boolean {
    return this.getBool(id, 'stroke/enabled');
  }

  setStrokeColor(id: Id, c: Color): void {
    this.setColor(id, 'stroke/color', c);
  }

  getStrokeColor(id: Id): Color {
    return this.getColor(id, 'stroke/color');
  }

  setStrokeWidth(id: Id, v: number): void {
    this.setFloat(id, 'stroke/width', v);
  }

  getStrokeWidth(id: Id): number {
    return this.getFloat(id, 'stroke/width');
  }

  setStrokeStyle(id: Id, v: string): void {
    this.setEnum(id, 'stroke/style', v);
  }

  getStrokeStyle(id: Id): string {
    return this.getEnum(id, 'stroke/style');
  }

  setStrokePosition(id: Id, v: string): void {
    this.setEnum(id, 'stroke/position', v);
  }

  getStrokePosition(id: Id): string {
    return this.getEnum(id, 'stroke/position');
  }

  setStrokeCornerGeometry(id: Id, v: string): void {
    this.setEnum(id, 'stroke/cornerGeometry', v);
  }

  getStrokeCornerGeometry(id: Id): string {
    return this.getEnum(id, 'stroke/cornerGeometry');
  }

  // --- drop shadow ---
  supportsDropShadow(id: Id): boolean {
    return ['graphic', 'text'].includes(this.type(id));
  }

  setDropShadowEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'dropShadow/enabled', v);
  }

  isDropShadowEnabled(id: Id): boolean {
    return this.getBool(id, 'dropShadow/enabled');
  }

  setDropShadowColor(id: Id, c: Color): void {
    this.setColor(id, 'dropShadow/color', c);
  }

  getDropShadowColor(id: Id): Color {
    return this.getColor(id, 'dropShadow/color');
  }

  setDropShadowOffsetX(id: Id, v: number): void {
    this.setFloat(id, 'dropShadow/offset/x', v);
  }

  getDropShadowOffsetX(id: Id): number {
    return this.getFloat(id, 'dropShadow/offset/x');
  }

  setDropShadowOffsetY(id: Id, v: number): void {
    this.setFloat(id, 'dropShadow/offset/y', v);
  }

  getDropShadowOffsetY(id: Id): number {
    return this.getFloat(id, 'dropShadow/offset/y');
  }

  setDropShadowBlurRadiusX(id: Id, v: number): void {
    this.setFloat(id, 'dropShadow/blurRadius/x', v);
  }

  getDropShadowBlurRadiusX(id: Id): number {
    return this.getFloat(id, 'dropShadow/blurRadius/x');
  }

  setDropShadowBlurRadiusY(id: Id, v: number): void {
    this.setFloat(id, 'dropShadow/blurRadius/y', v);
  }

  getDropShadowBlurRadiusY(id: Id): number {
    return this.getFloat(id, 'dropShadow/blurRadius/y');
  }

  supportsBackgroundColor(id: Id): boolean {
    return this.type(id) === 'text';
  }

  setBackgroundColorEnabled(id: Id, v: boolean): void {
    this.setBool(id, 'backgroundColor/enabled', v);
  }

  isBackgroundColorEnabled(id: Id): boolean {
    return this.getBool(id, 'backgroundColor/enabled');
  }

  // --- text ---
  /** The stretch a call means: all of it by default, or what is selected in an open text field. */
  private stretch(id: Id, from = -1, to = -1): { from: number; to: number; whole: boolean } {
    const n = this.getString(id, 'text/text').length;
    const c = this.cursor?.id === id && this.cursor.to > this.cursor.from ? this.cursor : null;
    if (from < 0 && to < 0 && c) {
      return { from: c.from, to: c.to, whole: c.from <= 0 && c.to >= n };
    }
    const a = Math.min(n, Math.max(0, from));
    const b = to < 0 ? n : Math.min(n, to);
    return { from: a, to: b, whole: a <= 0 && b >= n };
  }

  private cursor: { id: Id; from: number; to: number } | null = null;
  /** The person's selection inside a text being edited. Styling calls without a range use it. */
  setTextCursorRange(
    range: { from: number; to: number } | null,
    id: Id | null = this.cursor?.id ?? this.findAllSelected().find((x) => this.type(x) === 'text') ?? null,
  ): void {
    this.cursor =
      range && id !== null
        ? { id, from: Math.min(range.from, range.to), to: Math.max(range.from, range.to) }
        : null;
    this.store.emit('state');
  }

  getTextCursorRange(): { from: number; to: number } {
    return this.cursor ? { from: this.cursor.from, to: this.cursor.to } : { from: -1, to: -1 };
  }

  private runs(id: Id): TextRun[] {
    return this.read<TextRun[]>(id, 'text/runs');
  }

  private span<K extends keyof Span>(
    id: Id,
    key: K,
    value: Span[K],
    from: number | undefined,
    to: number | undefined,
    whole: () => void,
  ): void {
    const s = this.stretch(id, from, to);
    const n = this.getString(id, 'text/text').length;
    if (s.whole) {
      whole();
      if (this.runs(id).some((r) => r[key] !== undefined)) {
        this.write(id, 'text/runs', ['Struct'], restyle(this.runs(id), 0, n, { [key]: undefined } as Span));
      }
      return;
    }
    this.write(id, 'text/runs', ['Struct'], restyle(this.runs(id), s.from, s.to, { [key]: value } as Span));
  }

  private spans<K extends keyof Span>(
    id: Id,
    key: K,
    base: NonNullable<Span[K]>,
    from?: number,
    to?: number,
  ): NonNullable<Span[K]>[] {
    const s = this.stretch(id, from, to);
    return structuredClone(valuesIn(this.runs(id), s.from, s.to, key, base));
  }

  /** The runs of one look each, covering the whole text. */
  /** @internal */
  styleText<K extends keyof Span>(id: Id, key: K, value: Span[K], from?: number, to?: number): void {
    this.span(id, key, value, from, to, () => {
      const all = this.getString(id, 'text/text').length;
      this.setStruct(
        id,
        'text/runs',
        restyle(this.runs(id), 0, Math.max(1, all), { [key]: value } as Span) as never,
      );
    });
  }

  /** @internal */
  styleValues<K extends keyof Span>(
    id: Id,
    key: K,
    base: NonNullable<Span[K]>,
    from?: number,
    to?: number,
  ): NonNullable<Span[K]>[] {
    return this.spans(id, key, base, from, to);
  }

  getTextRuns(id: Id): {
    from: number;
    to: number;
    text: string;
    color: Color;
    fontWeight: string;
    fontStyle: string;
    fontSize: number;
    typeface: Typeface;
    textCase: TextCase;
    decoration: { lines: string[] };
  }[] {
    const text = this.getString(id, 'text/text');
    const cuts = [...new Set([0, text.length, ...this.runs(id).flatMap((r) => [r.from, r.to])])].sort(
      (a, b) => a - b,
    );
    return cuts.slice(0, -1).map((from, i) => {
      const to = cuts[i + 1]!;
      return {
        from,
        to,
        text: text.slice(from, to),
        color: this.getTextColors(id, from, to)[0]!,
        fontWeight: this.getTextFontWeights(id, from, to)[0]!,
        fontStyle: this.getTextFontStyles(id, from, to)[0]!,
        fontSize: this.getTextFontSizes(id, {}, from, to)[0]!,
        typeface: this.getTypefaces(id, from, to)[0]!,
        textCase: this.getTextCases(id, from, to)[0]!,
        decoration: this.getTextDecorations(id, from, to)[0]!,
      };
    });
  }

  replaceText(id: Id, text: string, from = 0, to = Infinity): void {
    const old = this.getString(id, 'text/text');
    const all = from <= 0 && to >= old.length;
    const a = Math.max(0, Math.min(from, old.length));
    const b = Math.max(a, Math.min(to, old.length));
    const next = all ? text : old.slice(0, a) + text + old.slice(b);
    if (next === old) {
      return;
    }
    // A whole new value from a text field is usually a small edit: find it, so styles stay where they were.
    let head = 0;
    let tail = 0;
    while (head < Math.min(old.length, next.length) && old[head] === next[head]) {
      head++;
    }
    while (
      tail < Math.min(old.length, next.length) - head &&
      old[old.length - 1 - tail] === next[next.length - 1 - tail]
    ) {
      tail++;
    }
    // A new line belongs to the line it was opened from, not to the one it pushed down.
    if (
      head > 0 &&
      old[head - 1] === '\n' &&
      (head + tail === old.length
        ? next[next.length - tail - 1] === '\n'
        : head + tail === next.length && old[old.length - tail - 1] === '\n')
    ) {
      head--;
      tail++;
    }
    const f = head;
    const t = old.length - tail;
    const added = next.length - tail - head;
    const lists = this.read<(ListLine | null)[]>(id, 'text/lists');
    const timings = this.read<TextTiming[]>(id, 'text/timings');
    this.setString(id, 'text/text', next);
    if (this.runs(id).length) {
      this.write(id, 'text/runs', ['Struct'], moved(this.runs(id), f, t, added));
    }
    if (lists.length) {
      const row = paragraphAt(old, f);
      const gone = old.slice(f, t).split('\n').length - 1;
      const more = next.slice(f, f + added).split('\n').length - 1;
      const l = Array.from({ length: Math.max(lists.length, row + 1) }, (_, i) => lists[i] ?? null);
      l.splice(row + 1, gone, ...Array<ListLine | null>(more).fill(l[row] ?? null));
      this.write(id, 'text/lists', ['Struct'], l);
    }
    if (timings.length) {
      this.write(id, 'text/timings', ['Struct'], retime(timings, old, next));
    }
  }

  removeText(id: Id, from = 0, to = Infinity): void {
    this.replaceText(id, '', from, to);
  }

  setTextColor(id: Id, c: Color, from?: number, to?: number): void {
    this.span(id, 'color', checkColor(c), from, to, () => this.setFillSolidColor(id, c.r, c.g, c.b, c.a));
  }

  getTextColors(id: Id, from?: number, to?: number): Color[] {
    return this.spans(
      id,
      'color',
      this.get(id).fill === null ? { r: 1, g: 1, b: 1, a: 1 } : this.getColor(id, 'fill/solid/color'),
      from,
      to,
    );
  }

  setTextFontSize(id: Id, v: number, o: { unit?: string } | number = {}, from?: number, to?: number): void {
    if (typeof o === 'number') {
      to = from;
      from = o;
    } else {
      from ??= (o as { from?: number }).from;
      to ??= (o as { to?: number }).to;
      if (o.unit) {
        v = this.sized(v, o.unit);
      }
    }
    if (!Number.isFinite(v) || v <= 0) {
      throw new EngineError('A font size is a number above 0');
    }
    this.span(id, 'size', v / this.getFloat(id, 'text/fontSize'), from, to, () =>
      this.setFloat(id, 'text/fontSize', v),
    );
  }

  getTextFontSizes(id: Id, o: { unit?: string } | number = {}, from?: number, to?: number): number[] {
    if (typeof o === 'number') {
      to = from;
      from = o;
    } else {
      from ??= (o as { from?: number }).from;
      to ??= (o as { to?: number }).to;
    }
    const k = this.getFloat(id, 'text/fontSize');
    const unit = typeof o === 'object' ? o.unit : undefined;
    return this.spans(id, 'size', 1, from, to).map((x) => (unit ? (x * k) / this.sized(1, unit) : x * k));
  }

  /** A size in some unit, as this project counts sizes. */
  private sized(v: number, unit: string): number {
    const s = this.store.state.scene;
    const own = s === null ? 'Pixel' : this.ev.raw<string>(s, 'scene/fontSizeUnit');
    const k = s === null ? 1 : this.ev.raw<number>(s, 'scene/dpi') / 72;
    return own === unit ? v : unit === 'Point' ? v * k : v / k;
  }

  setTextFontWeight(id: Id, v: string, from?: number, to?: number): void {
    this.member('text/fontWeight', v);
    this.span(id, 'weight', v, from, to, () => this.setEnum(id, 'text/fontWeight', v));
  }

  getTextFontWeights(id: Id, from?: number, to?: number): string[] {
    return this.spans(id, 'weight', this.getEnum(id, 'text/fontWeight'), from, to);
  }

  setTextFontStyle(id: Id, v: string, from?: number, to?: number): void {
    this.member('text/fontStyle', v);
    this.span(id, 'style', v, from, to, () => this.setEnum(id, 'text/fontStyle', v));
  }

  getTextFontStyles(id: Id, from?: number, to?: number): string[] {
    return this.spans(id, 'style', this.getEnum(id, 'text/fontStyle'), from, to);
  }

  setTextFontWeightAndStyle(id: Id, o: { weight: string; style: string }, from?: number, to?: number): void {
    this.setTextFontWeight(id, o.weight, from, to);
    this.setTextFontStyle(id, o.style, from, to);
  }

  private member(property: string, v: string): void {
    const list = this.getEnumValues(property);
    if (!list.includes(v)) {
      throw new EngineError(`"${v}" is not valid for "${property}". Use ${list.join(', ')}`);
    }
  }

  setTextCase(id: Id, v: TextCase, from?: number, to?: number): void {
    this.member('text/case', v);
    this.span(id, 'case', v, from, to, () => this.setEnum(id, 'text/case', v));
  }

  getTextCases(id: Id, from?: number, to?: number): TextCase[] {
    return this.spans(id, 'case', this.getEnum(id, 'text/case') as TextCase, from, to);
  }

  setTextDecoration(id: Id, o: { lines: string[] }, from?: number, to?: number): void {
    const bad = o.lines.find((l) => !['None', 'Underline', 'Strikethrough', 'Overline'].includes(l));
    if (bad) {
      throw new EngineError(`"${bad}" is not a line. Use None, Underline, Strikethrough, Overline`);
    }
    for (const [k, name] of LINES) {
      const on = o.lines.includes(name);
      this.span(id, k, on, from, to, () => this.setBool(id, `text/${k}`, on));
    }
  }

  getTextDecorations(id: Id, from?: number, to?: number): { lines: string[] }[] {
    const s = this.stretch(id, from, to);
    const out: { lines: string[] }[] = [];
    const cuts = [
      ...new Set([
        s.from,
        s.to,
        ...this.runs(id)
          .flatMap((r) => [r.from, r.to])
          .filter((x) => x > s.from && x < s.to),
      ]),
    ].sort((a, b) => a - b);
    for (const at of cuts.length > 1 ? cuts.slice(0, -1) : cuts) {
      const r = runAt(this.runs(id), at);
      const lines = LINES.filter(([k]) => r?.[k] ?? this.getBool(id, `text/${k}`)).map(
        ([, n]) => n as string,
      );
      const v = { lines: lines.length ? lines : ['None'] };
      if (!out.some((x) => x.lines.join() === v.lines.join())) {
        out.push(v);
      }
    }
    return out;
  }

  private toggleLine(
    id: Id,
    k: 'underline' | 'strikethrough' | 'overline',
    from?: number,
    to?: number,
  ): void {
    const on = !this.spans(id, k, this.getBool(id, `text/${k}`), from, to).every(Boolean);
    this.span(id, k, on, from, to, () => this.setBool(id, `text/${k}`, on));
  }

  toggleTextDecorationUnderline(id: Id, from?: number, to?: number): void {
    this.toggleLine(id, 'underline', from, to);
  }

  toggleTextDecorationStrikethrough(id: Id, from?: number, to?: number): void {
    this.toggleLine(id, 'strikethrough', from, to);
  }

  toggleTextDecorationOverline(id: Id, from?: number, to?: number): void {
    this.toggleLine(id, 'overline', from, to);
  }

  setTextKerning(id: Id, v: number, from?: number, to?: number): void {
    if (!Number.isFinite(v)) {
      throw new EngineError('Spacing needs a finite number');
    }
    this.span(id, 'spacing', v, from, to, () => this.setFloat(id, 'text/letterSpacing', v));
  }

  getTextKernings(id: Id, from?: number, to?: number): number[] {
    return this.spans(id, 'spacing', this.getFloat(id, 'text/letterSpacing'), from, to);
  }

  setTextLineHeight(id: Id, v: number): void {
    this.setFloat(id, 'text/lineHeight', v);
  }

  getTextLineHeight(id: Id): number {
    return this.getFloat(id, 'text/lineHeight');
  }

  setTextHorizontalAlignment(id: Id, v: string): void {
    this.setEnum(id, 'text/horizontalAlignment', v);
  }

  getTextHorizontalAlignment(id: Id): string {
    return this.getEnum(id, 'text/horizontalAlignment');
  }

  getTextParagraphIndices(id: Id, from?: number, to?: number): number[] {
    const s = this.stretch(id, from, to);
    const t = this.getString(id, 'text/text');
    const a = paragraphAt(t, s.from);
    const b = paragraphAt(t, Math.max(s.from, s.to));
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  }

  private listLines(id: Id, paragraph: number, change: (l: ListLine) => ListLine): void {
    const now = this.read<(ListLine | null)[]>(id, 'text/lists');
    const n = this.getString(id, 'text/text').split('\n').length;
    const rows = paragraph < 0 ? this.getTextParagraphIndices(id) : [paragraph];
    if (rows.some((r) => r >= n)) {
      throw new EngineError(`This text has ${n} paragraph${n === 1 ? '' : 's'}`);
    }
    const next = Array.from({ length: n }, (_, i) => {
      const l = now[i] ?? { style: 'None' as ListStyle, level: 0 };
      return rows.includes(i) ? change(l) : l;
    });
    this.write(id, 'text/lists', ['Struct'], next.some((l) => l.style !== 'None') ? next : []);
  }

  setTextListStyle(id: Id, style: ListStyle, paragraph = -1, level?: number): void {
    if (!['None', 'Unordered', 'Ordered'].includes(style)) {
      throw new EngineError('A list is None, Unordered or Ordered');
    }
    this.listLines(id, paragraph, (l) => ({ style, level: level ?? (style === 'None' ? 0 : l.level) }));
  }

  getTextListStyle(id: Id, paragraph: number): ListStyle {
    return this.read<(ListLine | null)[]>(id, 'text/lists')[paragraph]?.style ?? 'None';
  }

  setTextListLevel(id: Id, paragraph: number, level: number): void {
    this.listLines(id, paragraph, (l) => ({ ...l, level: Math.min(8, Math.max(0, Math.round(level))) }));
  }

  getTextListLevel(id: Id, paragraph: number): number {
    return this.read<(ListLine | null)[]>(id, 'text/lists')[paragraph]?.level ?? 0;
  }

  setFont(id: Id, fontFileUri: string, typeface: Typeface): void {
    this.setString(id, 'text/fontFileUri', fontFileUri);
    this.setTypeface(id, typeface, 0, Infinity);
    const font = typeface.fonts.find((f) => f.uri === fontFileUri);
    if (font?.weight) {
      this.setTextFontWeight(id, font.weight, 0, Infinity);
    }
    if (font?.style) {
      this.setTextFontStyle(id, font.style, 0, Infinity);
    }
  }

  setTypeface(id: Id, typeface: Typeface, from?: number, to?: number): void {
    const t = structuredClone(typeface);
    this.span(id, 'typeface', t, from, to, () => {
      this.write(id, 'text/typeface', ['Struct'], t);
      if (!t.fonts.some((f) => f.uri === this.getString(id, 'text/fontFileUri'))) {
        this.setString(id, 'text/fontFileUri', t.fonts[0]?.uri ?? '');
      }
    });
  }

  getTypeface(id: Id): Typeface {
    return structuredClone(this.read<Typeface>(id, 'text/typeface'));
  }

  getTypefaces(id: Id, from?: number, to?: number): Typeface[] {
    return this.spans(id, 'typeface', this.getTypeface(id), from, to);
  }

  canToggleBoldFont(id: Id): boolean {
    return this.type(id) === 'text';
  }

  toggleBoldFont(id: Id, from?: number, to?: number): void {
    this.setTextFontWeight(
      id,
      this.getTextFontWeights(id, from, to).every((w) => w === 'bold') ? 'normal' : 'bold',
      from,
      to,
    );
  }

  canToggleItalicFont(id: Id): boolean {
    return this.type(id) === 'text';
  }

  toggleItalicFont(id: Id, from?: number, to?: number): void {
    this.setTextFontStyle(
      id,
      this.getTextFontStyles(id, from, to).every((w) => w === 'italic') ? 'normal' : 'italic',
      from,
      to,
    );
  }

  // --- words in time ---
  /** When each stretch of text is spoken, in seconds from the start of the block. Highlighting follows these. */
  setTextTimings(id: Id, timings: { from: number; to: number; start: number; end: number }[]): void {
    const n = this.getString(id, 'text/text').length;
    const list = [...timings].sort((a, b) => a.start - b.start || a.from - b.from);
    for (const t of list) {
      if (
        ![t.from, t.to, t.start, t.end].every(Number.isFinite) ||
        t.from < 0 ||
        t.to > n ||
        t.to <= t.from ||
        t.end < t.start
      ) {
        throw new EngineError('A timing needs a stretch inside the text and an end after its start');
      }
    }
    this.write(
      id,
      'text/timings',
      ['Struct'],
      list.map(({ from, to, start, end }) => ({ from, to, start, end })),
    );
  }

  getTextTimings(id: Id): { from: number; to: number; start: number; end: number }[] {
    return structuredClone(this.read<TextTiming[]>(id, 'text/timings'));
  }

  // --- captions ---
  /** Read a .srt or .vtt file. The captions come back without a parent: append them to a caption track. */
  async createCaptionsFromURI(uri: string): Promise<Id[]> {
    const r = await fetch(this.address(uri));
    if (!r.ok) {
      throw new EngineError(`The captions could not be loaded (${r.status})`);
    }
    return this.edits().captions.loose(await r.text());
  }

  /** A caption track as a subtitle file. */
  async exportCaptions(
    track: Id,
    options: { mimeType?: 'application/x-subrip' | 'text/vtt'; words?: boolean } = {},
  ): Promise<Blob> {
    const vtt = options.mimeType === 'text/vtt';
    return new Blob([this.edits().captions.write(track, vtt ? 'vtt' : 'srt', options.words)], {
      type: vtt ? 'text/vtt' : 'application/x-subrip',
    });
  }

  splitCaption(id: Id, index: number): Id {
    return this.edits().captions.split(id, { letter: index });
  }

  splitCaptionAtTime(id: Id, time: number): Id {
    return this.edits().captions.split(id, { time });
  }

  mergeCaptionWithPrevious(id: Id): Id {
    return this.edits().captions.merge(id);
  }

  // --- keyframes ---
  private animatable(id: Id, property: string): [Id, string] {
    const [target, key] = this.owner(id, property);
    if (!definitionOf(this.type(target), key)?.animatable) {
      throw new EngineError(`"${property}" cannot be animated on ${this.type(target)}`);
    }
    return [target, key];
  }

  isPropertyAnimatable(id: Id, property: string): boolean {
    try {
      this.animatable(id, property);
      return true;
    } catch {
      return false;
    }
  }

  /** The clip a part belongs to. Keyframe times are shares of its length. */
  private clipOf(id: Id): Id {
    const b = this.get(id);
    if (!b.type.includes('/')) {
      return id;
    }
    const up = this.store.all().find((x) => this.parts(x).includes(id));
    return up ? this.clipOf(up.id) : id;
  }

  /** Keyframes by when they come: 0 is the start of the clip and 1 its end. */
  setKeyframes(
    id: Id | Id[],
    property: string,
    keyframes: Keyframe[],
    mode: 'Absolute' | 'Relative' = 'Absolute',
  ): void {
    if (mode !== 'Absolute') {
      throw new EngineError('Keyframes that add to the value are not supported');
    }
    if (!keyframes.length) {
      throw new EngineError('Give at least one keyframe, or use removeKeyframes');
    }
    if (new Set(keyframes.map((k) => k.time)).size < keyframes.length) {
      throw new EngineError('Two keyframes have the same time');
    }
    for (const x of [id].flat()) {
      const long = this.ev.duration(this.clipOf(x));
      this.setTimedKeyframes(
        x,
        property,
        keyframes.map((k) => ({ ...k, time: k.time * (Number.isFinite(long) && long > 0 ? long : 1) })),
      );
    }
  }

  getKeyframes(id: Id, property: string): Keyframe[] {
    const long = this.ev.duration(this.clipOf(id));
    const k = Number.isFinite(long) && long > 0 ? long : 1;
    return this.getTimedKeyframes(id, property).map((x) => ({ ...x, time: x.time / k }));
  }

  /** The same in seconds from the start of the clip, which is how they are kept: cutting and trimming leaves them where they are. */
  setTimedKeyframes(id: Id, property: string, keyframes: Keyframe[]): void {
    const [target, key] = this.animatable(id, property);
    const kind = definitionOf(this.type(target), key)!.type;
    const wanted = kind === 'Color' ? 'Color' : kind === 'Struct' ? 'Discrete' : 'Float';
    const byTime = new Map<number, Keyframe>();
    for (const k of keyframes) {
      if (k.value.type !== wanted) {
        throw new EngineError(`"${property}" needs ${wanted} keyframes`);
      }
      if (!Number.isFinite(k.time) || (wanted === 'Float' && !Number.isFinite(k.value.value))) {
        throw new EngineError('Keyframes need finite times and values');
      }
      const e = k.easing as { type?: string; in?: unknown; out?: unknown } | undefined;
      if (
        e !== undefined &&
        !(e.type === 'Hold' || e.type === 'Preset' || (e.type === 'Bezier' && e.in && e.out))
      ) {
        throw new EngineError(
          `A keyframe’s easing is { type: 'Preset', preset }, { type: 'Hold' } or { type: 'Bezier', out, in }`,
        );
      }
      byTime.set(k.time, structuredClone(k));
    }
    const { [key]: _, ...rest } = this.get(target).keyframes;
    const list = [...byTime.values()].sort((a, b) => a.time - b.time);
    this.store.patch(target, { keyframes: list.length ? { ...rest, [key]: list } : rest });
  }

  getTimedKeyframes(id: Id, property: string): Keyframe[] {
    const [t, k] = this.owner(id, property);
    return structuredClone([...(this.get(t).keyframes[k] ?? [])]);
  }

  removeKeyframes(id: Id, property: string): void {
    this.setTimedKeyframes(id, property, []);
  }

  getAnimatedProperties(id: Id): string[] {
    return Object.keys(this.get(id).keyframes);
  }

  /** Value at a time in seconds from the block's start. */
  getAnimatedValue(id: Id, property: string, time: number): KeyframeValue {
    const [t, k] = this.owner(id, property);
    const value = this.ev.at(t, k, time);
    return typeof value === 'number'
      ? { type: 'Float', value }
      : value !== null && typeof value === 'object' && 'r' in value
        ? { type: 'Color', value }
        : { type: 'Discrete', value: value as string };
  }

  // --- timeline ---
  supportsDuration(id: Id): boolean {
    return !!definitionOf(this.type(id), 'playback/duration');
  }

  setDuration(id: Id, v: number): void {
    this.setDouble(id, 'playback/duration', v);
  }

  getDuration(id: Id): number {
    return this.supportsDuration(id) && !this.type(id).includes('/')
      ? this.ev.duration(id)
      : this.getDouble(id, 'playback/duration');
  }

  supportsTimeOffset(id: Id): boolean {
    return !!definitionOf(this.type(id), 'playback/timeOffset');
  }

  setTimeOffset(id: Id, v: number): void {
    this.setDouble(id, 'playback/timeOffset', v);
  }

  getTimeOffset(id: Id): number {
    return this.ev.offset(id);
  }

  supportsTrim(id: Id): boolean {
    return this.ev.media(id) !== null;
  }

  setTrimOffset(id: Id, v: number): void {
    this.setDouble(id, 'playback/trimOffset', v);
  }

  getTrimOffset(id: Id): number {
    return this.getDouble(id, 'playback/trimOffset');
  }

  setTrimLength(id: Id, v: number): void {
    this.setDouble(id, 'playback/trimLength', v);
  }

  getTrimLength(id: Id): number {
    return (
      this.getDouble(id, 'playback/trimLength') ||
      Math.max(0, this.getAVResourceTotalDuration(id) - this.getTrimOffset(id))
    );
  }

  supportsPlaybackControl(id: Id): boolean {
    return this.ev.media(id) !== null || this.type(id) === 'page';
  }

  setLooping(id: Id, v: boolean): void {
    this.setBool(id, 'playback/looping', v);
  }

  isLooping(id: Id): boolean {
    return this.getBool(id, 'playback/looping');
  }

  setMuted(id: Id, v: boolean): void {
    this.setBool(id, 'playback/muted', v);
  }

  isMuted(id: Id): boolean {
    return this.getBool(id, 'playback/muted');
  }

  setVolume(id: Id, v: number): void {
    this.setFloat(id, 'playback/volume', v);
  }

  getVolume(id: Id): number {
    return this.getFloat(id, 'playback/volume');
  }

  setAudioFadeIn(id: Id, seconds: number): void {
    this.setDouble(id, 'playback/fadeIn/duration', seconds);
  }

  setAudioFadeOut(id: Id, seconds: number): void {
    this.setDouble(id, 'playback/fadeOut/duration', seconds);
  }

  /** Changing speed keeps the same footage, so the block's duration changes with it. */
  setPlaybackSpeed(id: Id, speed: number): void {
    if (!(speed >= 0.0625)) {
      throw new EngineError('Speed must be at least 0.0625. To hold a frame, set a keyframe of 0');
    }
    const before = this.getPlaybackSpeed(id);
    this.setFloat(id, 'playback/speed', speed);
    const owner = this.type(id).startsWith('fill/') ? this.store.all().find((b) => b.fill === id)?.id : id;
    if (owner !== undefined) {
      this.setDuration(owner, (this.ev.duration(owner) * before) / this.getPlaybackSpeed(id));
    }
  }

  /** Play backwards. The clip keeps the part of the file it shows. */
  setReversed(id: Id, reversed: boolean): void {
    this.setBool(id, 'playback/reversed', reversed);
  }

  isReversed(id: Id): boolean {
    return this.getBool(id, 'playback/reversed');
  }

  /** Whether voices stay natural when the speed changes. */
  setKeepPitch(id: Id, keep: boolean): void {
    this.setBool(id, 'playback/keepPitch', keep);
  }

  isKeepPitch(id: Id): boolean {
    return this.getBool(id, 'playback/keepPitch');
  }

  getPlaybackSpeed(id: Id): number {
    return this.getFloat(id, 'playback/speed');
  }

  supportsPlaybackTime(id: Id): boolean {
    return this.type(id) === 'page' || this.runtime.soloing(id);
  }

  setPlaybackTime(id: Id, time: number): void {
    if (this.type(id) !== 'page' && this.runtime.soloing(id)) {
      this.runtime.soloSeek(time);
      return;
    }
    if (!this.supportsPlaybackTime(id)) {
      throw new EngineError('Only pages have a playback time, and a block that plays on its own');
    }
    const t = Math.min(Math.max(0, time), this.ev.duration(id));
    this.store.time.set(id, t);
    this.runtime.seek(id, t);
    this.store.emit('time', id);
  }

  getPlaybackTime(id: Id): number {
    if (this.type(id) !== 'page' && this.runtime.soloing(id)) {
      return this.runtime.soloTime;
    }
    return this.store.time.get(id) ?? 0;
  }

  setPlaying(id: Id, playing: boolean): void {
    this.runtime.setPlaying(id, playing);
  }

  isPlaying(id: Id): boolean {
    return this.runtime.isPlaying(id);
  }

  /** Play only this block while everything else stands still. It isn't saved. */
  setSoloPlaybackEnabled(id: Id, enabled: boolean): void {
    const m = this.ev.media(id);
    if (m === null && this.type(id) !== 'group') {
      throw new EngineError('Only sound, video and groups can play on their own');
    }
    const owner = this.type(id).startsWith('fill/') ? this.store.all().find((b) => b.fill === id)?.id : id;
    if (owner === undefined || this.ev.page(owner) === null) {
      throw new EngineError('This block is not on a page');
    }
    if (enabled) {
      this.runtime.setSolo(owner);
    } else if (this.runtime.soloing(id)) {
      this.runtime.setSolo(null);
    }
  }

  isSoloPlaybackEnabled(id: Id): boolean {
    this.get(id);
    return this.type(id) !== 'page' && this.runtime.soloing(id);
  }

  /** Too slow to make a sound. */
  isForceMuted(id: Id): boolean {
    const m = this.ev.media(id);
    const speed = m === null ? null : this.ev.remap(m).constant;
    return speed !== null && speed < 0.03;
  }

  isVisibleAtCurrentPlaybackTime(id: Id): boolean {
    return this.ev.isActive(id, this.now(id));
  }

  /** Cut a block in two. `atTime` is in seconds from the block's start; returns the second half. */
  split(id: Id, atTime: number, options: SplitOptions = {}): Id {
    const duration = this.ev.duration(id);
    if (!(atTime > 0.001 && atTime < duration - 0.001)) {
      throw new EngineError(`Split time must fall inside the block (0 to ${duration.toFixed(3)}s)`);
    }
    const offset = this.raw(id, 'playback/timeOffset');
    const right = this.duplicate(id, options.attachToParent ?? true);
    this.setDuration(id, atTime);
    this.setDuration(right, duration - atTime);
    this.setTimeOffset(right, offset + atTime);
    if (this.type(id) === 'group') {
      this.setDouble(right, 'group/trimOffset', this.getDouble(id, 'group/trimOffset') + atTime);
    }
    const media = this.ev.media(id);
    const mediaRight = this.ev.media(right);
    if (media !== null && mediaRight !== null) {
      const played = this.ev.remap(media).at(atTime);
      const span = this.getDouble(media, 'playback/trimLength');
      let into = played;
      if (this.isLooping(media) && this.getTrimLength(media) > 0) {
        into %= this.getTrimLength(media);
      }
      this.setTrimOffset(mediaRight, this.getTrimOffset(media) + into);
      if (span > 0 && !this.isLooping(media)) {
        this.setTrimLength(media, Math.min(span, played));
        this.setTrimLength(mediaRight, Math.max(0, span - into));
      }
      this.setDouble(media, 'playback/fadeOut/duration', 0);
      this.setDouble(mediaRight, 'playback/fadeIn/duration', 0);
    }
    for (const part of [right, ...this.parts(this.get(right))]) {
      for (const [key, list] of Object.entries(this.get(part).keyframes)) {
        this.setTimedKeyframes(
          part,
          key,
          list.map((k) => ({ ...k, time: k.time - atTime })),
        );
      }
    }
    this.swapPart(id, 'outAnimation', null, 'animation/');
    this.swapPart(right, 'inAnimation', null, 'animation/');
    this.swapPart(id, 'transition', null, 'transition/');
    this.swapPart(id, 'tailTransition', null, 'transition/');
    this.swapPart(right, 'headTransition', null, 'transition/');
    // Halves cut at the same moment stay linked to each other, not to the other side.
    // Each half of a caption keeps the words said in it.
    if (this.type(id) === 'text' && this.getTextTimings(id).length) {
      this.divide(id, right, atTime);
    }
    const link = this.get(right).meta['nle/link'];
    if (link !== undefined) {
      this.setMetadata(right, 'nle/link', `${link}/${Math.round((this.ev.start(id) + atTime) * 1000)}`);
    }
    if (options.selectNewBlock) {
      this.select(right);
    }
    return right;
  }

  private divide(left: Id, right: Id, at: number): void {
    const words = this.getTextTimings(left);
    const text = this.getString(left, 'text/text');
    const first = words.find((w) => (w.start + w.end) / 2 >= at);
    const cut = first?.from ?? text.length;
    const late = words.filter((w) => w.from >= cut);
    const early = words.filter((w) => w.from < cut);
    if (!late.length || !early.length) {
      this.write(
        right,
        'text/timings',
        ['Struct'],
        words.map((w) => ({ ...w, start: Math.max(0, w.start - at), end: Math.max(0, w.end - at) })),
      );
      return;
    }
    this.removeText(right, 0, cut);
    this.removeText(left, text.slice(0, cut).trimEnd().length, text.length);
    this.write(left, 'text/timings', ['Struct'], early);
    this.write(
      right,
      'text/timings',
      ['Struct'],
      late.map((w) => ({
        from: w.from - cut,
        to: w.to - cut,
        start: Math.max(0, w.start - at),
        end: Math.max(0, w.end - at),
      })),
    );
  }

  private raw(id: Id, key: string): number {
    return this.ev.raw<number>(id, key);
  }

  getBackgroundTrack(): Id | null {
    return this.store.all().find((b) => b.type === 'track' && b.props.alwaysOnBottom === true)?.id ?? null;
  }

  // --- animations and transitions ---
  supportsAnimation(id: Id): boolean {
    return VISUAL.has(this.type(id));
  }

  setInAnimation(id: Id, a: Id): void {
    this.swapPart(id, 'inAnimation', a, 'animation/');
  }

  setLoopAnimation(id: Id, a: Id): void {
    this.swapPart(id, 'loopAnimation', a, 'animation/');
  }

  setOutAnimation(id: Id, a: Id): void {
    this.swapPart(id, 'outAnimation', a, 'animation/');
  }

  getInAnimation(id: Id): Id | null {
    return this.get(id).inAnimation;
  }

  getLoopAnimation(id: Id): Id | null {
    return this.get(id).loopAnimation;
  }

  getOutAnimation(id: Id): Id | null {
    return this.get(id).outAnimation;
  }

  supportsTransition(id: Id): boolean {
    const p = this.get(id).parent;
    return this.type(id) === 'graphic' && p !== null && this.type(p) === 'track';
  }

  /** Blend the end of this block into the next one on its track. */
  setTransition(id: Id, transition: Id): void {
    if (!this.supportsTransition(id)) {
      throw new EngineError('Transitions need a graphic on a track');
    }
    this.swapPart(id, 'transition', transition, 'transition/');
  }

  getTransition(id: Id): Id | null {
    return this.get(id).transition;
  }

  /** A transition on one clip by itself, at its start (`head`) or its end (`tail`): in from whatever is under it, or out to that. `null` removes it. */
  setEdgeTransition(id: Id, side: 'head' | 'tail', transition: Id | null): void {
    if (!VISUAL.has(this.type(id))) {
      throw new EngineError('Transitions need a picture or a title');
    }
    this.swapPart(id, `${side}Transition`, transition, 'transition/');
  }

  getEdgeTransition(id: Id, side: 'head' | 'tail'): Id | null {
    return this.get(id)[`${side}Transition`] ?? null;
  }

  removeTransition(id: Id): void {
    this.swapPart(id, 'transition', null, 'transition/');
  }

  // --- media ---
  private uri(id: Id): string {
    const m = this.ev.media(id);
    if (m === null) {
      throw new EngineError(`Block ${id} has no audio or video`);
    }
    return this.ev.raw<string>(m, this.type(m) === 'audio' ? 'audio/fileURI' : 'fill/video/fileURI');
  }

  async forceLoadAVResource(id: Id): Promise<void> {
    const m = this.ev.media(id)!;
    const info = await this.runtime.probe(this.uri(id));
    if (!this.store.has(m)) {
      return;
    }
    const audio = this.type(m) === 'audio';
    this.store.setProp(m, audio ? 'audio/totalDuration' : 'fill/video/totalDuration', info.duration);
    if (!audio) {
      this.store.setProp(m, 'fill/video/width', info.width);
      this.store.setProp(m, 'fill/video/height', info.height);
    }
  }

  getAVResourceTotalDuration(id: Id): number {
    const m = this.ev.media(id)!;
    return this.ev.raw(m, this.type(m) === 'audio' ? 'audio/totalDuration' : 'fill/video/totalDuration');
  }

  getVideoWidth(id: Id): number {
    return this.ev.raw(this.ev.media(id)!, 'fill/video/width');
  }

  getVideoHeight(id: Id): number {
    return this.ev.raw(this.ev.media(id)!, 'fill/video/height');
  }

  async addVideo(url: string, width: number, height: number, options: AddMediaOptions = {}): Promise<Id> {
    const fill = this.createFill('video', true);
    this.setString(fill, 'fill/video/fileURI', url);
    const id = this.placeMedia(fill, width, height, options);
    try {
      await this.forceLoadAVResource(id);
    } catch (e) {
      this.destroy(id);
      throw e;
    }
    if (options.trimOffset) {
      this.setTrimOffset(id, options.trimOffset);
    }
    this.setLooping(id, options.loop ?? false);
    this.setMuted(id, options.muted ?? false);
    this.setDuration(id, options.timeline?.duration ?? this.getTrimLength(id));
    return id;
  }

  /** A Lottie animation from a .json address. */
  async addLottie(url: string, options: AddMediaOptions = {}): Promise<Id> {
    const info = lottieInfo(await readLottie(this.address(url)));
    const page = this.edits().page();
    if (page === null) {
      throw new EngineError('There is no page to add to');
    }
    const id = this.create('graphic', true);
    const fill = this.createFill('lottie', true);
    const W = this.getWidth(page);
    const H = this.getHeight(page);
    const k = Math.min(1, (W * 0.8) / info.width, (H * 0.8) / info.height);
    const size =
      typeof options.size === 'number'
        ? { width: options.size, height: (options.size * info.height) / info.width }
        : (options.size ?? { width: info.width * k, height: info.height * k });
    this.setShape(id, this.createShape('rect', true));
    this.setString(fill, 'fill/lottie/fileURI', url);
    this.setInt(fill, 'fill/lottie/width', Math.round(info.width));
    this.setInt(fill, 'fill/lottie/height', Math.round(info.height));
    this.setDouble(fill, 'fill/lottie/duration', info.duration);
    this.setFill(id, fill);
    this.setKind(id, 'lottie');
    this.setSize(id, size.width, size.height);
    this.setPosition(id, options.x ?? (W - size.width) / 2, options.y ?? (H - size.height) / 2);
    this.setDuration(id, options.timeline?.duration ?? info.duration);
    this.setTimeOffset(id, options.timeline?.timeOffset ?? 0);
    this.appendChild(options.parent ?? this.edits().newTrack(), id);
    return id;
  }

  async addImage(url: string, options: AddMediaOptions = {}): Promise<Id> {
    const natural = await this.runtime.imageSize(url);
    const fill = this.createFill('image', true);
    this.setString(fill, 'fill/image/imageFileURI', url);
    const id = this.placeMedia(fill, natural.width, natural.height, options);
    if (options.timeline?.duration) {
      this.setDuration(id, options.timeline.duration);
    }
    return id;
  }

  private placeMedia(fill: Id, width: number, height: number, o: AddMediaOptions): Id {
    const parent = o.parent ?? this.store.all().find((b) => b.type === 'page')?.id;
    if (parent === undefined) {
      throw new EngineError('Create a scene with a page first');
    }
    const frame = this.ev.size(parent, 0);
    const box =
      typeof o.size === 'number'
        ? { width: o.size, height: (o.size * height) / width }
        : (o.size ??
          (() => {
            const k = Math.min(frame.width / width, frame.height / height);
            return { width: width * k, height: height * k };
          })());
    const id = this.store.create('graphic');
    const shape = this.createShape('rect', true);
    if (o.cornerRadius) {
      for (const c of ['TL', 'TR', 'BL', 'BR']) {
        this.setFloat(shape, `shape/rect/cornerRadius${c}`, o.cornerRadius);
      }
    }
    this.setShape(id, shape);
    this.setFill(id, fill);
    this.setSize(id, box.width, box.height);
    this.setPosition(id, o.x ?? (frame.width - box.width) / 2, o.y ?? (frame.height - box.height) / 2);
    this.setTimeOffset(id, o.timeline?.timeOffset ?? 0);
    this.appendChild(parent, id);
    return id;
  }

  /** Decode evenly spaced frames. Returns a function that cancels the request. */
  generateVideoThumbnailSequence(
    id: Id,
    height: number,
    from: number,
    to: number,
    count: number,
    onFrame: (index: number, result: ImageData | Error) => void,
  ): () => void {
    return this.runtime.videoThumbnails(this.uri(id), height, from, to, count, onFrame);
  }

  /** Peak level (0..1) per bucket across a media file. */
  getAudioPeaks(id: Id, bucketsPerSecond = 50): Promise<Float32Array> {
    return this.runtime.audioPeaks(
      soundOf(this.ev, this.ev.media(id)!) || this.uri(id),
      this.getAVResourceTotalDuration(id),
      bucketsPerSecond,
    );
  }

  // --- export ---
  private exportPage(id: Id): Id {
    const page =
      this.type(id) === 'scene' ? this.get(id).children[0] : this.type(id) === 'page' ? id : undefined;
    if (page === undefined) {
      throw new NotSupportedError('Exporting a single block (export its page instead)');
    }
    return page;
  }

  export(id: Id, options: ExportImageOptions = {}): Promise<Blob> {
    return this.runtime.exportImage(this.exportPage(id), options);
  }

  exportVideo(id: Id, options: ExportVideoOptions = {}): Promise<Blob> {
    return this.runtime.exportVideo(this.exportPage(id), options);
  }

  exportAudio(id: Id, options: ExportAudioOptions = {}): Promise<Blob> {
    return this.runtime.exportAudio(this.exportPage(id), options);
  }

  /** Convenience for in, loop and out animations in one call. */
  applyAnimation(
    id: Id,
    options: Partial<
      Record<'in' | 'loop' | 'out', { type: string; duration?: number; easing?: AnimationEasing }>
    >,
  ): void {
    for (const [slot, o] of Object.entries(options)) {
      const a = this.createAnimation(o.type);
      if (o.duration !== undefined) {
        this.setDuration(a, o.duration);
      }
      if (o.easing) {
        this.setEnum(a, 'animationEasing', o.easing);
      }
      ({ in: this.setInAnimation, loop: this.setLoopAnimation, out: this.setOutAnimation })[
        slot as 'in'
      ].call(this, id, a);
    }
  }

  onStateChanged = (ids: Id[], callback: (ids: Id[]) => void): Unsubscribe =>
    this.runtime.onMediaState((id) => {
      if (ids.length === 0 || ids.includes(id)) {
        callback([id]);
      }
    });

  getState(
    id: Id,
  ): { type: 'Ready' } | { type: 'Pending'; progress: number } | { type: 'Error'; error: string } {
    return this.runtime.mediaState(id);
  }
}

function checkColor(c: Color): Color {
  if (![c.r, c.g, c.b].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new NotSupportedError('Colors other than RGBA');
  }
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  return { r: clamp(c.r), g: clamp(c.g), b: clamp(c.b), a: clamp(c.a ?? 1) };
}
function union(boxes: XYWH[]): XYWH {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}
