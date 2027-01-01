/**
 * The document. Block records are immutable and replaced on write, so a history entry is just a
 * reference to a previous state and undo is exact by construction.
 */
import { readdress, SETS, urisOf } from './source-sets';
import { EngineError } from '../../core/errors';
import { applyPatch, diff, type DocumentPatch } from './patch';
import type {
  Block,
  BlockEvent,
  BlockType,
  DesignBlockId,
  PropertyValue,
  SceneState,
  Unsubscribe,
} from './types';

export type StoreEvent =
  | 'locked'
  | 'change'
  | 'history'
  | 'selection'
  | 'active'
  | 'state'
  | 'settings'
  | 'time'
  | 'zoom'
  | /** At once, not a moment later as `change`: some blocks may no longer exist. */ 'gone'
  | /** The document was replaced: undo, redo, loading, or a change from elsewhere. */ 'settled';

const emptyState = (): SceneState => ({ blocks: {}, scene: null, variables: {}, markers: [] });

export class Store {
  state: SceneState = emptyState();
  /** Increases on every document write. */
  version = 0;
  selection: readonly DesignBlockId[] = [];
  /** Playback position per page, in seconds. Deliberately outside undo history. */
  readonly time = new Map<DesignBlockId, number>();

  private nextId = 1;
  private owned = true;
  private base: SceneState = this.state;
  private baseVersion = 0;
  private past: SceneState[] = [];
  private dropped = 0;
  private future: SceneState[] = [];
  private pending = new Map<DesignBlockId, BlockEvent['type']>();
  private flushQueued = false;
  private listeners = new Map<string, Set<(payload?: unknown) => void>>();
  private blockListeners = new Set<{ ids: ReadonlySet<DesignBlockId>; fn: (events: BlockEvent[]) => void }>();

  constructor(private readonly historyLimit = 200) {}

  // --- reading ---
  has(id: DesignBlockId | null | undefined): id is DesignBlockId {
    return id != null && id in this.state.blocks;
  }

  get(id: DesignBlockId): Block {
    const block = this.state.blocks[id];
    if (!block) {
      throw new EngineError(`Block ${id} does not exist`);
    }
    return block;
  }

  all(): Block[] {
    return this.derived('all', () => Object.values(this.state.blocks));
  }

  private worked = { version: -1, state: this.state, values: new Map<string, unknown>() };
  /** Something that takes a look at the whole document to know, worked out once and kept until the document changes. Don't change what it returns. */
  derived<T>(key: string, make: () => T): T {
    if (this.worked.version !== this.version || this.worked.state !== this.state) {
      this.worked = { version: this.version, state: this.state, values: new Map() };
    }
    const { values } = this.worked;
    if (!values.has(key)) {
      values.set(key, make());
    }
    return values.get(key) as T;
  }

  /** The block a fill, shape, effect, animation or transition belongs to. */
  ownerOf(id: DesignBlockId): DesignBlockId | undefined {
    return this.derived('owners', () => {
      const out = new Map<DesignBlockId, DesignBlockId>();
      for (const b of this.all()) {
        for (const part of [
          b.fill,
          b.strokeFill,
          b.shape,
          b.blur,
          b.inAnimation,
          b.outAnimation,
          b.loopAnimation,
          b.transition,
          b.headTransition,
          b.tailTransition,
          ...b.effects,
          ...b.modifiers,
        ]) {
          if (part != null && !out.has(part)) {
            out.set(part, b.id);
          }
        }
      }
      return out;
    }).get(id);
  }

  /** The blocks that share each value of a note, such as the clips of one group. */
  sharing(note: string): ReadonlyMap<string, readonly DesignBlockId[]> {
    return this.derived(`sharing:${note}`, () => {
      const out = new Map<string, DesignBlockId[]>();
      for (const b of this.all()) {
        const k = b.meta[note];
        if (k === undefined) {
          continue;
        }
        const l = out.get(k);
        if (l) {
          l.push(b.id);
        } else {
          out.set(k, [b.id]);
        }
      }
      return out;
    });
  }

