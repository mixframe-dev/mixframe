import { glob, text } from './user-interface';
import type { Unsubscribe } from '../../scene/document/types';
import { ref, reactive } from 'vue';

/** Interface strings. The English text is the key, so a missing translation still reads well. */
export class InternationalizationAPI {
  private locale = ref('en');
  private table = reactive<Record<string, Record<string, string>>>({ en: {} });
  private listeners = new Set<(l: string) => void>();
  /** Words of the product, for texts without a translation. */
  constructor(private readonly phrase: (text: string) => string = (text) => text) {}

  getLocale(): string {
    return this.locale.value;
  }

  setLocale(l: string): void {
    this.locale.value = l;
    for (const fn of this.listeners) {
      fn(l);
    }
  }

  onLocaleChange(fn: (l: string) => void): Unsubscribe {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  listLocales(options: { matcher?: string } = {}): string[] {
    const m = glob(options.matcher ?? '*');
    return Object.keys(this.table).filter((k) => m.test(k));
  }

  setTranslations(definition: Record<string, Record<string, unknown>>): void {
    for (const [l, d] of Object.entries(definition)) {
      this.table[l] = { ...this.table[l], ...flatten(d) };
    }
  }

  getTranslations(locales = Object.keys(this.table)): Record<string, Record<string, string>> {
    return Object.fromEntries(locales.map((l) => [l, { ...this.table[l] }]));
  }

  translate(key: string | string[], options: Record<string, unknown> = {}): string {
    const keys = text(key);
    for (const l of [this.locale.value, 'en']) {
      for (const k of keys) {
        const v = this.table[l]?.[k];
        if (v !== undefined) {
          return fill(v, options);
        }
      }
    }
    return fill(this.phrase(keys[keys.length - 1] ?? ''), options);
  }
}

export const fill = (s: string, o: Record<string, unknown>): string =>
  s.replace(/\{\{?(\w+)\}?\}/g, (all, k: string) => (k in o ? String(o[k]) : all));

const flatten = (o: Record<string, unknown>, prefix = ''): Record<string, string> =>
  Object.assign(
    {},
    ...Object.entries(o).map(([k, v]) =>
      v !== null && typeof v === 'object'
        ? flatten(v as Record<string, unknown>, `${prefix}${k}.`)
        : { [prefix + k]: String(v) },
    ),
  );
