/**
 * Components: one clip kept as the original, and copies that follow it.
 *
 * A copy is made of ordinary blocks, so everything that draws, plays or saves a scene works on it unchanged.
 * `nle/of` on each of its blocks names the block of the original it stands for, and `nle/own` lists what was
 * changed on the copy and so no longer follows. The rest is carried over whenever the scene settles.
 */
import { EngineError, NotSupportedError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import { definitionOf } from '../document/schema';
import type { Block, Color, DesignBlockId, Keyframe, PropertyValue } from '../document/types';
import { parseColor } from '../document/variables';

type Id = DesignBlockId;
export const COMPONENT = 'nle/component';
export const INSTANCE = 'nle/instance';
export const OF = 'nle/of';
export const OWN = 'nle/own';
export const PUBLIC = 'nle/public';
const TIES = [COMPONENT, INSTANCE, OF, OWN, PUBLIC];
const ONE = [
  'fill',
  'strokeFill',
  'shape',
  'blur',
  'inAnimation',
  'loopAnimation',
  'outAnimation',
  'headTransition',
  'tailTransition',
  'transition',
] as const;
const MANY = ['effects', 'modifiers', 'children'] as const;
type Slot = (typeof ONE)[number] | (typeof MANY)[number];
const SLOTS: readonly Slot[] = [...ONE, ...MANY];
/** When and how much of a clip plays is each copy's own business. */
const TIMING = /^(playback\/(timeOffset|duration|trimOffset|trimLength)|group\/trimOffset)$/;
/** What a clip says and shows, as opposed to how it looks. */
const CONTENT =
  /^(text\/(text|runs|lists|timings)|fill\/(image|video)\/.*(URI|totalDuration|width|height)|fill\/lottie\/.*URI|playback\/trim(Offset|Length))$/i;
/** These describe letters of one particular text. */
const WITH_TEXT = ['text/runs', 'text/lists', 'text/timings'];
interface Published {
  of: string;
  property: string;
}

const same = (a: unknown, b: unknown): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    typeof a === typeof b &&
    typeof a === 'object' &&
    JSON.stringify(a) === JSON.stringify(b));
const held = (b: Block, slot: Slot): readonly Id[] => {
  const v = b[slot];
  return Array.isArray(v) ? v : v == null ? [] : [v as Id];
};
export const ownOf = (b: Block): Set<string> =>
  new Set(b.meta[OWN] ? (JSON.parse(b.meta[OWN]) as string[]) : []);
const without = (meta: Block['meta'], keys: readonly string[]): Block['meta'] =>
  Object.fromEntries(Object.entries(meta).filter(([k]) => !keys.includes(k)));

/** Copies of blocks point at the copies of what the originals pointed at, when that was copied too. */
export function retie(list: readonly Block[], uuids: ReadonlyMap<string, string>): Block[] {
  const keys = new Map<string, string>(
    list.flatMap((b) =>
      b.meta[COMPONENT] ? [[b.meta[COMPONENT], globalThis.crypto.randomUUID()] as const] : [],
    ),
  );
  const swap = (s: string): string => {
    let out = s;
    for (const [from, to] of uuids) {
      if (out.includes(from)) {
        out = out.replaceAll(from, to);
      }
    }
    return out;
  };
  return list.map((b) => {
    if (!TIES.some((k) => k in b.meta)) {
      return b;
    }
    const meta = { ...b.meta };
    for (const k of [COMPONENT, INSTANCE]) {
      if (meta[k]) {
        meta[k] = keys.get(meta[k]) ?? meta[k];
      }
    }
    if (meta[OF]) {
      meta[OF] = uuids.get(meta[OF]) ?? meta[OF];
    }
    if (meta[PUBLIC]) {
      meta[PUBLIC] = swap(meta[PUBLIC]);
    }
    return { ...b, meta };
  });
}

