import type { SceneEngine } from '../engine';
import { EngineError } from '../../core/errors';
/** Lines across the picture to line things up with, from 0 to 1 across the frame, so they keep their place when its size changes. */
export interface GuideLines {
  /** Up and down lines, from the left. */
  x: number[];
  /** Lines across, from the top. */
  y: number[];
}
/** Each sequence has its own. Footage in the source viewer shares one set. */
export type GuideViewer = 'record' | 'source';
const KEY: Record<GuideViewer, string> = { record: 'nle/guides', source: 'nle/source-guides' };
const clean = (v: unknown): number[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v
            .filter((n): n is number => typeof n === 'number' && n >= 0 && n <= 1)
            .map((n) => Math.round(n * 1e6) / 1e6),
        ),
      ].slice(0, 100)
    : [];
/** Guides are part of the project: saved, shared and undone with it. Exports never show them. */
export class Guides {
  constructor(private readonly engine: SceneEngine) {}
  private home(v: GuideViewer): number | null {
    return v === 'record' ? this.engine.scene.getCurrentPage() : this.engine.scene.get();
  }

  get(viewer: GuideViewer = 'record'): GuideLines {
    const id = this.home(viewer);
    const s = id === null ? undefined : this.engine.store.get(id).meta[KEY[viewer]];
    if (!s) {
      return { x: [], y: [] };
    }
    try {
      const g = JSON.parse(s) as Partial<GuideLines>;
      return { x: clean(g.x), y: clean(g.y) };
    } catch {
      return { x: [], y: [] };
    }
  }

  set(lines: Partial<GuideLines>, viewer: GuideViewer = 'record'): void {
    const id = this.home(viewer);
    if (id === null) {
      throw new EngineError('There is no project open');
    }
    for (const n of [...(lines.x ?? []), ...(lines.y ?? [])]) {
      if (!(n >= 0 && n <= 1)) {
        throw new EngineError('A guide goes from 0 to 1 across the frame');
      }
    }
    const next = { ...this.get(viewer), ...lines };
    const g = { x: clean(next.x), y: clean(next.y) };
    const { [KEY[viewer]]: _, ...meta } = this.engine.store.get(id).meta;
    this.engine.store.patch(id, {
      meta: g.x.length + g.y.length ? { ...meta, [KEY[viewer]]: JSON.stringify(g) } : meta,
    });
  }

  clear(viewer: GuideViewer = 'record'): void {
    this.set({ x: [], y: [] }, viewer);
  }
}
