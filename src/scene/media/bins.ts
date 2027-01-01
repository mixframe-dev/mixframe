/** Bins for a project's media and sequences. They are only labels: nothing depends on them, so interfaces without bins show the same things in one flat list. */
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';

export interface Bin {
  id: number;
  name: string;
  /** The bin it is in, or null at the top. */
  parent: number | null;
}
/** What a person writes down about an item. Nothing here touches the file. */
export interface ItemNotes {
  /** One of `LABELS`, or any CSS color. */
  label?: string;
  tags?: string[];
  comment?: string;
  description?: string;
  log?: string;
  scene?: string;
  shot?: string;
  /** Good, no good, or not said. */
  good?: boolean;
  /** Fields a project adds, by their id. */
  own?: Record<string, string>;
}
/** Label colors, for telling things apart at a glance. */
export const LABELS = {
  violet: '#a78bfa',
  iris: '#7c9cf5',
  lavender: '#c9a7eb',
  blue: '#5aa9e6',
  teal: '#4fb8ad',
  green: '#6cbf6c',
  forest: '#4a9163',
  yellow: '#e8c547',
  mango: '#f0a04b',
  rose: '#ef7f9a',
  red: '#e35d5d',
  tan: '#b89a7a',
} as const;
/** What something is labeled until someone says otherwise. */
export const LABEL_OF = { video: 'iris', audio: 'green', image: 'lavender', sequence: 'forest' } as const;
export const colorOfLabel = (label: string): string => (LABELS as Record<string, string>)[label] ?? label;
interface Book {
  bins: Bin[];
  /** Which bin each item is in. Those not mentioned are at the top. */
  home: Record<string, number>;
  /** Names given here. The files keep theirs. */
  names: Record<string, string>;
  notes: Record<string, ItemNotes>;
  /** Fields this project adds. */
  fields: { id: string; name: string }[];
}
const KEY = 'nle/bins';
const SEQUENCE = 'sequence:';
/** Items are media, by address, and sequences. */
export const sequenceKey = (id: number): string => `${SEQUENCE}${id}`;
export const sequenceOf = (key: string): number | null =>
  key.startsWith(SEQUENCE) ? Number(key.slice(SEQUENCE.length)) : null;
export class Bins {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private read(): Book {
    const { scene, block } = this.engine;
    const s = scene.get();
    const empty: Book = { bins: [], home: {}, names: {}, notes: {}, fields: [] };
    if (s === null || !block.hasMetadata(s, KEY)) {
      return empty;
    }
    try {
      return { ...empty, ...(JSON.parse(block.getMetadata(s, KEY)) as Partial<Book>) };
    } catch {
      return empty;
    }
  }

  private write(b: Book): void {
    const s = this.engine.scene.get();
    if (s === null) {
      throw new EngineError('There is no project open');
    }
    this.engine.block.setMetadata(s, KEY, JSON.stringify(b));
  }

  private need(b: Book, id: number): Bin {
    const bin = b.bins.find((x) => x.id === id);
    if (!bin) {
      throw new EngineError(`There is no bin ${id}`);
    }
    return bin;
  }

  list(): Bin[] {
    return this.read().bins;
  }

  /** The bin an item is in, or null at the top. */
  of(key: string): number | null {
    const b = this.read();
    const at = b.home[key];
    return at !== undefined && b.bins.some((x) => x.id === at) ? at : null;
  }

  home(): Map<string, number> {
    const b = this.read();
    const known = new Set(b.bins.map((x) => x.id));
    return new Map(Object.entries(b.home).filter(([, id]) => known.has(id)));
  }

  names(): Record<string, string> {
    return this.read().names;
  }

  /** From the top down to a bin. */
  path(id: number | null): Bin[] {
    const all = this.list();
    const out: Bin[] = [];
    for (let at = id; at !== null;) {
      const b = all.find((x) => x.id === at);
      if (!b || out.includes(b)) {
        break;
      }
      out.unshift(b);
      at = b.parent;
    }
    return out;
  }

  create(name = 'Bin', parent: number | null = null, items: readonly string[] = []): number {
    const b = this.read();
    if (parent !== null) {
      this.need(b, parent);
    }
    const id = Math.max(0, ...b.bins.map((x) => x.id)) + 1;
    const taken = new Set(b.bins.filter((x) => x.parent === parent).map((x) => x.name));
    const base = name.trim() || 'Bin';
    let free = base;
    for (let n = 2; taken.has(free); n++) {
      free = `${base} ${n}`;
    }
    this.write({
      ...b,
      bins: [...b.bins, { id, name: free, parent }],
      home: { ...b.home, ...Object.fromEntries(items.map((k) => [k, id])) },
    });
    return id;
  }