export class Components {
  /** The originals as they were when the copies last followed them. */
  private base = new Map<string, Block>();
  private byId = new Map<Id, Block>();
  private busy = false;
  constructor(private readonly engine: SceneEngine) {
    const { store } = engine;
    store.beforeFlush = () => this.follow();
    // After undo, redo, loading or someone else's edit everything already agrees.
    store.on('settled', () => this.remember());
  }

  private get store() {
    return this.engine.store;
  }

  private get b() {
    return this.engine.block;
  }

  private parts(id: Id, blocks: Readonly<Record<number, Block>> = this.store.state.blocks): Id[] {
    const b = blocks[id];
    return b ? [id, ...SLOTS.flatMap((s) => held(b, s).flatMap((x) => this.parts(x, blocks)))] : [];
  }

  private remember(): void {
    this.base.clear();
    this.byId.clear();
    for (const m of this.all()) {
      for (const id of this.parts(m)) {
        const b = this.store.get(id);
        this.base.set(b.uuid, b);
        this.byId.set(id, b);
      }
    }
  }

  // --- who is who ---
  /** Every original, on the timeline or only kept. */
  all(): Id[] {
    return this.store
      .all()
      .filter((b) => b.meta[COMPONENT])
      .map((b) => b.id);
  }

  isComponent(id: Id): boolean {
    return !!this.store.get(id).meta[COMPONENT];
  }

  isInstance(id: Id): boolean {
    return this.main(id) !== null;
  }

  main(id: Id): Id | null {
    const key = this.store.get(id).meta[INSTANCE];
    return key === undefined ? null : this.find(key);
  }

  private find(key: string): Id | null {
    return this.store.all().find((b) => b.meta[COMPONENT] === key)?.id ?? null;
  }

  instances(main: Id): Id[] {
    const key = this.store.get(main).meta[COMPONENT];
    return key === undefined
      ? []
      : this.store
          .all()
          .filter((b) => b.meta[INSTANCE] === key)
          .map((b) => b.id);
  }

  /** The copy or original a block is part of. */
  around(id: Id): { top: Id; main: Id } | null {
    let at: Id | null = id;
    while (at !== null) {
      const b = this.store.get(at);
      const m: Id | null = b.meta[COMPONENT] ? at : this.main(at);
      if (m !== null) {
        return { top: at, main: m };
      }
      at =
        b.parent ??
        this.store.all().find((x) => SLOTS.some((s) => s !== 'children' && held(x, s).includes(at!)))?.id ??
        null;
    }
    return null;
  }

  /** What was changed on a copy, in plain names of properties. */
  changes(id: Id): { block: Id; what: string }[] {
    this.follow();
    return this.isInstance(id)
      ? this.parts(id).flatMap((x) => [...ownOf(this.store.get(x))].map((what) => ({ block: x, what })))
      : [];
  }

  /** Whether a change is about what a copy says or shows, not how it looks. */
  private content(block: Id, what: string): boolean {
    return (
      CONTENT.test(what) ||
      (what === '#fill' &&
        /^fill\/(image|video|lottie)$/.test(
          this.store.state.blocks[this.store.get(block).fill ?? -1]?.type ?? '',
        ))
    );
  }

  /** Whether a copy looks different, apart from what it says or shows. */
  restyled(id: Id): boolean {
    return this.changes(id).some((c) => !this.content(c.block, c.what));
  }

  // --- making and unmaking ---
  convert(id: Id): void {
    const block = this.store.get(id);
    if (!['graphic', 'text', 'group'].includes(block.type)) {
      throw new EngineError('Only pictures, texts, shapes and groups can be reused this way');
    }
    if (block.meta[COMPONENT]) {
      return;
    }
    if (this.isInstance(id)) {
      throw new EngineError('This already follows another clip. Detach it first');
    }
    this.follow();
    this.store.patch(id, {
      meta: { ...without(block.meta, TIES), [COMPONENT]: globalThis.crypto.randomUUID() },
    });
    this.remember();
  }

