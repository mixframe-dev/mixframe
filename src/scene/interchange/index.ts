/** Timelines in and out: OTIO, Final Cut Pro 7 XML and EDL, with the media they point to. */
import type { SceneEngine } from '../engine';
import type { AssetDefinition } from '../api/asset';
import type { Edits } from '../edits';
import type { DesignBlockId } from '../document/types';
import { guessRate, readEdl, writeEdl } from './edl';
import { MediaBook, type MediaEntry, OFFLINE } from './media';
import { type Cut, type CutFile, type CutNote, endOf, filesOf, Notes, safeNames } from './model';
import { baseName, readOtio, writeOtio } from './otio';
import { placeCut, takeCut } from './place';
import { rateOf } from './time';
import { readXmeml, writeXmeml } from './xmeml';
import { partsOf, trimFile } from './trim';
import { unzip, zip } from '../../core/files/zip';

export type { MediaEntry, MediaRecord } from './media';
export type { CutNote } from './model';
export type TimelineFormat = 'otio' | 'xml' | 'edl';
export const FORMATS: { id: TimelineFormat; label: string }[] = [
  { id: 'otio', label: 'OTIO (Premiere, Resolve)' },
  { id: 'xml', label: 'Final Cut Pro 7 XML (Premiere, Resolve)' },
  { id: 'edl', label: 'EDL (CMX 3600)' },
];
/** What `importTimeline` takes. */
export const TIMELINE_FILES = ['.otio', '.otioz', '.xml', '.edl', '.zip'];
export interface TimelineExport {
  format: TimelineFormat;
  /** Name of the file, without an ending. Default: the project's. */
  name?: string;
  /** Put media beside the timeline, in one zip: `true` for the original files, `'used'` for only the parts on the timeline, copied without encoding. */
  media?: boolean | 'used';
  /** Spare seconds either side of each part, with `media: 'used'`. Default 1. */
  handles?: number;
  /** Where the media sits on the other computer, such as `/Volumes/Raid/Film`, so it opens already linked. */
  folder?: string;
  signal?: AbortSignal;
  progress?(done: number, total: number): void;
}
export interface TimelineImport {
  /** `replace` makes it the timeline; `add` puts it at the playhead as one nested clip. Default: `replace`. */
  mode?: 'replace' | 'add' | 'sequence';
  /** For an EDL, which doesn't say. Default: a guess from its timecodes, noted in the result. */
  frameRate?: number;
  /** Media to look in. */
  files?: File[];
}
export interface ImportResult {
  clips: DesignBlockId[];
  notes: CutNote[];
  /** Files that still have to be located. */
  offline: MediaEntry[];
}

const MEDIA = /\.(mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac|ogg|flac|aiff?|png|jpe?g|gif|webp|svg)$/i;
const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};
const typed = (f: File): File => {
  const t = TYPES[f.name.split('.').pop()!.toLowerCase()];
  return f.type || !t ? f : new File([f], f.name, { type: t, lastModified: f.lastModified });
};

export class Interchange {
  readonly media: MediaBook;
  /** Keep a picked file and say where it is. The editor uses its storage; without one, files live as long as the page. */
  store: (file: File) => Promise<AssetDefinition> = async (file) => ({
    id: file.name,
    meta: { uri: URL.createObjectURL(file) },
  });

  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {
    this.media = new MediaBook(engine, (id) => edits.owner(id));
    this.media.moved = (from, to, shift) => {
      edits.markers.carry(from, to, shift);
      edits.bins.carry(from, to);
      edits.spoken.carry(from, to, shift);
    };
  }

  /** Write the timeline in one format. Text only: see `exportTimeline` for a file, with media if you want it. */
  async write(o: TimelineExport): Promise<{
    files: { name: string; text: string }[];
    notes: CutNote[];
    media: { name: string; uri: string }[];
  }> {
    return this.compose(o);
  }

