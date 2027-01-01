/** Values with names. Text shows them as {{name}}; colors, numbers, pictures and fonts are linked to properties. */
import type { BlockAPI } from '../api/block';
import { EngineError } from '../../core/errors';
import { variablePattern } from '../text/rich-text';
import { definitionOf } from './schema';
import type { Store } from './store';
import type { Color, DesignBlockId, PropertyValue, Typeface, Variable } from './types';

type Id = DesignBlockId;
export type VariableType = 'String' | 'Color' | 'Number' | 'Image' | 'Typeface';
/** Which set of values to read or write. Without one, the scene's own values. */
export interface VariableOptions {
  set?: string | null;
}
export interface VariableUse {
  key: string;
  block: Id;
  /** Missing for a {{key}} inside a text. */
  property?: string;
}
interface Sets {
  active: string | null;
  base: Record<string, Variable> | null;
  sets: { id: string; name: string; values: Record<string, Variable> }[];
}
const SETS = 'nle/valueSets';
const BIND = 'bind:';
export const typeOfVariable = (v: Variable): VariableType => (typeof v === 'string' ? 'String' : v.type);
const plain = (v: Variable): PropertyValue => (typeof v === 'string' ? v : v.value);

export class VariableAPI {
  constructor(
    private readonly store: Store,
    private readonly block: BlockAPI,
  ) {}

  private get all(): Record<string, Variable> {
    return this.store.state.variables;
  }

  private bad(key: string): never {
    throw new EngineError(`Unknown variable "${key}"`);
  }

  // --- values ---
  private put(key: string, v: Variable, o: VariableOptions = {}): void {
    if (!key.trim() || /[{}]/.test(key)) {
      throw new EngineError('A variable needs a name without { or }');
    }
    const old = this.all[key];
    const s = this.sets();
    if (
      old !== undefined &&
      typeOfVariable(old) !== typeOfVariable(v) &&
      this.findAllUses().some((u) => u.key === key && u.property)
    ) {
      throw new EngineError(`"${key}" is a ${typeOfVariable(old)} variable, and something uses it as one`);
    }
    if (o.set) {
      const set = this.set(s, o.set);
      set.values = { ...set.values, [key]: v };
      this.write(s);
      if (s.active === set.id) {
        this.show(s);
      }
      return;
    }
    if (s.active !== null) {
      s.base = { ...s.base, [key]: v };
      this.write(s);
      this.show(s);
      return;
    }
    this.store.patchState({ variables: { ...this.all, [key]: v } });
    this.spread([key]);
  }

  private read(key: string, type: VariableType, o: VariableOptions = {}): PropertyValue {
    const v = this.layer(o)[key];
    if (v === undefined) {
      this.bad(key);
    }
    if (typeOfVariable(v) !== type) {
      throw new EngineError(`"${key}" is a ${typeOfVariable(v)} variable, not a ${type}`);
    }
    return structuredClone(plain(v));
  }

  private layer(o: VariableOptions): Readonly<Record<string, Variable>> {
    const s = this.sets();
    return o.set ? this.set(s, o.set).values : o.set === null && s.active !== null ? s.base! : this.all;
  }

  /** The names of text variables. `findAllKeys` has every kind. */
  findAll(): string[] {
    return this.findAllOfType('String');
  }

  findAllOfType(type: VariableType): string[] {
    return Object.entries(this.all)
      .filter(([, v]) => typeOfVariable(v) === type)
      .map(([k]) => k);
  }

  findAllKeys(): string[] {
    return Object.keys(this.all);
  }

  has(key: string, o: VariableOptions = {}): boolean {
    return key in this.layer(o);
  }

  getType(key: string, o: VariableOptions = {}): VariableType {
    const v = this.layer(o)[key];
    return v === undefined ? this.bad(key) : typeOfVariable(v);
  }

  setString(key: string, value: string, o?: VariableOptions): void {
    this.put(key, String(value), o);
  }

  getString(key: string, o?: VariableOptions): string {
    return this.read(key, 'String', o) as string;
  }

  setColor(key: string, value: Color, o?: VariableOptions): void {
    if (![value?.r, value?.g, value?.b].every(Number.isFinite)) {
      throw new EngineError('A color is { r, g, b, a } from 0 to 1');
    }
    this.put(key, { type: 'Color', value: { r: value.r, g: value.g, b: value.b, a: value.a ?? 1 } }, o);
  }