  /** The original becomes an ordinary clip again, and so do its copies. */
  release(main: Id): void {
    this.follow();
    for (const i of this.instances(main)) {
      this.detach(i);
    }
    const { meta, parent } = this.store.get(main);
    this.store.patch(main, { meta: without(meta, [COMPONENT, PUBLIC]) });
    if (parent === null) {
      this.b.destroy(main);
    }
    this.remember();
  }

  instance(main: Id): Id {
    if (!this.isComponent(main)) {
      throw new EngineError('This is not a component');
    }
    this.follow();
    return this.b.revive(this.store.state.blocks, main);
  }

  detach(id: Id): void {
    this.need(id);
    this.follow();
    for (const x of this.parts(id)) {
      const { meta } = this.store.get(x);
      if (TIES.some((k) => k in meta)) {
        this.store.patch(x, { meta: without(meta, TIES) });
      }
    }
  }

  private need(id: Id): Id {
    const m = this.main(id);
    if (m === null) {
      throw new EngineError('This is not a copy of a component');
    }
    return m;
  }

  // --- keeping copies in step ---
  /** @internal Bring every copy up to date. Cheap when there is nothing to do. */
  follow(): void {
    if (this.busy) {
      return;
    }
    const tied = this.store.all().filter((b) => b.meta[COMPONENT] || b.meta[INSTANCE]);
    if (!tied.length && !this.base.size) {
      return;
    }
    this.busy = true;
    try {
      this.keep(tied);
      // An original can hold a copy of another one, so what changed may have to travel further.
      for (let round = 0; round < 8; round++) {
        let changed = false;
        for (const { id, meta } of this.store.all().filter((b) => b.meta[INSTANCE])) {
          if (!this.store.has(id)) {
            continue;
          }
          const main = this.find(meta[INSTANCE]!);
          if (main === null || this.parts(main).includes(id)) {
            for (const x of this.parts(id)) {
              this.store.patch(x, { meta: without(this.store.get(x).meta, TIES) });
            }
            changed = true;
            continue;
          }
          if (this.match(id, main, true)) {
            this.aim(id);
            changed = true;
          }
        }
        if (!changed) {
          break;
        }
      }
      if (this.all().some((m) => this.parts(m).some((x) => this.byId.get(x) !== this.store.get(x)))) {
        this.remember();
      }
    } finally {
      this.busy = false;
    }
  }

