/** Which files a project uses and what is known about each: enough for another editor to find them, and for this one to find them again. */
import type { SceneEngine } from '../engine';
import type { Block, DesignBlockId } from '../document/types';
import type { MediaDetails } from '../runtime';
import { cleanName } from './model';
import { baseName } from './otio';
import { type Rate, rateOf } from './time';

type Id = DesignBlockId;
export interface MediaRecord {
  /** The original file name. */
  name: string;
  size?: number;
  kind?: 'video' | 'image' | 'audio';
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  channels?: number;
  sampleRate?: number;
  /** Timecode of the first frame, in seconds. */
  start?: number;
  reel?: string;
  /** A start that was made up because no one had said, corrected when the file turns up. */
  assumed?: number;
  videoCodec?: string;
  audioCodec?: string;
  /** When it joined the project, in milliseconds since 1970. */
  added?: number;
  /** Where the source viewer is parked in it, and its in and out there. */
  at?: number;
  in?: number | null;
  out?: number | null;
  /** Already looked inside. */
  read?: boolean;
}
export interface MediaEntry extends MediaRecord {
  uri: string;
  kind: 'video' | 'image' | 'audio';
  clips: Id[];
  offline: boolean;
}
const HOLDERS = [
  ['fill/video/fileURI', 'video'],
  ['audio/fileURI', 'audio'],
  ['fill/image/imageFileURI', 'image'],
] as const;
export const OFFLINE = 'offline:';
const EXT: Record<string, string> = { video: 'mp4', image: 'png', audio: 'wav' };
/** Accents can be stored two ways, and exports replace letters some systems refuse. */
const plain = (n: string): string => cleanName(n).normalize('NFC').toLowerCase();
const stem = (n: string): string => plain(n).replace(/\.\w{2,5}$/, '');

export class MediaBook {
  /** Files seen in this session, for when a scene hasn't been told about them. */
  private readonly seen = new Map<string, MediaRecord>();
  private readonly dead = new Set<string>();
  /** Told when a file takes another's place. `shift` is how much later the same moment is in it. */
  moved?: (from: string, to: string, shift: number) => void;
  constructor(
    private readonly engine: SceneEngine,
    private readonly owner: (part: Id) => Id,
  ) {}

  private get b() {
    return this.engine.block;
  }

  private era = 0;
  /** Another project is about to open: what is still being read belongs to the old one. */
  forget(): void {
    this.era++;
    this.seen.clear();
    this.dead.clear();
  }

  /** Remember something about a file. It is saved with the project and isn't a step to undo. */
  note(uri: string, about: Partial<MediaRecord>): MediaRecord {
    const old = this.record(uri);
    const next = {
      ...old,
      ...Object.fromEntries(Object.entries(about).filter(([, v]) => v !== undefined)),
    } as MediaRecord;
    if (about.start !== undefined && about.assumed === undefined) {
      delete next.assumed;
    }
    this.seen.set(uri, next);
    const scene = this.engine.scene.get();
    if (scene !== null) {
      this.engine.store.absorb({
        blocks: { [scene]: { maps: { meta: { [`media:${uri}`]: JSON.stringify(next) } } } },
      });
    }
    return next;
  }

  record(uri: string): MediaRecord {
    const scene = this.engine.scene.get();
    const text =
      scene !== null && this.b.hasMetadata(scene, `media:${uri}`)
        ? this.b.getMetadata(scene, `media:${uri}`)
        : null;
    if (text) {
      try {
        return JSON.parse(text);
      } catch {
        /* Written by something else. */
      }
    }
    return this.seen.get(uri) ?? { name: /^(blob|data):/.test(uri) ? '' : baseName(uri) };
  }

  private uses(): readonly { b: Block; uri: string; kind: MediaEntry['kind']; clip: Id }[] {
    return this.engine.store.derived('media', () =>
      this.engine.store.all().flatMap((b) =>
        HOLDERS.flatMap(([key, kind]) => {
          const uri = b.props[key];
          if (typeof uri !== 'string' || !uri) {
            return [];
          }
          const clip = this.owner(b.id);
          return this.attached(clip) ? [{ b, uri, kind, clip }] : [];
        }),
      ),
    );
  }

  /** Every file the timeline uses. */
  list(): MediaEntry[] {
    const out = new Map<string, MediaEntry>();
    for (const { b, uri, kind, clip } of this.uses()) {
      let e = out.get(uri);
      if (!e) {
        const r = this.record(uri);
        const known =
          kind === 'video'
            ? {
                duration: b.props['fill/video/totalDuration'] as number,
                width: b.props['fill/video/width'] as number,
                height: b.props['fill/video/height'] as number,
              }
            : kind === 'audio'
              ? { duration: b.props['audio/totalDuration'] as number }
              : {};
        const given = Object.fromEntries(Object.entries(known).filter(([, v]) => v));
        out.set(
          uri,
          (e = {
            ...given,
            ...r,
            kind,
            uri,
            clips: [],
            offline: this.offline(uri),
            name: r.name || `${this.b.getName(clip).replace(/\.\w{2,5}$/, '') || kind}.${EXT[kind]}`,
          }),
        );
      } else if (kind !== 'audio') {
        e.kind = kind;
      }
      e.clips.push(clip);
    }
    return [...out.values()];
  }

  private attached(id: Id): boolean {
    for (let at: Id | null = id; at !== null; at = this.b.getParent(at)) {
      if (this.b.getType(at).endsWith('/scene')) {
        return true;
      }
    }
    return false;
  }

  offline(uri: string): boolean {
    return uri.startsWith(OFFLINE) || this.dead.has(uri);
  }