  getColor(key: string, o?: VariableOptions): Color {
    return this.read(key, 'Color', o) as Color;
  }

  setNumber(key: string, value: number, o?: VariableOptions): void {
    if (!Number.isFinite(value)) {
      throw new EngineError('A number variable needs a finite number');
    }
    this.put(key, { type: 'Number', value }, o);
  }

  getNumber(key: string, o?: VariableOptions): number {
    return this.read(key, 'Number', o) as number;
  }

  /** The address of a picture, or of a video for what is linked to one. */
  setImage(key: string, uri: string, o?: VariableOptions): void {
    this.put(key, { type: 'Image', value: uri }, o);
  }

  getImage(key: string, o?: VariableOptions): string {
    return this.read(key, 'Image', o) as string;
  }

  setTypeface(key: string, value: Typeface, o?: VariableOptions): void {
    this.put(key, { type: 'Typeface', value: structuredClone(value) }, o);
  }

  getTypeface(key: string, o?: VariableOptions): Typeface {
    return this.read(key, 'Typeface', o) as Typeface;
  }

  /** Any kind, from a plain value: how forms and data files set them. A number for a text variable becomes text. */
  setAny(key: string, value: unknown, o?: VariableOptions): void {
    const type = this.has(key)
      ? this.getType(key)
      : value && typeof value === 'object'
        ? 'fonts' in value
          ? 'Typeface'
          : 'Color'
        : typeof value === 'number'
          ? 'Number'
          : 'String';
    switch (type) {
      case 'Color':
        this.setColor(key, typeof value === 'string' ? parseColor(value) : (value as Color), o);
        break;
      case 'Number': {
        const n = typeof value === 'string' ? Number(value.trim().replace(',', '.')) : Number(value);
        if (value === '' || !Number.isFinite(n)) {
          throw new EngineError(`"${key}" needs a number, not "${String(value)}"`);
        }
        this.setNumber(key, n, o);
        break;
      }
      case 'Image':
        this.setImage(key, String(value ?? ''), o);
        break;
      case 'Typeface':
        this.setTypeface(
          key,
          typeof value === 'string' ? { name: value, fonts: [] } : (value as Typeface),
          o,
        );
        break;
      default:
        this.setString(key, value === null || value === undefined ? '' : String(value), o);
    }
  }

  remove(key: string, o: VariableOptions = {}): void {
    const s = this.sets();
    const without = <T>(m: Record<string, T>): Record<string, T> => {
      const { [key]: _, ...rest } = m;
      return rest;
    };
    if (o.set) {
      const set = this.set(s, o.set);
      set.values = without(set.values);
      this.write(s);
      if (s.active === set.id) {
        this.show(s);
      }
      return;
    }
    this.detachUses(key, { textTokens: false });
    if (s.sets.length) {
      for (const x of s.sets) {
        x.values = without(x.values);
      }
      if (s.base) {
        s.base = without(s.base);
      }
      this.write(s);
    }
    this.store.patchState({ variables: without(this.all) });
  }

  // --- links ---
  /** Follow a variable. Goes through `block.setVariableBinding`. @internal */
  bind(id: Id, property: string, key: string): void {
    const [target, prop] = this.block.resolve(id, property);
    const v = this.all[key];
    const d = definitionOf(this.store.get(target).type, prop);
    if (v === undefined) {
      this.bad(key);
    }
    if (!d) {
      throw new EngineError(`"${property}" is not a property of ${this.store.get(target).type}`);
    }
    const wants = bindable(prop, d.type);
    if (wants !== typeOfVariable(v)) {
      throw new EngineError(
        wants
          ? `"${property}" follows ${wants} variables; "${key}" is a ${typeOfVariable(v)}`
          : `"${property}" can't follow a variable`,
      );
    }
    this.store.patch(target, { meta: { ...this.store.get(target).meta, [BIND + prop]: key } });
    this.spread([key]);
  }

  /** Which variable a property follows. @internal */
  bound(id: Id, property: string): string | null {
    const [t, p] = this.block.resolve(id, property);
    return this.store.get(t).meta[BIND + p] ?? null;
  }