  /** Deleting an original from the timeline leaves its copies something to follow. A second one with the same key becomes ordinary. */
  private keep(tied: Block[]): void {
    const seen = new Set<string>();
    for (const b of tied) {
      const key = b.meta[COMPONENT];
      if (!key) {
        continue;
      }
      if (seen.has(key)) {
        this.store.patch(b.id, { meta: without(b.meta, [COMPONENT, PUBLIC]) });
      }
      seen.add(key);
    }
    for (const was of [...this.byId.values()]) {
      const key = was.meta[COMPONENT];
      if (!key || seen.has(key) || this.store.has(was.id) || !tied.some((b) => b.meta[INSTANCE] === key)) {
        continue;
      }
      const lost: Block[] = [];
      const take = (id: Id): void => {
        const b = this.byId.get(id);
        if (!b) {
          return;
        }
        lost.push(b);
        for (const s of SLOTS) {
          held(b, s).forEach(take);
        }
      };
      take(was.id);
      // After ungrouping, its parts live on as clips of their own. The kept original gets new ones.
      const alive = lost.filter((b) => this.store.has(b.id));
      const first = alive.length ? this.store.reserveIds(alive.length) : 0;
      const fresh = new Map(alive.map((b, i) => [b.id, first + i] as const));
      const known = new Set(lost.map((b) => b.id));
      const ref = <T extends Id | null>(x: T): T =>
        (x === null || !known.has(x) ? null : (fresh.get(x) ?? x)) as T;
      this.store.insert(
        alive.map((b) => {
          const now = this.store.get(b.id);
          return { ...now, uuid: globalThis.crypto.randomUUID(), meta: without(now.meta, TIES) };
        }),
      );
      this.store.insert(
        lost.map(
          (b) =>
            ({
              ...b,
              id: fresh.get(b.id) ?? b.id,
              parent: b.id === was.id ? null : ref(b.parent),
              ...Object.fromEntries(
                ONE.map((s) => [s, b.id === was.id && s === 'transition' ? null : ref(b[s] ?? null)]),
              ),
              ...Object.fromEntries(MANY.map((s) => [s, b[s].map((x) => ref(x))])),
              matte:
                b.id !== was.id && b.matte && known.has(b.matte.source)
                  ? { ...b.matte, source: ref(b.matte.source) }
                  : null,
              transformParent: b.id === was.id ? null : ref(b.transformParent),
            }) as Block,
        ),
      );
      seen.add(key);
    }
    // Copies that arrived without their original: the first of several takes its place.
    const lone = new Map<string, Id[]>();
    for (const b of tied) {
      const key = b.meta[INSTANCE];
      if (key && !seen.has(key) && this.store.has(b.id)) {
        lone.set(key, [...(lone.get(key) ?? []), b.id]);
      }
    }
    for (const [key, [first, ...rest]] of lone) {
      if (!rest.length) {
        continue;
      }
      const names = new Map(
        this.parts(first!).map((x) => [this.store.get(x).meta[OF], this.store.get(x).uuid] as const),
      );
      for (const x of this.parts(first!)) {
        const { meta } = this.store.get(x);
        this.store.patch(x, {
          meta: { ...without(meta, TIES), ...(x === first ? { [COMPONENT]: key } : {}) },
        });
      }
      for (const x of rest.flatMap((r) => this.parts(r))) {
        const { meta } = this.store.get(x);
        const to = names.get(meta[OF]);
        if (to) {
          this.store.patch(x, { meta: { ...meta, [OF]: to } });
        }
      }
    }
  }

  /** Carry what changed on the original over to one block of a copy, and on into its parts. True when something was. */
  private match(id: Id, from: Id, top = false, media = false): boolean {
    const mine = this.store.get(id);
    const theirs = this.store.get(from);
    const base = this.base.get(theirs.uuid) ?? theirs;
    const own = ownOf(mine);
    const before = own.size;
    const skip = (k: string): boolean => (top || media) && TIMING.test(k);
    const props: Record<string, PropertyValue> = { ...mine.props };
    const keyframes: Record<string, readonly Keyframe[]> = { ...mine.keyframes };
    let changed = false;
    for (const k of new Set(
      [mine, theirs, base].flatMap((b) => [...Object.keys(b.props), ...Object.keys(b.keyframes)]),
    )) {
      if (skip(k) || own.has(k)) {
        continue;
      }
      const at = (b: Block): [unknown, unknown] => [
        b.props[k],
        b.keyframes[k]?.length ? b.keyframes[k] : undefined,
      ];
      const equal = (a: Block, b: Block): boolean => {
        const x = at(a);
        const y = at(b);
        return same(x[0], y[0]) && same(x[1], y[1]);
      };
      if (equal(mine, theirs)) {
        continue;
      }
      if (!equal(mine, base)) {
        own.add(k);
        continue;
      }
      if (
        WITH_TEXT.includes(k) &&
        (own.has('text/text') || !same(mine.props['text/text'], base.props['text/text']))
      ) {
        own.add(k);
        continue;
      }
      changed = true;
      if (theirs.props[k] === undefined) {
        delete props[k];
      } else {
        props[k] = theirs.props[k]!;
      }
      if (theirs.keyframes[k]?.length) {
        keyframes[k] = theirs.keyframes[k]!;
      } else {
        delete keyframes[k];
      }
    }
    if (changed || own.size !== before) {
      this.store.patch(id, {
        ...(changed ? { props, keyframes } : {}),
        meta: { ...without(mine.meta, [OWN]), ...(own.size ? { [OWN]: JSON.stringify([...own]) } : {}) },
      });
    }
    changed ||= own.size !== before;
    for (const slot of SLOTS) {
      if (top && slot === 'transition') {
        continue;
      }
      const have = held(this.store.get(id), slot);
      const want = held(theirs, slot);
      const names = have.map((x) => this.store.get(x).meta[OF] ?? '');
      const wanted = want.map((x) => this.store.get(x).uuid);
      if (!own.has(`#${slot}`) && !same(names, wanted)) {
        if (
          !same(
            names,
            held(base, slot).map((x) => this.byId.get(x)?.uuid ?? this.store.state.blocks[x]?.uuid),
          )
        ) {
          own.add(`#${slot}`);
          this.store.patch(id, { meta: { ...this.store.get(id).meta, [OWN]: JSON.stringify([...own]) } });
        } else {
          this.rebuild(id, slot, want);
        }
        changed = true;
      }
      for (const x of held(this.store.get(id), slot)) {
        const of = this.store.get(x).meta[OF];
        const pair = want.find((w) => this.store.get(w).uuid === of);
        if (pair !== undefined && this.match(x, pair, false, top && slot === 'fill')) {
          changed = true;
        }
      }
    }
    return changed;
  }