  /** Look inside a file once for what the project doesn't know yet. */
  async read(
    uri: string,
    kind: 'video' | 'image' | 'audio',
    from?: Blob,
    again = false,
  ): Promise<MediaRecord> {
    const { era } = this;
    const r = this.record(uri);
    if (uri.startsWith(OFFLINE) || (r.read && !from && !again)) {
      return r;
    }
    try {
      const d: MediaDetails =
        kind === 'image'
          ? await this.engine.runtime.imageSize(uri)
          : await this.engine.runtime.describe(uri, from);
      // Another project may have opened meanwhile. It doesn't want to know.
      if (era !== this.era) {
        return r;
      }
      this.dead.delete(uri);
      const { hasAudio: _, start, reel, size, ...rest } = d;
      return this.note(uri, {
        ...rest,
        ...(size && !r.size ? { size } : {}),
        kind,
        ...(r.start === undefined || r.assumed !== undefined ? { start } : {}),
        ...(r.reel ? {} : { reel }),
        read: true,
      });
    } catch {
      if (era !== this.era) {
        return r;
      }
      if (typeof document !== 'undefined') {
        this.dead.add(uri);
        this.engine.store.emit('state');
      }
      return r;
    }
  }

  /** Read every file in use. Those that can't be reached count as offline. */
  async check(): Promise<MediaEntry[]> {
    await Promise.all(this.list().map((e) => (e.offline ? null : this.read(e.uri, e.kind))));
    return this.list();
  }

  rate(r: MediaRecord): Rate | undefined {
    return r.fps ? rateOf(r.fps) : undefined;
  }

  /** The known file that best answers to a name. Same name first, then same name with another ending. */
  match(
    want: { name: string; duration?: number; size?: number; reel?: string; start?: number },
    among: { uri: string; name: string; duration?: number; size?: number; reel?: string; start?: number }[],
  ): string | null {
    const near = (a?: number, b?: number, by = 1): boolean =>
      a === undefined || b === undefined || Math.abs(a - b) <= by;
    const score = (f: (typeof among)[number]): number =>
      (want.size && f.size === want.size ? 8 : 0) +
      (want.reel && f.reel?.toLowerCase() === want.reel.toLowerCase() ? 4 : 0) +
      (want.start !== undefined && f.start !== undefined && near(want.start, f.start, 0.05) ? 4 : 0) +
      (want.duration && f.duration && near(want.duration, f.duration) ? 2 : 0);
    const named = among.filter((f) => plain(f.name) === plain(want.name));
    const hits = named.length
      ? named
      : among.filter((f) => stem(f.name) === stem(want.name) && near(want.duration, f.duration));
    // A camera reuses names, so when the lengths say otherwise it is a different file.
    const fit = hits.filter((f) => near(want.duration, f.duration, 1.5));
    return [...fit].sort((a, b) => score(b) - score(a))[0]?.uri ?? null;
  }

  /** Point every clip that uses a file at another one, keeping the same moments on screen. Returns what to look at. */
  async relink(from: string, to: string, about: Partial<MediaRecord> = {}): Promise<string[]> {
    const old = this.list().find((e) => e.uri === from);
    const notes: string[] = [];
    if (!old) {
      return notes;
    }
    if (Object.keys(about).length) {
      this.note(to, about);
    }
    const fresh = await this.read(to, old.kind);
    const { store } = this.engine;
    const shift = old.assumed !== undefined && fresh.start !== undefined ? old.assumed - fresh.start : 0;
    let short = false;
    for (const b of [...store.all()]) {
      for (const [key, kind] of HOLDERS) {
        if (b.props[key] !== from) {
          continue;
        }
        store.setProp(b.id, key, to);
        const total = fresh.duration;
        const clip = this.owner(b.id);
        if (kind !== 'image' && total) {
          store.setProp(b.id, kind === 'audio' ? 'audio/totalDuration' : 'fill/video/totalDuration', total);
          const trim = (b.props['playback/trimOffset'] as number | undefined) ?? 0;
          const use = this.engine.runtime.evaluator.remap(b.id).at(this.b.getDuration(clip));
          const moved = Math.max(0, trim + shift);
          if (shift && moved + Math.min(use, 0.1) <= total + 0.05) {
            store.setProp(b.id, 'playback/trimOffset', moved);
          }
          if ((shift ? moved : trim) + use > total + 0.1) {
            short = true;
          }
        }
        if (kind === 'video' && fresh.width) {
          store.setProp(b.id, 'fill/video/width', fresh.width);
          store.setProp(b.id, 'fill/video/height', fresh.height!);
        }
        if (kind !== 'audio' && fresh.width && !old.width) {
          this.fit(clip, fresh.width, fresh.height!);
        }
      }
    }
    this.moved?.(from, to, shift);
    if (short) {
      notes.push(`${fresh.name || old.name} is shorter than the part of it that is used`);
    }
    if (
      old.start !== undefined &&
      old.assumed === undefined &&
      fresh.start !== undefined &&
      Math.abs(old.start - fresh.start) > 0.05
    ) {
      notes.push(`${fresh.name || old.name} starts at a different timecode than the file it replaces`);
    }
    return notes;
  }

  /** A clip whose file had no known size filled the frame; give it the real shape. */
  private fit(clip: Id, width: number, height: number): void {
    const w = this.b.getWidth(clip);
    const h = this.b.getHeight(clip);
    const k = Math.min(w / width, h / height);
    const nw = width * k;
    const nh = height * k;
    if (Math.abs(nw - w) < 0.5 && Math.abs(nh - h) < 0.5) {
      return;
    }
    this.b.setSize(clip, nw, nh);
    this.b.setPosition(
      clip,
      this.b.getPositionX(clip) + (w - nw) / 2,
      this.b.getPositionY(clip) + (h - nh) / 2,
    );
  }
}