  // --- writing ---
  /** The document right now, to go back to with `rollback`. */
  mark(): SceneState {
    this.owned = false;
    return this.state;
  }

  /** Put back a marked document, as if what came after never happened. */
  rollback(to: SceneState): void {
    const before = this.state.blocks;
    this.state = to;
    this.owned = false;
    if (to === this.base) {
      this.baseVersion = ++this.version;
    } else {
      this.version++;
    }
    this.announce(before);
  }

  private own(): void {
    if (this.owned) {
      return;
    }
    this.state = { ...this.state, blocks: { ...this.state.blocks } };
    this.owned = true;
  }

  create(type: BlockType, init: Partial<Block> = {}): DesignBlockId {
    this.own();
    const id = this.nextId++;
    this.state.blocks[id] = {
      id,
      uuid: globalThis.crypto.randomUUID(),
      type,
      kind: '',
      name: '',
      parent: null,
      children: [],
      props: {},
      keyframes: {},
      meta: {},
      scopes: {},
      fill: null,
      shape: null,
      blur: null,
      effects: [],
      modifiers: [],
      inAnimation: null,
      loopAnimation: null,
      outAnimation: null,
      transition: null,
      headTransition: null,
      tailTransition: null,
      matte: null,
      transformParent: null,
      ...init,
    };
    this.touch(id, 'Created');
    return id;
  }

  patch(id: DesignBlockId, partial: Partial<Omit<Block, 'id' | 'uuid' | 'type'>>): void {
    const block = this.get(id);
    this.own();
    this.state.blocks[id] = { ...block, ...partial };
    this.touch(id, 'Updated');
  }

  setProp(id: DesignBlockId, key: string, value: PropertyValue): void {
    const block = this.get(id);
    if (block.props[key] === value) {
      return;
    }
    this.patch(id, { props: { ...block.props, [key]: value } });
  }

  remove(id: DesignBlockId): void {
    this.own();
    delete this.state.blocks[id];
    this.touch(id, 'Destroyed');
    if (this.selection.includes(id)) {
      this.select(this.selection.filter((s) => s !== id));
    }
  }

  patchState(partial: Partial<Omit<SceneState, 'blocks'>>): void {
    this.own();
    this.state = { ...this.state, ...partial };
    this.version++;
    this.queueFlush();
  }

  private touch(id: DesignBlockId, type: BlockEvent['type']): void {
    this.version++;
    const seen = this.pending.get(id);
    if (type === 'Destroyed' || !seen) {
      this.pending.set(id, type);
    }
    if (type === 'Destroyed') {
      this.emit('gone');
    }
    this.queueFlush();
  }

  // --- history ---
  get dirty(): boolean {
    return this.version !== this.baseVersion;
  }

  /** Runs before edits become an undo step, for changes that belong with them. */
  beforeStep: (() => void) | null = null;
  /** Runs before changes are announced, for changes that follow from them. */
  beforeFlush: (() => void) | null = null;
  private held = 0;
  /** Undo steps wait until as many `release` calls have come. */
  hold(): void {
    if (!this.held) {
      this.addUndoStep();
    }
    this.held++;
  }

  release(): void {
    if (!this.held) {
      throw new Error('There is no undo transaction to end');
    }
    if (--this.held === 0) {
      this.addUndoStep();
    }
  }

  /** Forget the last step, keeping what it changed. */
  forget(): void {
    if (this.held) {
      throw new Error('An undo transaction is open');
    }
    this.addUndoStep();
    if (this.past.pop()) {
      this.emit('history', 'Updated');
    }
  }

  addUndoStep(): void {
    if (!this.dirty || this.held) {
      return;
    }
    this.beforeStep?.();
    // Edits that end where they began are not worth an undo.
    if (diff(this.base, this.state) === null) {
      this.rebase();
      return;
    }
    this.past.push(this.base);
    if (this.past.length > this.historyLimit) {
      this.past.shift();
      this.dropped++;
    }
    this.future = [];
    this.rebase();
    this.emit('history', 'Updated');
  }