  /** Give a slot of a copy the parts the original has there, keeping those it already has. */
  private rebuild(id: Id, slot: Slot, want: readonly Id[]): void {
    const have = held(this.store.get(id), slot);
    const next = want.map(
      (w) => have.find((x) => this.store.get(x).meta[OF] === this.store.get(w).uuid) ?? this.copy(w),
    );
    this.fit(id, slot, next, have);
  }

  private fit(id: Id, slot: Slot, next: readonly Id[], have: readonly Id[]): void {
    this.store.patch(id, { [slot]: (MANY as readonly string[]).includes(slot) ? next : (next[0] ?? null) });
    if (slot === 'children') {
      for (const c of next) {
        if (this.store.get(c).parent !== id) {
          this.store.patch(c, { parent: id });
        }
      }
    }
    for (const x of have) {
      if (!next.includes(x)) {
        if (this.store.get(x).parent !== null) {
          this.store.patch(x, { parent: null });
        }
        this.b.destroy(x);
      }
    }
  }

  private copy(id: Id): Id {
    return this.b.revive(this.store.state.blocks, id, 'follow');
  }

  /** Masks by another clip, and parents, inside a copy use the copy's own clips. */
  private aim(top: Id): void {
    const list = this.parts(top);
    const mine = new Map(list.map((x) => [this.store.get(x).meta[OF], x] as const));
    const main = this.main(top);
    if (main === null) {
      return;
    }
    const theirs = new Map(this.parts(main).map((x) => [this.store.get(x).uuid, x] as const));
    const here = (x: Id | null | undefined): Id | null =>
      x === null || x === undefined || !this.store.has(x) ? null : (mine.get(this.store.get(x).uuid) ?? null);
    for (const x of list) {
      if (x === top) {
        continue;
      }
      const b = this.store.get(x);
      const m = theirs.get(b.meta[OF] ?? '');
      if (m === undefined) {
        continue;
      }
      const t = this.store.get(m);
      const source = here(t.matte?.source);
      const matte = t.matte && source !== null ? { ...t.matte, source } : null;
      const transformParent = here(t.transformParent);
      if (!same(matte, b.matte) || transformParent !== b.transformParent) {
        this.store.patch(x, { matte, transformParent });
      }
    }
  }