  rename(id: number, name: string): void {
    if (!name.trim()) {
      throw new EngineError('A bin needs a name');
    }
    const b = this.read();
    this.need(b, id);
    this.write({ ...b, bins: b.bins.map((x) => (x.id === id ? { ...x, name: name.trim() } : x)) });
  }

  /** Into another bin, or to the top with null. */
  move(id: number, parent: number | null): void {
    const b = this.read();
    this.need(b, id);
    if (parent !== null) {
      this.need(b, parent);
      if (this.path(parent).some((x) => x.id === id)) {
        throw new EngineError('A bin can’t go inside itself');
      }
    }
    this.write({ ...b, bins: b.bins.map((x) => (x.id === id ? { ...x, parent } : x)) });
  }

  /** What was in it moves up to where it was. */
  remove(id: number): void {
    const b = this.read();
    const { parent } = this.need(b, id);
    const home: Record<string, number> = {};
    for (const [k, at] of Object.entries(b.home)) {
      if (at !== id) {
        home[k] = at;
      } else if (parent !== null) {
        home[k] = parent;
      }
    }
    this.write({
      ...b,
      bins: b.bins.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent } : x)),
      home,
    });
  }

  /** Put items in a bin, or at the top with null. */
  put(items: readonly string[], bin: number | null): void {
    const b = this.read();
    const home = { ...b.home };
    if (bin !== null) {
      this.need(b, bin);
    }
    for (const k of items) {
      if (bin === null) {
        delete home[k];
      } else {
        home[k] = bin;
      }
    }
    this.write({ ...b, home });
  }

  /** What the project calls a file. An empty name goes back to the file's own. */
  label(key: string, name: string): void {
    const seq = sequenceOf(key);
    if (seq !== null) {
      this.edits.sequences.rename(seq, name);
      return;
    }
    const b = this.read();
    const { [key]: _, ...names } = b.names;
    this.write({ ...b, names: name.trim() ? { ...names, [key]: name.trim() } : names });
  }

  /** Everything written down, by item. */
  notes(): Record<string, ItemNotes> {
    return this.read().notes;
  }

  /** Write something down about items. What is left out stays; an empty value or null clears it. */
  note(items: readonly string[], about: { [K in keyof ItemNotes]?: ItemNotes[K] | null }): void {
    const b = this.read();
    const notes = { ...b.notes };
    for (const k of items) {
      const own = about.own
        ? Object.fromEntries(Object.entries({ ...notes[k]?.own, ...about.own }).filter(([, v]) => v))
        : notes[k]?.own;
      const next = Object.fromEntries(
        Object.entries({
          ...notes[k],
          ...about,
          ...(own && Object.keys(own).length ? { own } : { own: undefined }),
        }).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)),
      ) as ItemNotes;
      if (Object.keys(next).length) {
        notes[k] = next;
      } else {
        delete notes[k];
      }
    }
    this.write({ ...b, notes });
  }

  /** Fields this project adds to the built-in ones. */
  fields(): { id: string; name: string }[] {
    return this.read().fields;
  }

  addField(name: string): string {
    if (!name.trim()) {
      throw new EngineError('A field needs a name');
    }
    const b = this.read();
    let n = b.fields.length + 1;
    while (b.fields.some((f) => f.id === `own${n}`)) {
      n++;
    }
    this.write({ ...b, fields: [...b.fields, { id: `own${n}`, name: name.trim() }] });
    return `own${n}`;
  }

  removeField(id: string): void {
    const b = this.read();
    this.write({
      ...b,
      fields: b.fields.filter((f) => f.id !== id),
      notes: Object.fromEntries(
        Object.entries(b.notes).map(([k, n]) => {
          const { [id]: _, ...own } = n.own ?? {};
          return [k, { ...n, ...(n.own ? { own } : {}) }];
        }),
      ),
    });
  }

  forget(items: readonly string[]): void {
    const b = this.read();
    const gone = new Set(items);
    const keep = <T>(o: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(o).filter(([k]) => !gone.has(k)));
    this.write({ ...b, home: keep(b.home), names: keep(b.names), notes: keep(b.notes) });
  }

  /** When a file is replaced by another. */
  carry(from: string, to: string): void {
    const b = this.read();
    if (from === to || !(from in b.home || from in b.names || from in b.notes)) {
      return;
    }
    const swap = <T>(o: Record<string, T>): Record<string, T> => {
      const { [from]: v, ...rest } = o;
      return v === undefined ? o : { [to]: v, ...rest };
    };
    this.write({ ...b, home: swap(b.home), names: swap(b.names), notes: swap(b.notes) });
  }
}
