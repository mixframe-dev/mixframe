import { glob, text } from './user-interface';
import type { Predicate } from '../sdk';
import type { CreativeEngine } from '../../engine/creative-engine';

/** Switches for parts of the interface. The most recent matching rule wins; parts are on unless switched off. */
export class FeatureAPI {
  private rules: { match: RegExp; id: string; predicate: Predicate }[] = [];
  constructor(
    private readonly engine: CreativeEngine,
    private readonly invalidate: () => void,
  ) {}

  set(id: string, predicate: Predicate): void {
    this.rules.push({ match: glob(id), id, predicate });
    this.invalidate();
  }

  enable(ids: string | string[], predicate: Predicate = true): void {
    for (const id of text(ids)) {
      this.set(id, predicate);
    }
  }

  disable(ids: string | string[]): void {
    for (const id of text(ids)) {
      this.set(id, false);
    }
  }

  private evaluate(id: string, from: number): boolean {
    for (let i = from; i >= 0; i--) {
      const r = this.rules[i]!;
      if (r.match.test(id)) {
        return typeof r.predicate === 'function'
          ? r.predicate({
              engine: this.engine,
              isPreviousEnable: () => this.evaluate(id, i - 1),
              defaultPredicate: () => true,
            })
          : r.predicate;
      }
    }
    return true;
  }

  isEnabled(id: string, _context?: unknown): boolean {
    return this.evaluate(id, this.rules.length - 1);
  }

  get(id: string): Predicate[] | undefined {
    const r = this.rules.filter((x) => x.match.test(id));
    return r.length ? r.map((x) => x.predicate) : undefined;
  }

  has(id: string): boolean {
    return this.rules.some((r) => r.match.test(id));
  }

  list(options: { matcher?: string } = {}): string[] {
    const m = glob(options.matcher ?? '*');
    return [...new Set(this.rules.map((r) => r.id))].filter((k) => m.test(k));
  }
}