  private async compose(
    o: TimelineExport,
    prepare?: (cut: Cut, notes: Notes) => Promise<void>,
  ): Promise<{
    files: { name: string; text: string }[];
    notes: CutNote[];
    media: { name: string; uri: string }[];
  }> {
    const notes = new Notes();
    const cut = await takeCut(this.engine, this.edits, this.media, notes);
    if (!cut.tracks.some((t) => t.clips.length)) {
      throw new Error('There is nothing on the timeline that another editor could use');
    }
    cut.name = o.name?.trim() || cut.name;
    await prepare?.(cut, notes);
    const files = filesOf(cut);
    const names = safeNames(files.values());
    const folder = o.folder?.trim().replace(/[\\/]+$/, '');
    const named = (f: CutFile): string => names.get(f.id)!;
    const place = cut.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'Timeline';
    // Copies in the package carry the name they are listed under.
    for (const f of files.values()) {
      f.name = named(f);
    }
    const path = (f: CutFile): string =>
      folder !== undefined && folder !== ''
        ? `${folder}/${named(f)}`
        : o.media
          ? `media/${named(f)}`
          : named(f);
    if (o.format !== 'edl') {
      return {
        files: [
          {
            name: `${place}.${o.format === 'otio' ? 'otio' : 'xml'}`,
            text: o.format === 'otio' ? writeOtio(cut, path, notes) : writeXmeml(cut, path, notes),
          },
        ],
        notes: notes.list,
        media: [...files.values()].map((f) => ({ name: named(f), uri: f.id })),
      };
    }
    // An EDL holds one video track, so there is one for each that has footage. Sound goes with the first.
    const video = cut.tracks.filter((t) => t.kind === 'video' && t.clips.some((c) => c.file && !c.nested));
    const sound = cut.tracks.filter((t) => t.kind === 'audio' && t.clips.length);
    const other = cut.tracks.filter((t) => t.kind === 'video' && !video.includes(t));
    for (const t of other) {
      for (const c of t.clips) {
        notes.add(
          'An EDL only lists files: titles, colors and nested sequences are left out',
          c.name,
          c.start,
        );
      }
    }
    if (!video.length && !sound.length) {
      throw new Error('An EDL only lists files, and there are none on the timeline');
    }
    if (video.length > 1) {
      notes.add(`An EDL holds one video track, so there are ${video.length} files, bottom track first`);
    }
    const list = video.length ? video : [undefined];
    return {
      files: list.map((t, i) => ({
        name: list.length > 1 ? `${place}_V${i + 1}.edl` : `${place}.edl`,
        text: writeEdl(
          list.length > 1 ? { ...cut, name: `${cut.name} V${i + 1}`, markers: i ? [] : cut.markers } : cut,
          t,
          i ? [] : sound,
          path,
          notes,
        ),
      })),
      notes: notes.list,
      media: [...files.values()].map((f) => ({ name: named(f), uri: f.id })),
    };
  }