  // --- a copy's own changes ---
  /** Drop what was changed on a copy, so that it is the original again. When it plays stays. */
  reset(id: Id, only?: (what: string) => boolean): void {
    const main = this.need(id);
    this.follow();
    const undo = (x: Id, from: Id, top: boolean, media: boolean): void => {
      const b = this.store.get(x);
      const t = this.store.get(from);
      const own = ownOf(b);
      const drop = [...own].filter((k) => !only || only(k));
      const props = { ...b.props };
      const keyframes = { ...b.keyframes };
      for (const k of drop) {
        if (!k.startsWith('#') && !((top || media) && TIMING.test(k))) {
          if (t.props[k] === undefined) {
            delete props[k];
          } else {
            props[k] = t.props[k]!;
          }
          if (t.keyframes[k]?.length) {
            keyframes[k] = t.keyframes[k]!;
          } else {
            delete keyframes[k];
          }
        }
      }
      const left = [...own].filter((k) => !drop.includes(k));
      this.store.patch(x, {
        props,
        keyframes,
        meta: { ...without(b.meta, [OWN]), ...(left.length ? { [OWN]: JSON.stringify(left) } : {}) },
      });
      for (const slot of SLOTS) {
        const want = held(t, slot);
        if (drop.includes(`#${slot}`)) {
          this.rebuild(x, slot, want);
        }
        if (top && slot === 'transition') {
          continue;
        }
        for (const y of held(this.store.get(x), slot)) {
          const pair = want.find((w) => this.store.get(w).uuid === this.store.get(y).meta[OF]);
          if (pair !== undefined) {
            undo(y, pair, false, top && slot === 'fill');
          }
        }
      }
    };
    undo(id, main, true, false);
    this.aim(id);
  }

  /** Make how this copy looks the original's look, and so every copy's. Words, footage and what other copies changed for themselves stay. */
  push(id: Id): void {
    const main = this.need(id);
    this.follow();
    const give = (x: Id, to: Id): void => {
      const b = this.store.get(x);
      const own = ownOf(b);
      const sent = [...own].filter((k) => !this.content(x, k));
      const t = this.store.get(to);
      const props = { ...t.props };
      const keyframes = { ...t.keyframes };
      for (const k of sent) {
        if (!k.startsWith('#')) {
          if (b.props[k] === undefined) {
            delete props[k];
          } else {
            props[k] = b.props[k]!;
          }
          if (b.keyframes[k]?.length) {
            keyframes[k] = b.keyframes[k]!;
          } else {
            delete keyframes[k];
          }
        }
      }
      this.store.patch(to, { props, keyframes });
      for (const slot of SLOTS) {
        const theirs = held(this.store.get(to), slot);
        const mine = held(b, slot);
        if (sent.includes(`#${slot}`)) {
          this.fit(
            to,
            slot,
            mine.map((y) => {
              const pair = theirs.find((w) => this.store.get(w).uuid === this.store.get(y).meta[OF]);
              if (pair !== undefined) {
                return pair;
              }
              const made = this.b.revive(this.store.state.blocks, y, 'plain');
              this.pair(y, made);
              return made;
            }),
            theirs,
          );
        }
        for (const y of mine) {
          const pair = held(this.store.get(to), slot).find(
            (w) => this.store.get(w).uuid === this.store.get(y).meta[OF],
          );
          if (pair !== undefined) {
            give(y, pair);
          }
        }
      }
      const left = [...own].filter((k) => !sent.includes(k));
      const now = this.store.get(x);
      this.store.patch(x, {
        meta: { ...without(now.meta, [OWN]), ...(left.length ? { [OWN]: JSON.stringify(left) } : {}) },
      });
    };
    give(id, main);
    this.follow();
  }

  /** Say of two equal trees that the first follows the second. */
  private pair(x: Id, of: Id): void {
    const b = this.store.get(x);
    const t = this.store.get(of);
    this.store.patch(x, { meta: { ...without(b.meta, TIES), [OF]: t.uuid } });
    for (const s of SLOTS) {
      held(b, s).forEach((y, i) => {
        const z = held(t, s)[i];
        if (z !== undefined) {
          this.pair(y, z);
        }
      });
    }
  }