  /** Undo steps so far, counting ones the limit has dropped. */
  get steps(): number {
    return this.dropped + this.past.length;
  }

  /** Every state undo and redo can reach, oldest first, and which one is now. */
  get timeline(): { states: readonly SceneState[]; at: number } {
    return { states: [...this.past, this.state, ...[...this.future].reverse()], at: this.past.length };
  }

  /** Undo or redo until this state of `timeline`. */
  travel(to: number): void {
    while (this.past.length > Math.max(0, to)) {
      this.undo();
    }
    while (this.past.length < to && this.canRedo) {
      this.redo();
    }
  }

  /** Join every step made since `from` into one. */
  squash(from: number): void {
    const keep = Math.max(0, from - this.dropped) + 1;
    if (this.past.length > keep) {
      this.past.length = keep;
      this.emit('history', 'Updated');
    }
  }

  private rebase(): void {
    this.base = this.state;
    this.baseVersion = this.version;
    this.owned = false;
  }

  get canUndo(): boolean {
    return !this.held && (this.past.length > 0 || this.dirty);
  }

  get canRedo(): boolean {
    return !this.held && this.future.length > 0 && !this.dirty;
  }

  undo(): void {
    if (this.held) {
      throw new Error('An undo transaction is open');
    }
    this.addUndoStep();
    const previous = this.past.pop();
    if (!previous) {
      return;
    }
    this.future.push(this.base);
    this.restore(previous);
  }

  redo(): void {
    if (!this.canRedo) {
      return;
    }
    this.past.push(this.base);
    this.restore(this.future.pop()!);
  }

  /** Drop every edit made since the last undo step. */
  /** Another address for a file, now and in every undo step. */
  relocate(from: string, to: string): void {
    const into = (s: SceneState): SceneState => ({
      ...s,
      blocks: Object.fromEntries(
        Object.entries(s.blocks).map(([k, b]) => [
          k,
          Object.entries(b.props).some(([p, v]) => v === from || (p in SETS && urisOf(p, v).includes(from)))
            ? {
                ...b,
                props: Object.fromEntries(
                  Object.entries(b.props).map(([p, v]) => [
                    p,
                    v === from ? to : readdress(p, v, (u) => (u === from ? to : u)),
                  ]),
                ),
              }
            : b,
        ]),
      ),
    });
    this.addUndoStep();
    this.past = this.past.map(into);
    this.future = this.future.map(into);
    this.restore(into(this.state));
  }

  revert(): void {
    if (this.dirty) {
      this.restore(this.base);
    }
  }

  private restore(next: SceneState): void {
    const before = this.state.blocks;
    this.state = next;
    this.version++;
    for (const key of new Set([...Object.keys(before), ...Object.keys(next.blocks)])) {
      const id = Number(key);
      if (before[id] === next.blocks[id]) {
        continue;
      }
      this.pending.set(id, !next.blocks[id] ? 'Destroyed' : !before[id] ? 'Created' : 'Updated');
    }
    this.rebase();
    const alive = this.selection.filter((id) => this.has(id));
    if (alive.length !== this.selection.length) {
      this.select(alive);
    }
    this.emit('settled');
    this.emit('gone');
    this.queueFlush();
    this.emit('history', 'Activated');
  }

  /** Replace the document (loading a scene). Starts a fresh history. */
  replace(next: SceneState): void {
    this.restore(next);
    this.nextId = Math.max(this.nextId, ...Object.keys(next.blocks).map((k) => Number(k) + 1), 1);
    this.clearHistory();
    this.time.clear();
    this.select([]);
    this.emit('active');
  }

  /** Swap the whole document as one undoable step. */
  replaceAsEdit(next: SceneState): void {
    this.addUndoStep();
    const before = this.state.blocks;
    this.state = next;
    this.owned = false;
    this.version++;
    this.nextId = Math.max(this.nextId, ...Object.keys(next.blocks).map((k) => Number(k) + 1), 1);
    this.announce(before);
    this.addUndoStep();
    this.emit('active');
  }

