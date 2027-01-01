import { text } from './user-interface';
import {
  normalizeKeys,
  type KeyPreset,
  type OwnKeys,
  Keymap,
  type KeyId,
  type KeySet,
  showKeys,
  chordsOf,
} from '../state/keymap';
import type { CreativeEngine } from '../../engine/creative-engine';
import type { Unsubscribe } from '../../scene/document/types';

export interface Shortcut {
  keys: string | string[];
  run: (context: { event: KeyboardEvent; engine: CreativeEngine }) => void | boolean | Promise<void>;
  when?: (context: { event: KeyboardEvent; engine: CreativeEngine }) => boolean;
  scope?: string[];
  description?: string;
  category?: string;
}

const normalize = (keys: string): string => normalizeKeys(keys);

export class ShortcutsAPI {
  /** Set by a host or a plugin. These win over the key set. */
  private items: (Shortcut & { chords: string[] })[] = [];
  private enabled = true;
  /** Keys a host took away. */
  private blocked = new Set<string>();
  private cleared = false;
  private last = { chord: '', at: 0 };
  private listeners = new Set<(keys: { preset: KeyPreset; own: OwnKeys }) => void>();
  /** @internal */
  readonly keymap: Keymap;
  /** What each entry of the key set does. @internal */
  readonly runs = new Map<KeyId, { run: () => unknown; when?: () => boolean }>();
  constructor(
    private readonly engine: CreativeEngine,
    private readonly invalidate: () => void = () => {},
    set?: KeySet,
  ) {
    this.keymap = new Keymap(undefined, set);
  }

  private get ids(): KeyId[] {
    return this.keymap.set.groups.flatMap(([, list]) => list.map(([id]) => id));
  }

  // --- key sets ---
  /** `premiere` (the default), `fcpx`, `fcp7` or `avid`, with changes of your own if you have them saved. */
  setPreset(preset: KeyPreset, own: OwnKeys = {}): void {
    this.keymap.use(preset, own);
    this.tell();
  }

  getPreset(): KeyPreset {
    return this.keymap.preset;
  }

  /** Give a command these keys: `bind('selection.split', ['S'])`. Returns the commands that lost one. */
  bind(id: KeyId, keys: string[]): KeyId[] {
    const lost = this.keymap.bind(id, keys);
    this.tell();
    return lost;
  }

  reset(id?: KeyId): void {
    this.keymap.reset(id);
    this.tell();
  }

  /** Every command of the key set with its keys. */
  bindings(): { id: KeyId; name: string; keys: string[] }[] {
    return this.ids.map((id) => ({ id, name: this.keymap.nameOf(id), keys: this.keymap.keys(id) }));
  }

  /** Runs when the set or a key changes, to save it with someone's account. Hand it back with `setPreset`. */
  onChange(fn: (keys: { preset: KeyPreset; own: OwnKeys }) => void): Unsubscribe {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** The first key of a command, as menus show it. */
  label(id: string): string | undefined {
    const k = this.keymap.keys(id as KeyId).find((x) => !this.blocked.has(x));
    return k && !this.cleared ? showKeys(k) : undefined;
  }

  private tell(): void {
    for (const f of [...this.listeners]) {
      f({ preset: this.keymap.preset, own: structuredClone(this.keymap.own) });
    }
    this.invalidate();
  }

  /** The command an event stands for. @internal */
  match(event: KeyboardEvent): KeyId | undefined {
    if (this.cleared) {
      return undefined;
    }
    const now = performance.now();
    const quick = now - this.last.at < 500;
    for (const chord of chordsOf(event)) {
      const long = quick ? `${this.last.chord} ${chord}` : '';
      const id =
        (long && this.keymap.find(long)) || (this.blocked.has(chord) ? undefined : this.keymap.find(chord));
      if (id) {
        this.last = { chord: long && this.keymap.find(long) ? long : chord, at: now };
        return id;
      }
    }
    return undefined;
  }

  // --- single shortcuts ---
  set(shortcut: Shortcut | Shortcut[]): Unsubscribe {
    const added = (Array.isArray(shortcut) ? shortcut : [shortcut]).map((s) => ({
      ...s,
      chords: text(s.keys).map(normalize),
    }));
    this.items = [
      ...this.items.filter((i) => !added.some((a) => a.chords.some((c) => i.chords.includes(c)) && !a.when)),
      ...added,
    ];
    return () => {
      this.items = this.items.filter((i) => !added.includes(i));
    };
  }

  remove({ keys }: { keys: string | string[] }): void {
    const c = text(keys).map(normalize);
    for (const k of c) {
      this.blocked.add(k);
    }
    this.items = this.items.filter((i) => !i.chords.some((k) => c.includes(k)));
  }

  has(keys: string | string[]): boolean {
    return this.get({ keys }) !== undefined;
  }

  get({ keys }: { keys: string | string[] }): Shortcut | undefined {
    const c = text(keys).map(normalize);
    return (
      this.items.find((i) => i.chords.some((k) => c.includes(k))) ??
      this.built().find((i) => c.includes(normalize(i.keys as string)))
    );
  }

  list(): Shortcut[] {
    return [...this.items, ...this.built()];
  }

  private built(): Shortcut[] {
    return this.cleared
      ? []
      : this.ids.flatMap((id) => {
          const r = this.runs.get(id);
          return r
            ? this.keymap
                .keys(id)
                .filter((k) => !this.blocked.has(k))
                .map((keys) => ({
                  keys,
                  description: this.keymap.nameOf(id),
                  run: () => void r.run(),
                  ...(r.when ? { when: () => r.when!() } : {}),
                }))
            : [];
        });
  }

  clear(): void {
    this.items = [];
    this.cleared = true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  /** @internal */
  handle(event: KeyboardEvent): void {
    if (!this.enabled || event.defaultPrevented) {
      return;
    }
    const chords = chordsOf(event);
    const context = { event, engine: this.engine };
    const own = [...this.items]
      .reverse()
      .find((i) => i.chords.some((c) => chords.includes(c)) && (!i.when || i.when(context)));
    const id = own ? undefined : this.match(event);
    const hit = own ?? (id === undefined ? undefined : this.runs.get(id));
    if (!hit || (!own && (hit as { when?: () => boolean }).when?.() === false)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void (hit.run as (c: typeof context) => unknown)(context);
  }
}
