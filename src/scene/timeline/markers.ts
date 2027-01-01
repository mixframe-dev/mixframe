/** Markers on the open sequence and on footage. A footage marker belongs to the file, so it shows on every clip that uses that moment. */
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import type { DesignBlockId, SceneMarker } from '../document/types';

type Id = DesignBlockId;
/** The colors markers come in, by the names other editors use. */
export const MARKER_COLORS = {
  yellow: '#ffd166',
  green: '#5fd38d',
  red: '#ff6b6b',
  purple: '#b18cff',
  orange: '#ff9f5a',
  white: '#f2f3f5',
  blue: '#6f9dff',
  cyan: '#5fd6e0',
} as const;
export type MarkerColor = keyof typeof MARKER_COLORS;
/** A name is looked up; anything else is taken as a CSS color. */
export const colorOfMarker = (m: Pick<SceneMarker, 'color'>): string =>
  m.color ? ((MARKER_COLORS as Record<string, string>)[m.color] ?? m.color) : MARKER_COLORS.yellow;
export interface ClipMarker {
  /** Its place in the file's list. */
  index: number;
  marker: SceneMarker;
  /** Seconds from the start of the clip. */
  at: number;
  length: number;
}
const KEY = 'markers:';
/** Leaves out what says nothing. */
function clean(m: SceneMarker): SceneMarker {
  if (!Number.isFinite(m.time)) {
    throw new EngineError('A marker needs a time');
  }
  return {
    name: m.name,
    time: Math.max(0, m.time),
    ...(m.duration && m.duration > 0 ? { duration: m.duration } : {}),
    ...(m.color && m.color !== 'yellow' ? { color: m.color } : {}),
    ...(m.note?.trim() ? { note: m.note.trim() } : {}),
  };
}
export class Markers {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  /** Of the open sequence, or of a file when its address is given. In order. */
  list(uri?: string | null): SceneMarker[] {
    if (!uri) {
      return this.engine.scene.getMarkers();
    }
    const { scene, block } = this.engine;
    const s = scene.get();
    if (s === null || !block.hasMetadata(s, KEY + uri)) {
      return [];
    }
    try {
      return JSON.parse(block.getMetadata(s, KEY + uri)) as SceneMarker[];
    } catch {
      return [];
    }
  }

  set(markers: readonly SceneMarker[], uri?: string | null): void {
    const all = markers.map(clean).sort((a, b) => a.time - b.time);
    const { scene, block } = this.engine;
    const s = scene.get();
    if (!uri) {
      scene.setMarkers(all);
      return;
    }
    if (s === null) {
      throw new EngineError('There is no scene');
    }
    if (all.length) {
      block.setMetadata(s, KEY + uri, JSON.stringify(all));
    } else if (block.hasMetadata(s, KEY + uri)) {
      block.removeMetadata(s, KEY + uri);
    }
  }

  /** Returns its place in the list. */
  add(marker: SceneMarker, uri?: string | null): number {
    return this.put(this.list(uri), marker, uri);
  }

  /** Change some of it. Returns its new place, since they are kept in order. */
  update(index: number, change: Partial<SceneMarker>, uri?: string | null): number {
    const all = this.list(uri);
    const old = this.at(all, index);
    return this.put(
      all.filter((_, i) => i !== index),
      { ...old, ...change },
      uri,
    );
  }

  remove(index: number, uri?: string | null): void {
    const all = this.list(uri);
    this.at(all, index);
    this.set(
      all.filter((_, i) => i !== index),
      uri,
    );
  }

  /** The one closest to a time, or -1 when none is within reach. */
  near(time: number, reach: number, uri?: string | null): number {
    let best = -1;
    let d = reach;
    this.list(uri).forEach((m, i) => {
      const off = Math.abs(m.time - time);
      if (off <= d) {
        d = off;
        best = i;
      }
    });
    return best;
  }

  /** Those of its footage that fall inside a clip. */
  onClip(id: Id): ClipMarker[] {
    const uri = this.uriOf(id);
    const {
      block: B,
      runtime: { evaluator: ev },
    } = this.engine;
    if (!uri) {
      return [];
    }
    const all = this.list(uri);
    if (!all.length) {
      return [];
    }
    const media = this.edits.mediaOf(id)!;
    const map = ev.remap(media);
    const trim = B.getTrimOffset(media);
    const length = ev.duration(id);
    return all.flatMap((marker, index) => {
      const back = ev.reversed(media);
      const all = ev.fileLength(media);
      const first = back ? all - marker.time - (marker.duration ?? 0) : marker.time;
      const at = map.inverse(first - trim);
      const end = marker.duration ? Math.min(length, map.inverse(first + marker.duration - trim)) : at;
      return at >= -0.001 && at < length - 0.001
        ? [{ index, marker, at: Math.max(0, at), length: Math.max(0, end - at) }]
        : [];
    });
  }

  /** The file a clip plays, if it plays one. */
  uriOf(id: Id): string | null {
    const { block: B } = this.engine;
    const media = this.edits.mediaOf(id);
    return media === null
      ? null
      : B.getString(media, B.getType(media).endsWith('/audio') ? 'audio/fileURI' : 'fill/video/fileURI') ||
          null;
  }

  /** When a file is replaced by another. */
  carry(from: string, to: string, shift = 0): void {
    const old = this.list(from);
    if (from === to || !old.length) {
      return;
    }
    this.set(
      [
        ...this.list(to),
        ...old.filter((m) => m.time + shift >= 0).map((m) => ({ ...m, time: m.time + shift })),
      ],
      to,
    );
    this.set([], from);
  }

  private at(all: SceneMarker[], index: number): SceneMarker {
    const m = all[index];
    if (!m) {
      throw new EngineError(`There is no marker ${index}`);
    }
    return m;
  }

  private put(rest: SceneMarker[], marker: SceneMarker, uri?: string | null): number {
    const m = clean(marker);
    const all = [...rest, m].sort((a, b) => a.time - b.time);
    this.set(all, uri);
    return all.indexOf(m);
  }
}