  /** @internal */
  unbind(id: Id, property: string): void {
    const [t, p] = this.block.resolve(id, property);
    const { [BIND + p]: _, ...meta } = this.store.get(t).meta;
    this.store.patch(t, { meta });
  }

  /** Bring linked properties up to date. */
  /** @internal */
  spread(keys: readonly string[]): void {
    const wanted = new Set(keys);
    for (const b of this.store.all()) {
      for (const [m, key] of Object.entries(b.meta)) {
        if (!m.startsWith(BIND) || !wanted.has(key)) {
          continue;
        }
        const v = this.all[key];
        const prop = m.slice(BIND.length);
        if (v === undefined) {
          continue;
        }
        if (this.store.get(b.id).keyframes[prop]) {
          const { [prop]: _, ...keyframes } = this.store.get(b.id).keyframes;
          this.store.patch(b.id, { keyframes });
        }
        const value = plain(v);
        const old = this.store.get(b.id).props[prop];
        this.store.setProp(b.id, prop, value);
        // Another picture has another shape, so its crop starts over.
        if (typeOfVariable(v) === 'Image' && old !== value) {
          this.block.mediaChanged(b.id);
        }
      }
    }
  }

  findAllUses(o: { key?: string } = {}): VariableUse[] {
    const out: VariableUse[] = [];
    for (const b of this.store.all()) {
      for (const [m, key] of Object.entries(b.meta)) {
        if (m.startsWith(BIND)) {
          out.push({ key, block: b.id, property: m.slice(BIND.length) });
        }
      }
      const t = b.props['text/text'];
      if (typeof t === 'string') {
        for (const m of t.matchAll(variablePattern)) {
          if (!out.some((u) => u.block === b.id && u.key === m[1] && !u.property)) {
            out.push({ key: m[1]!, block: b.id });
          }
        }
      }
    }
    return o.key === undefined ? out : out.filter((u) => u.key === o.key);
  }

  private retoken(key: string, to: (match: string) => string): void {
    for (const u of this.findAllUses({ key })) {
      if (!u.property) {
        const t = this.block.getString(u.block, 'text/text');
        for (const m of [...t.matchAll(variablePattern)].reverse()) {
          if (m[1] === key) {
            this.block.replaceText(u.block, to(m[0]), m.index, m.index + m[0].length);
          }
        }
      }
    }
  }

  private relink(from: string, to: string): void {
    for (const b of this.store.all()) {
      if (Object.entries(b.meta).some(([m, k]) => m.startsWith(BIND) && k === from)) {
        this.store.patch(b.id, {
          meta: Object.fromEntries(
            Object.entries(b.meta).map(([m, k]) => [m, m.startsWith(BIND) && k === from ? to : k]),
          ),
        });
      }
    }
    this.retoken(from, () => `{{${to}}}`);
  }

  rename(from: string, to: string): void {
    if (!this.has(from)) {
      this.bad(from);
    }
    if (from === to) {
      return;
    }
    if (!to.trim() || /[{}]/.test(to)) {
      throw new EngineError('A variable needs a name without { or }');
    }
    if (this.has(to)) {
      throw new EngineError(`There is already a variable called "${to}"`);
    }
    const swap = <T>(m: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(m).map(([k, v]) => [k === from ? to : k, v]));
    const s = this.sets();
    this.store.patchState({ variables: swap(this.all) });
    if (s.sets.length) {
      for (const x of s.sets) {
        x.values = swap(x.values);
      }
      if (s.base) {
        s.base = swap(s.base);
      }
      this.write(s);
    }
    this.relink(from, to);
  }

  moveUses(from: string, to: string): void {
    if (!this.has(to)) {
      this.bad(to);
    }
    if (this.has(from) && this.getType(from) !== this.getType(to)) {
      throw new EngineError('Both variables must be of the same kind');
    }
    this.relink(from, to);
    this.spread([to]);
  }

  /** Keep what shows now, without the link. */
  detachUses(key: string, o: { textTokens?: boolean } = {}): void {
    for (const u of this.findAllUses({ key })) {
      if (u.property) {
        const { [BIND + u.property]: _, ...meta } = this.store.get(u.block).meta;
        this.store.patch(u.block, { meta });
      }
    }
    const v = this.all[key];
    if (o.textTokens !== false && v !== undefined) {
      this.retoken(key, () => shown(v));
    }
  }

