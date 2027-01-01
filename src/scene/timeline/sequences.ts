/** The timelines of a project. Each is a page of the scene with its own frame, tracks, markers, playhead and in and out. The first is the main one. */
import { renewTies } from './cuts';
import type { SceneEngine } from '../engine';
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import type { DesignBlockId } from '../document/types';

type Id = DesignBlockId;
export interface SequenceInfo {
  id: Id;
  name: string;
  /** The first: the one simpler interfaces show. */
  main: boolean;
  open: boolean;
  duration: number;
  width: number;
  height: number;
  clips: number;
}

/** "Cut" becomes "Cut v2", "Cut v2" becomes "Cut v3", past whatever is taken. */
export function nextVersion(name: string, taken: readonly string[]): string {
  const m = /^(.*?)\s*\bv(\d+)$/i.exec(name);
  const stem = (m ? m[1]! : name).trim();
  const used = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = m ? Number(m[2]) + 1 : 2; ; n++) {
    const next = `${stem} v${n}`.trim();
    if (!used.has(next.toLowerCase())) {
      return next;
    }
  }
}
export class Sequences {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private get b() {
    return this.engine.block;
  }

  private need(id: Id): Id {
    if (!this.ids().includes(id)) {
      throw new EngineError(`There is no sequence ${id}`);
    }
    return id;
  }

  ids(): Id[] {
    return this.engine.scene.getPages();
  }

  name(id: Id): string {
    return this.b.getName(this.need(id)) || `Sequence ${this.ids().indexOf(id) + 1}`;
  }

  list(): SequenceInfo[] {
    const now = this.engine.scene.getCurrentPage();
    return this.ids().map((id, i) => ({
      id,
      name: this.name(id),
      main: i === 0,
      open: id === now,
      duration: this.b.getDuration(id),
      width: this.b.getWidth(id),
      height: this.b.getHeight(id),
      clips: this.b
        .getChildren(id)
        .reduce((n, t) => n + (this.b.getType(t).endsWith('/track') ? this.b.getChildren(t).length : 1), 0),
    }));
  }

  /** Show one. The playhead goes back to where it was left. */
  open(id: Id): void {
    const { scene, store } = this.engine;
    const now = scene.getCurrentPage();
    this.need(id);
    if (now === id) {
      return;
    }
    if (now !== null) {
      this.b.setPlaying(now, false);
    }
    this.edits.enter(null);
    scene.setCurrentPages([id]);
    store.emit('state');
  }

  /** An empty one after the others, in the frame of the one that is open unless given. */
  create(name?: string, size?: { width: number; height: number }): Id {
    const { scene, block: b } = this.engine;
    const now = scene.getCurrentPage();
    const root = scene.get();
    if (root === null || now === null) {
      throw new EngineError('There is no project open');
    }
    const page = this.engine.store.create('page');
    const taken = this.ids().map((x) => this.name(x));
    const fill = b.getFill(now);
    // Names that were only implied are written down, so they don't change when the order does.
    this.settle();
    b.setSize(page, size?.width ?? b.getWidth(now), size?.height ?? b.getHeight(now));
    if (fill !== null && b.getType(fill).endsWith('fill/color')) {
      const c = b.getColor(fill, 'fill/color/value') as { r: number; g: number; b: number; a: number };
      b.setFillSolidColor(page, c.r, c.g, c.b, c.a);
    } else {
      b.setFillSolidColor(page, 0, 0, 0, 1);
    }
    b.appendChild(root, page);
    let n = taken.length + 1;
    while (taken.includes(`Sequence ${n}`)) {
      n++;
    }
    b.setName(page, name?.trim() || `Sequence ${n}`);
    return page;
  }

  private settle(): void {
    for (const id of this.ids()) {
      if (!this.b.getName(id)) {
        this.b.setName(id, this.name(id));
      }
    }
  }

  /** A copy to keep working on, so the original stays as it was. Named as the next version unless a name is given. */
  duplicate(id: Id, name?: string): Id {
    const { scene, store } = this.engine;
    const taken = this.ids().map((x) => this.name(x));
    const was = this.name(id);
    this.settle();
    const copy = this.b.duplicate(id);
    const links = new Map<string, string>();
    const visit = (x: Id): void => {
      renewTies(this.engine, [x], links);
      for (const c of this.b.getChildren(x)) {
        visit(c);
      }
    };
    visit(copy);
    this.b.setName(copy, name?.trim() || nextVersion(was, taken));
    scene.setMarkers(scene.getMarkers(id), copy);
    store.time.set(copy, store.time.get(id) ?? 0);
    return copy;
  }

  rename(id: Id, name: string): void {
    if (!name.trim()) {
      throw new EngineError('A sequence needs a name');
    }
    this.settle();
    this.b.setName(this.need(id), name.trim());
  }

  /** Position among the others; 0 makes it the main one. */
  move(id: Id, index: number): void {
    this.need(id);
    this.settle();
    const now = this.engine.scene.getCurrentPage();
    this.b.insertChild(this.engine.scene.get()!, id, Math.max(0, Math.min(this.ids().length - 1, index)));
    if (now !== null) {
      this.engine.scene.setCurrentPages([now]);
    }
  }

  remove(id: Id): void {
    const all = this.ids();
    const { scene } = this.engine;
    this.need(id);
    if (all.length < 2) {
      throw new EngineError('A project needs at least one sequence');
    }
    this.settle();
    if (scene.getCurrentPage() === id) {
      this.open(all[all.indexOf(id) + 1] ?? all[all.indexOf(id) - 1]!);
    }
    scene.setMarkers([], id);
    this.b.destroy(id);
  }

  /** Put a copy of one into the open sequence as a nested clip. Later changes to the original don't reach it. */
  insert(id: Id, at = this.edits.now()): Id {
    const { b } = this;
    const page = this.engine.scene.getCurrentPage()!;
    if (this.need(id) === page) {
      throw new EngineError('A sequence can’t go inside itself');
    }
    const tracks = b
      .getChildren(id)
      .filter((t) => b.getType(t).endsWith('/track') && b.getChildren(t).length);
    if (!tracks.length) {
      throw new EngineError('That sequence is empty');
    }
    const group = b.create('group', true);
    const home = this.edits.newTrack();
    const links = new Map<string, string>();
    const length = b.getDuration(id);
    const k = Math.min(b.getWidth(page) / b.getWidth(id), b.getHeight(page) / b.getHeight(id));
    b.setName(group, this.name(id));
    b.setSize(group, b.getWidth(id), b.getHeight(id));
    b.setBool(group, 'clipped', true);
    b.appendChild(home, group);
    const visit = (x: Id): void => {
      renewTies(this.engine, [x], links);
      for (const c of b.getChildren(x)) {
        visit(c);
      }
    };
    for (const t of tracks) {
      const copy = b.duplicate(t, false);
      b.appendChild(group, copy);
      visit(copy);
    }
    b.setDuration(group, length);
    this.edits.startAt(group, at);
    if (Math.abs(k - 1) > 0.001) {
      b.setFloat(group, 'transform/scale/x', k);
      b.setFloat(group, 'transform/scale/y', k);
    }
    b.setPosition(group, (b.getWidth(page) - b.getWidth(id)) / 2, (b.getHeight(page) - b.getHeight(id)) / 2);
    this.engine.store.select([group]);
    return group;
  }
}