  /** Put a new copy on the timeline, on the top track if there is room. `original` puts back an original that was deleted from there. */
  place(main: Id, at: number, original = false): Id {
    if (original && this.store.get(main).parent !== null) {
      throw new EngineError('The original is already on a timeline');
    }
    const E = this.engine.edits;
    const id = original ? main : this.instance(main);
    const span = this.engine.runtime.evaluator.raw<number>(main, 'playback/duration');
    const root = E.root()!;
    const track =
      this.b
        .getChildren(root)
        .filter(
          (t) =>
            this.b.getType(t).endsWith('/track') &&
            this.b.trackKind(t) !== 'audio' &&
            !this.engine.runtime.evaluator.isAutoTrack(t) &&
            this.b.getBool(t, 'selectionEnabled'),
        )
        .reverse()
        .find((t, i) => i === 0 && E.free(t, at, at + span, -1)) ?? E.newTrack();
    this.b.appendChild(track, id);
    E.startAt(id, at);
    return id;
  }

  // --- published properties ---
  private published(main: Id): Record<string, Published> {
    const s = this.store.get(main).meta[PUBLIC];
    return s ? (JSON.parse(s) as Record<string, Published>) : {};
  }

  publish(main: Id, name: string, target: Id, property: string): void {
    if (!this.isComponent(main)) {
      throw new EngineError('This is not a component');
    }
    if (!this.parts(main).includes(target)) {
      throw new EngineError('That block is not part of the component');
    }
    if (!definitionOf(this.store.get(target).type, property)) {
      throw new EngineError(`That block has no property "${property}"`);
    }
    this.store.patch(main, {
      meta: {
        ...this.store.get(main).meta,
        [PUBLIC]: JSON.stringify({
          ...this.published(main),
          [name]: { of: this.store.get(target).uuid, property },
        }),
      },
    });
    this.remember();
  }

  names(main: Id): string[] {
    if (!this.isComponent(main)) {
      throw new EngineError('This is not a component');
    }
    return Object.keys(this.published(main)).sort();
  }

  private slot(id: Id, name: string): { block: Id; property: string } {
    const p = this.published(this.need(id))[name];
    const block = p && this.parts(id).find((x) => this.store.get(x).meta[OF] === p.of);
    if (!p || block === undefined) {
      throw new EngineError(`There is no "${name}" on this copy`);
    }
    return { block, property: p.property };
  }

  read(id: Id, name: string): string {
    this.follow();
    const { block, property } = this.slot(id, name);
    const v = this.engine.runtime.evaluator.raw<PropertyValue>(block, property);
    if (v && typeof v === 'object') {
      if (!('r' in v)) {
        return JSON.stringify(v);
      }
      const c = v as Color;
      return `#${[c.r, c.g, c.b, c.a ?? 1]
        .map((n) =>
          Math.round(Math.min(1, Math.max(0, n)) * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`;
    }
    return String(v);
  }

  write(id: Id, name: string, value: string): void {
    this.follow();
    const { block, property } = this.slot(id, name);
    const was = this.engine.runtime.evaluator.raw<PropertyValue>(block, property);
    if (property === 'text/text') {
      this.b.replaceText(block, value);
      return;
    }
    if (typeof was === 'number') {
      const n = Number(value);
      if (!value.trim() || !Number.isFinite(n)) {
        throw new EngineError(`"${name}" takes a number`);
      }
      this.engine.asset.setAny(block, property, n);
    } else if (typeof was === 'boolean') {
      if (value !== 'true' && value !== 'false') {
        throw new EngineError(`"${name}" takes true or false`);
      }
      this.engine.asset.setAny(block, property, value === 'true');
    } else if (was && typeof was === 'object') {
      if (!('r' in was)) {
        throw new NotSupportedError(`Setting "${name}" from text`);
      }
      this.engine.asset.setAny(block, property, parseColor(value));
    } else {
      this.engine.asset.setAny(block, property, value);
    }
  }
}