  /** A file ready to download: the timeline itself, or a zip when there is more than one file or media goes along. */
  async exportTimeline(o: TimelineExport): Promise<{ file: File; notes: CutNote[] }> {
    const cutDown = new Map<string, Blob>();
    const whole = new Map<string, Promise<Blob | null>>();
    const get = (uri: string): Promise<Blob | null> => {
      let b = whole.get(uri);
      if (!b) {
        whole.set(
          uri,
          (b = this.media.offline(uri)
            ? Promise.resolve(null)
            : fetch(new URL(this.engine.editor.getAbsoluteURI(uri), globalThis.location?.href), {
                signal: o.signal,
              }).then(
                (r) => (r.ok ? r.blob() : null),
                () => {
                  o.signal?.throwIfAborted();
                  return null;
                },
              )),
        );
      }
      return b;
    };
    const { files, notes, media } = await this.compose(
      o,
      o.media === 'used'
        ? (cut, n) => this.reduce(cut, Math.max(0, o.handles ?? 1), get, cutDown, n, o)
        : undefined,
    );
    const [first] = files;
    const stem = first!.name.replace(/(_V\d+)?\.\w+$/, '');
    if (!o.media && files.length === 1) {
      return {
        file: new File([first!.text], first!.name, {
          type:
            o.format === 'xml' ? 'application/xml' : o.format === 'otio' ? 'application/json' : 'text/plain',
        }),
        notes,
      };
    }
    const lost: string[] = [];
    const copies: { name: string; data: Blob }[] = [];
    if (o.media) {
      for (const m of media) {
        o.signal?.throwIfAborted();
        const data = cutDown.get(m.uri) ?? (await get(m.uri));
        if (data) {
          copies.push({ name: `media/${m.name}`, data });
        } else {
          lost.push(m.name);
        }
      }
    }
    for (const name of lost) {
      notes.push({ what: `${name} could not be reached, so it isn’t in the package` });
    }
    // The standard layout for an OTIO timeline with its media.
    const bundle = o.format === 'otio' && o.media && !o.folder?.trim();
    const blob = await zip(
      [
        ...(bundle
          ? [
              { name: 'version.txt', data: '1.0.0' },
              { name: 'content.otio', data: first!.text },
            ]
          : files.map((f) => ({ name: f.name, data: f.text }))),
        ...copies,
      ],
      o,
    );
    return {
      file: new File([blob], `${stem}.${bundle ? 'otioz' : 'zip'}`, { type: 'application/zip' }),
      notes,
    };
  }

  /** Swap each file for shorter copies of the parts in use, and point the clips at those. */
  private async reduce(
    cut: Cut,
    handles: number,
    get: (uri: string) => Promise<Blob | null>,
    out: Map<string, Blob>,
    notes: Notes,
    o: TimelineExport,
  ): Promise<void> {
    const parts = partsOf(cut, handles).filter((p) => p.file.kind !== 'image');
    const total = parts.length;
    for (const [i, p] of parts.entries()) {
      o.signal?.throwIfAborted();
      o.progress?.(i, total);
      const { file: f } = p;
      const blob = await get(f.id);
      const several = parts.filter((x) => x.file === f);
      const keep = (why?: string): void => {
        if (why) {
          notes.add(`${f.name} is included whole: ${why}`);
        }
      };
      // Next to nothing to save.
      if (!blob || (several.length === 1 && f.duration && p.to - p.from > f.duration * 0.9)) {
        keep();
        continue;
      }
      const r = await trimFile(
        blob,
        f.name,
        p.from,
        p.to,
        f.rate ? { start: f.start ?? 0, rate: f.rate, reel: f.reel } : null,
        o.signal,
      ).catch((e) => {
        o.signal?.throwIfAborted();
        console.warn(`${f.name} could not be shortened`, e);
        return null;
      });
      if (!r) {
        keep('this kind of file can’t be shortened without encoding it again');
        continue;
      }
      const dot = f.name.lastIndexOf('.');
      const id = `${f.id}#${i}`;
      const short: CutFile = {
        ...f,
        id,
        name:
          several.length > 1
            ? `${f.name.slice(0, dot)}_${several.indexOf(p) + 1}${f.name.slice(dot)}`
            : f.name,
        duration: r.to - r.from,
        start: r.stamped ? (f.start ?? 0) + r.from : 0,
      };
      delete short.uri;
      out.set(id, r.blob);
      for (const c of p.clips) {
        c.file = short;
        c.in = Math.max(0, c.in - r.from);
      }
    }
    o.progress?.(total, total);
  }