  /** The document as of the last undo step. */
  get committed(): SceneState {
    return this.base;
  }

  /** Merge a change from somewhere else into the present and every undo step, so undo only takes back your own edits. */
  absorb(patch: DocumentPatch): void {
    this.beforeFlush?.();
    const dirty = this.dirty;
    const before = this.state.blocks;
    this.base = applyPatch(this.base, patch);
    this.state = dirty ? applyPatch(this.state, patch) : this.base;
    this.past = this.past.map((s) => applyPatch(s, patch));
    this.future = this.future.map((s) => applyPatch(s, patch));
    this.owned = dirty && this.state !== this.base;
    this.version++;
    if (!dirty) {
      this.baseVersion = this.version;
    }
    this.announce(before);
  }

  /** Make the latest edits part of the step that created `owner`, instead of a step of their own. */
  fold(owner: DesignBlockId): void {
    const patch = diff(this.base, this.state);
    if (!patch) {
      return;
    }
    const into = (s: SceneState): SceneState => (s.blocks[owner] ? applyPatch(s, patch) : s);
    this.past = this.past.map(into);
    this.future = this.future.map(into);
    this.rebase();
    this.emit('history', 'Folded');
  }

  private announce(before: SceneState['blocks']): void {
    const after = this.state.blocks;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const id = Number(key);
      if (before[id] !== after[id]) {
        this.pending.set(id, !after[id] ? 'Destroyed' : !before[id] ? 'Created' : 'Updated');
      }
    }
    const alive = this.selection.filter((id) => this.has(id));
    if (alive.length !== this.selection.length) {
      this.select(alive);
    }
    this.emit('settled');
    this.emit('gone');
    this.queueFlush();
  }

  /** Give new blocks numbers no other participant will use. */
  seedIds(): void {
    this.nextId = Math.max(this.nextId, Math.floor(Math.random() * 2 ** 31) * 2 ** 20);
  }

  clearHistory(): void {
    this.past = [];
    this.future = [];
    this.rebase();
    this.emit('history', 'Updated');
  }

  reserveIds(count: number): number {
    const first = this.nextId;
    this.nextId += count;
    return first;
  }

  insert(blocks: Block[]): void {
    this.own();
    for (const block of blocks) {
      this.state.blocks[block.id] = block;
      this.touch(block.id, 'Created');
    }
  }

  // --- selection and events ---
  select(ids: readonly DesignBlockId[]): void {
    if (ids.length === this.selection.length && ids.every((id, i) => id === this.selection[i])) {
      return;
    }
    this.selection = [...ids];
    this.emit('selection');
  }

  on(event: StoreEvent, fn: (payload?: unknown) => void): Unsubscribe {
    let set = this.listeners.get(event);
    if (!set) {
      this.listeners.set(event, (set = new Set()));
    }
    set.add(fn);
    return () => void set.delete(fn);
  }

  emit(event: StoreEvent, payload?: unknown): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) {
      fn(payload);
    }
  }

  onBlocks(ids: readonly DesignBlockId[], fn: (events: BlockEvent[]) => void): Unsubscribe {
    const entry = { ids: new Set(ids), fn };
    this.blockListeners.add(entry);
    return () => void this.blockListeners.delete(entry);
  }

  private queueFlush(): void {
    if (this.flushQueued) {
      return;
    }
    this.flushQueued = true;
    queueMicrotask(() => this.flush());
  }

  /** Deliver pending change events now. They otherwise arrive in the next microtask. */
  flush(): void {
    this.beforeFlush?.();
    this.flushQueued = false;
    const events = [...this.pending].map(([block, type]) => ({ block, type }));
    this.pending.clear();
    this.emit('change');
    if (events.length === 0) {
      return;
    }
    for (const { ids, fn } of [...this.blockListeners]) {
      const mine = ids.size === 0 ? events : events.filter((e) => ids.has(e.block));
      if (mine.length) {
        fn(mine);
      }
    }
  }
}
