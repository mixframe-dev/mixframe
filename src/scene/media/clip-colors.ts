import type { SceneEngine } from '../engine';
import { EngineError } from '../../core/errors';
/** What a clip can be, as far as its color goes. `group` is nests, groups and adjustment layers. */
export const CLIP_KINDS = ['video', 'image', 'text', 'shape', 'audio', 'group'] as const;
export type ClipKind = (typeof CLIP_KINDS)[number];
export type ClipColors = Partial<Record<ClipKind, string>>;
const KEY = 'nle/clip-colors';
/** Nothing that could load something, since projects come from anywhere. */
const isColor = (v: unknown): boolean =>
  typeof v === 'string' && /^[#a-z0-9(),.%/ -]+$/i.test(v) && !/url|image|\/\//i.test(v);
/** The colors a project gives its clips. Kinds left out follow the theme. Saved with the project, and undone like any other change. */
export class ProjectColors {
  constructor(private readonly engine: SceneEngine) {}
  get(): ClipColors {
    const { scene, block } = this.engine;
    const s = scene.get();
    if (s === null || !block.hasMetadata(s, KEY)) {
      return {};
    }
    try {
      return Object.fromEntries(
        Object.entries(JSON.parse(block.getMetadata(s, KEY)) as ClipColors).filter(
          ([k, v]) => (CLIP_KINDS as readonly string[]).includes(k) && isColor(v),
        ),
      );
    } catch {
      return {};
    }
  }

  /** Change some; null gives a kind back to the theme. */
  set(colors: { [K in ClipKind]?: string | null }): void {
    const { scene, block } = this.engine;
    const s = scene.get();
    if (s === null) {
      throw new EngineError('There is no project open');
    }
    const next: ClipColors = { ...this.get() };
    for (const [k, v] of Object.entries(colors) as [ClipKind, string | null][]) {
      if (!CLIP_KINDS.includes(k)) {
        throw new EngineError(`There is no kind of clip "${k}". Use ${CLIP_KINDS.join(', ')}`);
      }
      if (v === null) {
        delete next[k];
      } else if (isColor(v)) {
        next[k] = v;
      } else {
        throw new EngineError(`"${v}" is not a color`);
      }
    }
    if (Object.keys(next).length) {
      block.setMetadata(s, KEY, JSON.stringify(next));
    } else if (block.hasMetadata(s, KEY)) {
      block.removeMetadata(s, KEY);
    }
  }

  reset(): void {
    this.set(Object.fromEntries(CLIP_KINDS.map((k) => [k, null])));
  }
}