  /** Read a timeline file. Its media is matched with what the project has, then with `files`; the rest is left offline. */
  async importTimeline(
    file: File | { name: string; text: string },
    o: TimelineImport = {},
  ): Promise<ImportResult> {
    const notes = new Notes();
    let { name } = file;
    let text: string;
    const extra: { name: string; get(): Promise<File> }[] = (o.files ?? []).map((f) => ({
      name: f.name,
      get: async () => typed(f),
    }));
    if ('text' in file && typeof file.text === 'string') {
      text = file.text;
    } else if (/\.(zip|otioz)$/i.test(name)) {
      const all = (await unzip(file as File)).filter((e) => !/(^|\/)(__MACOSX|\.)/.test(e.name));
      const lines = all.filter((e) => /\.(otio|xml|edl)$/i.test(e.name));
      const main =
        lines.find((e) => /\.otio$/i.test(e.name)) ??
        lines.find((e) => /\.xml$/i.test(e.name)) ??
        lines.sort((a, b) => a.name.localeCompare(b.name))[0];
      if (!main) {
        throw new Error('There is no timeline in this zip');
      }
      if (lines.length > 1) {
        notes.add(`The zip has ${lines.length} timelines. “${baseName(main.name)}” was used`);
      }
      extra.push(
        ...all
          .filter((e) => MEDIA.test(e.name))
          .map((e) => ({
            name: baseName(e.name),
            get: async () => typed(new File([await e.blob()], baseName(e.name))),
          })),
      );
      text = await (await main.blob()).text();
      if (!/^content\./.test(baseName(main.name))) {
        name = baseName(main.name);
      } else {
        name = `${name}.otio`;
      }
    } else {
      text = await (file as File).text();
    }
    text = text.replace(/^\ufeff/, '');
    const { engine, edits } = this;
    const B = engine.block;
    const head = text.trimStart()[0];
    const now = engine.scene.get() === null ? 30 : B.getFloat(engine.scene.get()!, 'scene/frameRate');
    let cut: Cut;
    if (head === '{') {
      cut = readOtio(text, notes);
    } else if (head === '<') {
      cut = readXmeml(text, notes);
    } else if (/^\s*\d+\s+\S+\s+\S+\s+(C|D|W\d+|K)/m.test(text)) {
      const guess = guessRate(text, now);
      cut = readEdl(text, o.frameRate ?? guess.fps, notes);
      if (o.frameRate === undefined) {
        notes.add(
          `An EDL doesn’t record its frame rate. It was read at ${Math.round(cut.rate.fps * 100) / 100} frames a second`,
        );
      }
    } else {
      throw new Error(
        /\.aaf$/i.test(name)
          ? 'AAF files can’t be read yet. Export an OTIO, XML or EDL instead'
          : 'This is not an OTIO, Final Cut Pro XML or EDL file',
      );
    }
    if (!cut.tracks.some((t) => t.clips.length)) {
      throw new Error('This timeline is empty');
    }

    // Find the files: ones already here first, then any that came along.
    const known = new Map(
      this.media
        .list()
        .filter((e) => !e.offline)
        .map((e) => [
          e.uri,
          { ...e } as {
            uri: string;
            name: string;
            duration?: number;
            size?: number;
            reel?: string;
            start?: number;
          },
        ]),
    );
    for (const id of engine.asset.findAllSources()) {
      if (/\.upload$|^nle\.generated$/.test(id)) {
        for (const a of (await engine.asset.findAssets(id, { page: 0, perPage: 1000 })).assets) {
          if (a.meta?.uri && !known.has(a.meta.uri)) {
            known.set(a.meta.uri, {
              duration: a.meta.duration ? Number(a.meta.duration) : undefined,
              ...this.media.record(a.meta.uri),
              uri: a.meta.uri,
              name:
                this.media.record(a.meta.uri).name && !/^blob:/.test(a.meta.uri)
                  ? this.media.record(a.meta.uri).name
                  : (a.label ?? this.media.record(a.meta.uri).name),
            });
          }
        }
      }
    }
    const files = [...filesOf(cut).values()];
    const uris = new Map<string, string>();
    const starts = new Map<string, number>();
    const least = new Map<string, number>();
    const most = new Map<string, number>();
    const absolute = new Set<string>();
    const walk = (c: Cut): void => {
      for (const t of c.tracks) {
        t.clips.forEach((x, i) => {
          if (x.nested) {
            walk(x.nested);
          }
          if (!x.file) {
            return;
          }
          const early = (t.clips[i - 1]?.out?.before ?? 0) * Math.abs(x.speed);
          const late = (x.out?.after ?? 0) * Math.abs(x.speed);
          if (x.absolute) {
            absolute.add(x.file.id);
          }
          const use = x.duration * Math.abs(x.speed);
          least.set(
            x.file.id,
            Math.min(least.get(x.file.id) ?? Infinity, (x.speed < 0 ? x.in - use : x.in) - early),
          );
          most.set(x.file.id, Math.max(most.get(x.file.id) ?? 0, (x.speed < 0 ? x.in : x.in + use) + late));
        });
      }
    };
    walk(cut);
    let serial = 0;
    for (const f of files) {
      const want = { name: f.name, duration: f.duration, reel: f.reel, start: f.start };
      // An address inside the file is only a hint about what to look for here: nothing new is fetched because of it.
      let uri = f.uri && known.has(f.uri) ? f.uri : this.media.match(want, [...known.values()]);
      if (!uri) {
        const hit = this.media.match(
          { name: f.name },
          extra.map((e, i) => ({ uri: String(i), name: e.name })),
        );
        if (hit !== null) {
          const file = await extra[Number(hit)]!.get();
          uri = (await this.keep(file)).uri;
          known.set(uri, { uri, name: file.name });
        }
      }
      if (uri) {
        const r = await this.media.read(uri, f.kind);
        if (f.reel && !r.reel) {
          this.media.note(uri, { reel: f.reel });
        }
        Object.assign(f, {
          ...(r.duration ? { duration: r.duration } : {}),
          ...(r.width ? { width: r.width, height: r.height } : {}),
        });
        if (absolute.has(f.id)) {
          const from = r.start ?? 0;
          const a = least.get(f.id)!;
          const b = most.get(f.id)!;
          const fits = (s: number): boolean => a >= s - 0.05 && b <= s + (r.duration ?? Infinity) + 0.1;
          starts.set(f.id, fits(from) ? from : fits(0) ? 0 : a);
          if (!fits(from) && !fits(0)) {
            notes.add(`The timecodes don’t fall inside ${f.name}, so its clips start from its beginning`);
          }
        }
      } else {
        uri = `${OFFLINE}${++serial}/${encodeURIComponent(f.name)}/${globalThis.crypto.randomUUID().slice(0, 8)}`;
        const made = absolute.has(f.id) && f.kind !== 'image' ? least.get(f.id)! : undefined;
        if (made !== undefined) {
          starts.set(f.id, made);
        }
        f.duration ??= (most.get(f.id) ?? 1) - (made ?? 0);
      }
      uris.set(f.id, uri);
    }

    // From here on nothing waits, so it is all one step to undo.
    if (engine.scene.get() === null) {
      engine.scene.create('Free', {
        styled: true,
        page: { size: { width: cut.width || 1920, height: cut.height || 1080 } },
      });
    }
    for (const f of files) {
      const uri = uris.get(f.id)!;
      if (uri.startsWith(OFFLINE)) {
        this.media.note(uri, {
          name: f.name,
          kind: f.kind,
          duration: f.duration,
          width: f.width,
          height: f.height,
          fps: f.rate?.fps,
          channels: f.channels,
          reel: f.reel,
          ...(f.start !== undefined
            ? { start: f.start }
            : starts.has(f.id)
              ? { start: starts.get(f.id), assumed: starts.get(f.id) }
              : {}),
        });
      }
    }
    const fresh = o.mode === 'sequence';
    if (fresh) {
      edits.sequences.open(
        edits.sequences.create(
          cut.name,
          cut.width && cut.height ? { width: cut.width, height: cut.height } : undefined,
        ),
      );
    }
    const page = edits.page()!;
    const add = o.mode === 'add';
    const uriOf = (f: CutFile): string => uris.get(f.id)!;
    const startOf = (f: CutFile): number => starts.get(f.id) ?? 0;
    let clips: DesignBlockId[];
    if (add && cut.tracks.some((t) => t.kind === 'video' && t.clips.length)) {
      const g = B.create('group', true);
      B.setName(g, cut.name);
      B.setSize(g, B.getWidth(page), B.getHeight(page));
      B.setBool(g, 'clipped', true);
      const at = edits.now();
      const t = edits.newTrack();
      B.appendChild(t, g);
      placeCut(engine, edits, cut, g, uriOf, startOf, notes);
      edits.startAt(g, at);
      B.setDuration(g, Math.max(...cut.tracks.flatMap((x) => x.clips.map(endOf))));
      clips = [g];
    } else {
      if (!add) {
        edits.enter(null);
        for (const c of B.getChildren(page)) {
          B.destroy(c);
        }
        if (cut.width && cut.height) {
          B.setSize(page, cut.width, cut.height);
        }
        const fps = B.getFloat(engine.scene.get()!, 'scene/frameRate');
        if (fresh) {
          if (Math.abs(fps - cut.rate.fps) > 0.02) {
            notes.add(
              `It was cut at ${Math.round(cut.rate.fps * 1000) / 1000} frames a second. Sequences in a project share one rate, so it plays at ${fps}`,
            );
          }
        } else {
          B.setFloat(
            engine.scene.get()!,
            'scene/frameRate',
            cut.rate.ntsc ? Math.round(cut.rate.fps * 1000) / 1000 : cut.rate.fps,
          );
        }
        if (!fresh) {
          B.setName(engine.scene.get()!, cut.name);
        }
        if (cut.start) {
          B.setMetadata(page, 'nle/start', String(cut.start));
        } else if (B.hasMetadata(page, 'nle/start')) {
          B.removeMetadata(page, 'nle/start');
        }
        edits.markers.set(cut.markers);
        edits.cuts.range = null;
      }
      clips = placeCut(engine, edits, cut, page, uriOf, startOf, notes, add ? edits.now() : 0);
    }
    // Markers on footage go to the file, beside any it has already.
    for (const f of filesOf(cut).values()) {
      if (f.markers?.length) {
        const to = uriOf(f);
        const known = edits.markers.list(to);
        edits.markers.set(
          [
            ...known,
            ...f.markers.filter(
              (m) => !known.some((k) => Math.abs(k.time - m.time) < 0.02 && k.name === m.name),
            ),
          ],
          to,
        );
      }
    }
    engine.store.select(add ? clips : []);
    return { clips, notes: notes.list, offline: this.media.list().filter((e) => e.offline) };
  }