  // --- sets of values ---
  private sets(): Sets {
    const s = this.store.state.scene;
    const raw = s === null ? undefined : this.store.get(s).meta[SETS];
    return raw ? (JSON.parse(raw) as Sets) : { active: null, base: null, sets: [] };
  }

  private write(s: Sets): void {
    const id = this.store.state.scene;
    if (id === null) {
      throw new EngineError('There is no scene');
    }
    this.store.patch(id, { meta: { ...this.store.get(id).meta, [SETS]: JSON.stringify(s) } });
  }

  private set(s: Sets, id: string): Sets['sets'][0] {
    const x = s.sets.find((y) => y.id === id);
    if (!x) {
      throw new EngineError(`There is no value set "${id}"`);
    }
    return x;
  }

  private show(s: Sets): void {
    const next = { ...s.base, ...(s.active === null ? {} : this.set(s, s.active).values) };
    this.store.patchState({ variables: next });
    this.spread(Object.keys(next));
  }

  /** Other values for the same variables, such as one set per language or customer. Returns its id. */
  createValueSet(name: string): string {
    const s = this.sets();
    const id = globalThis.crypto.randomUUID();
    s.sets.push({ id, name, values: {} });
    this.write(s);
    return id;
  }

  destroyValueSet(set: string): void {
    if (this.getActiveValueSet() === set) {
      this.setActiveValueSet(null);
    }
    const s = this.sets();
    this.set(s, set);
    s.sets = s.sets.filter((x) => x.id !== set);
    this.write(s);
  }

  setValueSetName(set: string, name: string): void {
    const s = this.sets();
    this.set(s, set).name = name;
    this.write(s);
  }

  getValueSetName(set: string): string {
    return this.set(this.sets(), set).name;
  }

  findAllValueSets(): string[] {
    return this.sets().sets.map((s) => s.id);
  }

  findValueSetByName(name: string): string | null {
    return this.sets().sets.find((s) => s.name === name)?.id ?? null;
  }

  /** Show one set's values. Variables it doesn't have keep the scene's own; `null` goes back to those alone. */
  setActiveValueSet(set: string | null): void {
    const s = this.sets();
    if (set !== null) {
      this.set(s, set);
    }
    if (s.active === set) {
      return;
    }
    s.base ??= { ...this.all };
    s.active = set;
    this.show(s);
    if (set === null) {
      s.base = null;
    }
    this.write(s);
  }

  getActiveValueSet(): string | null {
    return this.sets().active;
  }
}
/** The kind of variable a property can follow. */
export function bindable(property: string, type: string): VariableType | null {
  if (type === 'Color') {
    return 'Color';
  }
  if (type === 'Float' || type === 'Double' || type === 'Int') {
    return 'Number';
  }
  if (property === 'text/typeface') {
    return 'Typeface';
  }
  if (/imageFileURI$|video\/fileURI$|audio\/fileURI$/.test(property)) {
    return 'Image';
  }
  return null;
}
/** A variable inside a text. */
export function shown(v: Variable): string {
  if (typeof v === 'string') {
    return v;
  }
  if (v.type === 'Number') {
    return String(Math.round(v.value * 1e6) / 1e6);
  }
  return v.type === 'Typeface' ? v.value.name : v.type === 'Image' ? v.value : hexOf(v.value);
}
const hexOf = (c: Color): string =>
  `#${[c.r, c.g, c.b]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
/** "#ff8800", "#f80" or "rgb(255, 136, 0)". */
export function parseColor(s: string): Color {
  const t = s.trim();
  const h = /^#?([0-9a-f]{3,8})$/i.exec(t)?.[1];
  const n = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(t);
  if (n) {
    return {
      r: Number(n[1]) / 255,
      g: Number(n[2]) / 255,
      b: Number(n[3]) / 255,
      a: n[4] === undefined ? 1 : Number(n[4]),
    };
  }
  const full = h && (h.length === 3 || h.length === 4) ? [...h].map((c) => c + c).join('') : h;
  if (!full || (full.length !== 6 && full.length !== 8)) {
    throw new EngineError(`"${s}" is not a color. Use one like #ff8800`);
  }
  const at = (i: number): number => parseInt(full.slice(i, i + 2), 16) / 255;
  return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? at(6) : 1 };
}