  /** Store a file and remember its name, timecode and the rest. */
  async keep(file: File): Promise<{ uri: string }> {
    const f = typed(file);
    const d = await this.store(f);
    const uri = d.meta!.uri!;
    const kind = (d.meta!.mimeType ?? f.type).split('/')[0] as 'video';
    this.media.note(uri, { name: file.name, size: file.size });
    await this.media.read(uri, kind, f);
    return { uri };
  }

  /** Reconnect offline clips to picked files, by name. With `only`, use the one file for that entry whatever it is called. */
  async locate(
    files: File[],
    only?: string,
  ): Promise<{ found: number; missing: MediaEntry[]; notes: string[] }> {
    const wanted = this.media.list().filter((e) => (only === undefined ? e.offline : e.uri === only));
    const notes: string[] = [];
    const pool = files.filter((f) => MEDIA.test(f.name) && !f.name.startsWith('._'));
    const kept = new Map<File, string>();
    let found = 0;
    for (const e of wanted) {
      const hit =
        only !== undefined
          ? 0
          : Number(
              this.media.match(
                { name: e.name, size: e.size },
                pool.map((f, i) => ({ uri: String(i), name: f.name, size: f.size })),
              ) ?? -1,
            );
      const file = pool[hit];
      if (!file) {
        continue;
      }
      let uri = kept.get(file);
      if (!uri) {
        ({ uri } = await this.keep(file));
        kept.set(file, uri);
        if (e.reel && !this.media.record(uri).reel) {
          this.media.note(uri, { reel: e.reel });
        }
      }
      notes.push(...(await this.media.relink(e.uri, uri)));
      found++;
    }
    return { found, missing: this.media.list().filter((e) => e.offline), notes };
  }
}
export { guessRate, rateOf };
