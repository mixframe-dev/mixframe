/** From a request to a clip: gathers the media a model needs, runs it, keeps the file and puts it in place. */
import type { SceneEngine } from './engine';
import type { AssetDefinition } from './api/asset';
import type { Edits } from './edits';
import { type CaptionRules, type Cue, group } from './captions/captions';
import type { DesignBlockId, Unsubscribe } from './document/types';
import {
  type Input,
  type InputField,
  type InputSchema,
  isMedia,
  isMediaField,
  mapInput,
  type MediaKind,
  type MediaRef,
} from '../core/schema/fields';
import { ProviderError } from '../core/http';
import type { Job, Output, Providers, Result, Word } from '../ai/providers';
import { modelType } from '../ai/model-types';
import type { Storage, StoredFile } from '../storage/storage';

type Id = DesignBlockId;
/** How a clip came to be. Saved with it, so it can be made again or put back. */
export interface Provenance {
  type: string;
  provider: string;
  model?: string;
  input: Input;
  cost?: { amount: number; unit: string };
  createdAt: string;
  /** What the clip was before a model changed it. */
  original?: {
    uri: string;
    trim: number;
    length: number;
    total: number;
    duration: number;
  };
}
export interface GenerateOptions {
  provider?: string;
  /** The clip to work on. Taken from the input when it names one. */
  target?: Id;
  /** Timeline time for something new. */
  at?: number;
  track?: Id;
  /** `auto` replaces the source clip or adds a new one, whichever suits the type. */
  place?: 'auto' | 'add' | 'replace' | 'library' | 'none';
  signal?: AbortSignal;
  /** Pick up a job from before a reload. */
  resume?: Record<string, unknown>;
  /** An empty clip to fill. */
  into?: Id;
}
export interface Generation {
  readonly job: Job;
  /** The clip being filled or changed. */
  readonly clip: Id | null;
  readonly adds: boolean;
  done: Promise<{ clips: Id[]; result: Result; files: StoredFile[] }>;
}

const META = 'ai/provenance';
const PENDING = 'ai/pending';
const SOURCE = 'nle.generated';
/** These hand back the same sound, changed, so the clip's own sound steps aside. */
const REPLACES_SOUND = new Set([
  'speech-edit',
  'speech-to-speech',
  'dubbing',
  'audio-enhance',
  'stem-separation',
]);
const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
};
const kindOf = (mime: string | undefined, fallback: MediaKind): MediaKind => {
  const k = mime?.split('/')[0];
  return k === 'image' || k === 'video' || k === 'audio' ? k : fallback;
};

export class Generator {
  readonly active = new Map<Id, Generation>();
  private listeners = new Set<() => void>();
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
    private readonly providers: Providers,
    private readonly storage: () => Storage | null,
  ) {
    providers.onChange(() => {
      for (const g of this.active.values()) {
        this.track(g);
      }
      this.emit();
    });
  }

  onChange(fn: () => void): Unsubscribe {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit(): void {
    for (const f of [...this.listeners]) {
      f();
    }
  }

  // --- media going out ---
  /** A clip's file and the part of it in use. */
  mediaOf(clip: Id): MediaRef | null {
    const { block: B, editor } = this.engine;
    const type = B.getType(clip).split('/').pop();
    if (type === 'graphic') {
      const f = B.getFill(clip);
      const kind = f === null ? '' : B.getType(f).split('/').pop();
      if (kind === 'image') {
        const uri = B.getString(f!, 'fill/image/imageFileURI');
        return uri
          ? { uri: editor.getAbsoluteURI(uri), mimeType: 'image/*', name: B.getName(clip) || undefined }
          : null;
      }
      if (kind !== 'video') {
        return null;
      }
    } else if (type !== 'audio') {
      return null;
    }
    const m = this.edits.mediaOf(clip)!;
    const video = type === 'graphic';
    const uri = B.getString(m, video ? 'fill/video/fileURI' : 'audio/fileURI');
    const range = this.engine.runtime.evaluator.sourceRange(m, 0, B.getDuration(clip));
    const start = range.from;
    if (!uri) {
      return null;
    }
    return {
      uri: editor.getAbsoluteURI(uri),
      mimeType: video ? 'video/*' : 'audio/*',
      name: B.getName(clip) || undefined,
      duration: B.getAVResourceTotalDuration(m),
      start,
      end: range.to,
      ...(video ? { width: B.getInt(m, 'fill/video/width'), height: B.getInt(m, 'fill/video/height') } : {}),
    };
  }

  /** The frame at the playhead, as a picture. */
  async frame(time = this.edits.now()): Promise<MediaRef> {
    const page = this.edits.page();
    if (page === null) {
      throw new Error('There is no scene');
    }
    const blob = await this.engine.block.export(page, { time, mimeType: 'image/png' });
    return {
      uri: URL.createObjectURL(blob),
      blob,
      mimeType: 'image/png',
      name: 'frame.png',
      width: this.engine.block.getWidth(page),
      height: this.engine.block.getHeight(page),
    };
  }

  /** Accepts what an assistant can write: a clip id, "frame", or an address. */
  private async resolve(
    schema: InputSchema,
    input: Input,
  ): Promise<{ input: Input; clips: Record<string, Id> }> {
    const clips: Record<string, Id> = {};
    const found: Promise<MediaRef>[] = [];
    const read = async (v: unknown, path: (string | number)[]): Promise<MediaRef> => {
      if (v === 'frame') {
        return this.frame();
      }
      const id = typeof v === 'boolean' ? NaN : Number(v);
      if (Number.isInteger(id)) {
        if (!this.engine.block.isValid(id)) {
          throw new TypeError(`There is no clip ${id}`);
        }
        const m = this.mediaOf(id);
        if (!m) {
          throw new TypeError(`Clip ${id} has no media file`);
        }
        if (path.length === 1) {
          clips[path[0]!] = id;
        }
        return m;
      }
      if (typeof v === 'string' && /^(https?:|blob:|data:|\/)/.test(v)) {
        return { uri: v };
      }
      throw new TypeError(`${path.join('.')} must be a clip, "frame" or an address`);
    };
    const asMask = async (clip: Id): Promise<MediaRef> => {
      const m = await this.edits.masks.render(clip);
      const uri = URL.createObjectURL(m.blob);
      return {
        uri,
        blob: m.blob,
        mimeType: m.blob.type,
        name: `mask.${EXT[m.blob.type] ?? 'mp4'}`,
        width: m.width,
        height: m.height,
        ...(m.duration ? { duration: m.duration } : {}),
      };
    };
    // Masks drawn on the clip stand in for one that wasn't given.
    for (const [k, f] of Object.entries(schema)) {
      if (f.type === 'mask') {
        const given = input[k];
        const id = Number(given ?? input[f.of ?? 'image']);
        if (
          (given === undefined || Number.isInteger(Number(given))) &&
          typeof given !== 'boolean' &&
          Number.isInteger(id) &&
          this.engine.block.isValid(id) &&
          this.edits.masks.list(id).length
        ) {
          input = { ...input, [k]: await asMask(id) };
        }
      }
    }
    const wanted = (f: InputField, v: unknown): boolean =>
      isMediaField(f) && v !== undefined && v !== null && v !== '' && !isMedia(v);
    mapInput(schema, input, (f, v, path) => {
      if (wanted(f, v)) {
        found.push(read(v, path));
      }
      return undefined;
    });
    const ready = await Promise.all(found);
    return {
      input: mapInput(schema, input, (f, v) => (wanted(f, v) ? { value: ready.shift() } : undefined)),
      clips,
    };
  }

  // --- running ---
  /** `input` may name a clip by its id wherever media is expected. Its result lands on the timeline as part of one undo step. */
  async start(type: string, input: Input, o: GenerateOptions = {}): Promise<Generation> {
    const { block: B, editor, store } = this.engine;
    const t = modelType(type);
    const schema = this.providers.inputs(type, o.provider);
    const { input: ready, clips } = await this.resolve(schema, input);
    const target = o.target ?? (t.source ? clips[t.source] : undefined) ?? Object.values(clips)[0];
    if (target !== undefined && this.active.has(target) && !this.active.get(target)!.adds) {
      throw new Error('This clip is already being worked on');
    }
    const visual = t.output === 'image' || t.output === 'video';
    const silent =
      !['image', 'video', 'audio', 'mask', 'captions'].includes(t.output) ||
      o.place === 'none' ||
      o.place === 'library';
    const targetKind = target === undefined ? null : this.kind(target);
    const replace =
      !silent &&
      t.source !== undefined &&
      target !== undefined &&
      o.place !== 'add' &&
      (visual
        ? targetKind === 'image' || targetKind === 'video'
        : t.output === 'audio' && targetKind === 'audio');
    const job = this.providers.run(type, ready, {
      provider: o.provider,
      signal: o.signal,
      resume: o.resume,
      label: t.label,
    });
    let clip: Id | null = null;
    if (o.into !== undefined) {
      clip = o.into;
    } else if (replace) {
      clip = target!;
    } else if (!silent && (visual || t.output === 'audio')) {
      // An empty clip holds the place. Filling it later belongs to the same undo step.
      editor.addUndoStep();
      const page = this.edits.page();
      if (page === null) {
        job.cancel();
        throw new Error('There is no scene');
      }
      const length =
        typeof ready.duration === 'number'
          ? ready.duration
          : target !== undefined
            ? B.getDuration(target)
            : 5;
      const at =
        target !== undefined ? this.engine.runtime.evaluator.start(target) : (o.at ?? this.edits.now());
      clip = B.create(visual ? 'graphic' : 'audio', true);
      if (visual) {
        B.setShape(clip, B.createShape('rect', true));
        B.setFill(clip, B.createFill('color', true));
        B.setFillEnabled(clip, false);
        B.setSize(clip, B.getWidth(page), B.getHeight(page));
      }
      B.setDuration(clip, length);
      B.setName(clip, String(ready.prompt ?? ready.text ?? t.label).slice(0, 60));
      B.setMetadata(clip, PENDING, JSON.stringify({ type, provider: job.provider, input: portable(ready) }));
      const row =
        o.track !== undefined && this.edits.free(o.track, at, at + length, clip)
          ? o.track
          : this.edits.newTrack();
      B.appendChild(row, clip);
      this.edits.startAt(clip, at);
      editor.addUndoStep();
      store.select([clip]);
    }
    const g: Generation = { job, clip, adds: !replace, done: undefined as never };
    if (clip !== null) {
      this.active.set(clip, g);
    }
    g.done = this.finish(g, type, ready, target, replace, o).finally(() => {
      if (clip !== null && this.active.get(clip) === g) {
        this.active.delete(clip);
      }
      this.emit();
    });
    g.done.catch(() => {});
    this.emit();
    return g;
  }

  /** Keep the address of a long job with its clip, so a reload can pick it up. */
  private track(g: Generation): void {
    const { block: B, store } = this.engine;
    const { resume } = g.job;
    if (!g.adds || g.clip === null || !resume || !B.isValid(g.clip) || !B.hasMetadata(g.clip, PENDING)) {
      return;
    }
    const old = JSON.parse(B.getMetadata(g.clip, PENDING));
    if (old.resume) {
      return;
    }
    store.absorb({
      blocks: { [g.clip]: { maps: { meta: { [PENDING]: JSON.stringify({ ...old, resume }) } } } },
    });
  }

  private async finish(
    g: Generation,
    type: string,
    input: Input,
    target: Id | undefined,
    replace: boolean,
    o: GenerateOptions,
  ): Promise<{ clips: Id[]; result: Result; files: StoredFile[] }> {
    const { block: B, editor, store } = this.engine;
    const t = modelType(type);
    const { job, clip } = g;
    let result: Result;
    try {
      result = await job.done;
    } catch (e) {
      // A cancelled placeholder has no further use. A failed one stays, so it can be tried again.
      if (job.status === 'cancelled' && g.adds && clip !== null && B.isValid(clip) && !o.into) {
        editor.addUndoStep();
        B.destroy(clip);
        this.edits.tidy();
        editor.addUndoStep();
      }
      throw e;
    }
    const provenance: Provenance = {
      type,
      provider: job.provider,
      ...(result.model ? { model: result.model } : {}),
      input: portable(input),
      ...(result.cost ? { cost: result.cost } : {}),
      createdAt: new Date().toISOString(),
    };
    if (t.output === 'captions') {
      if (o.place === 'none') {
        return { clips: [], result, files: [] };
      }
      const cues = cuesOf(result);
      if (!cues.length) {
        throw new ProviderError('No speech was found');
      }
      editor.addUndoStep();
      const clips = await this.captions(cues, target);
      editor.addUndoStep();
      return { clips, result, files: [] };
    }
    if (!result.outputs?.length) {
      if (['image', 'video', 'audio', 'mask'].includes(t.output)) {
        throw new ProviderError('The model finished without a file');
      }
      return { clips: [], result, files: [] };
    }
    const fallback: MediaKind =
      t.output === 'audio'
        ? 'audio'
        : t.output === 'image'
          ? 'image'
          : t.output === 'mask'
            ? /^image/.test((Object.values(input).find(isMedia) as MediaRef | undefined)?.mimeType ?? '')
              ? 'image'
              : 'video'
            : 'video';
    const files = await Promise.all(result.outputs.map((x, i) => this.keep(x, fallback, `${type}-${i + 1}`)));
    files.forEach((f, i) => this.shelve(f, `${t.label}${files.length > 1 ? ` ${i + 1}` : ''}`, provenance));
    if (
      o.place === 'none' ||
      o.place === 'library' ||
      !['image', 'video', 'audio', 'mask'].includes(t.output)
    ) {
      return { clips: [], result, files };
    }
    const alive = clip !== null && B.isValid(clip);
    const clips: Id[] = [];
    // Whatever the person was in the middle of stays a step of its own.
    editor.addUndoStep();
    if (t.output === 'mask') {
      if (target !== undefined && B.isValid(target)) {
        clips.push(this.mask(target, files[0]!, String(result.data?.mode ?? 'luma')));
      }
      editor.addUndoStep();
    } else if (alive) {
      if (replace || (o.into !== undefined && this.kind(clip) !== null)) {
        this.swap(clip, files[0]!, provenance);
      } else {
        this.fill(clip, files[0]!, provenance);
      }
      clips.push(clip);
      if (target !== undefined && !replace && t.output === 'audio' && B.isValid(target)) {
        if (REPLACES_SOUND.has(type)) {
          const m = this.edits.mediaOf(target);
          if (m !== null) {
            B.setMuted(m, true);
          }
        }
      }
      if (type === 'stem-separation') {
        for (const f of files.slice(1)) {
          const c = B.create('audio', true);
          B.setDuration(c, f.duration ?? 1);
          B.setName(c, String(f.label ?? 'Stem'));
          B.appendChild(this.edits.newTrack(), c);
          B.setTimeOffset(c, this.engine.runtime.evaluator.start(clip));
          this.fill(c, f, provenance);
          if (target !== undefined && B.isValid(target)) {
            this.match(c, target);
          }
          clips.push(c);
        }
      }
      if (
        target !== undefined &&
        !replace &&
        B.isValid(target) &&
        t.output === 'audio' &&
        type !== 'speech-edit' &&
        type !== 'text-to-speech'
      ) {
        this.match(clip, target);
      }
      if (g.adds && !o.into) {
        store.fold(clip);
      } else {
        editor.addUndoStep();
      }
    }
    return { clips, result, files };
  }

  // --- media coming back ---
  /** Move an output somewhere that lasts, and learn its size and length. */
  async keep(o: Output, fallback: MediaKind, name: string): Promise<StoredFile> {
    const storage = this.storage();
    const signal = new AbortController().signal;
    let blob =
      o.blob ??
      (o.base64 !== undefined
        ? new Blob([Uint8Array.from(atob(o.base64), (c) => c.charCodeAt(0))], { type: o.mimeType ?? '' })
        : null);
    let stored: StoredFile | null = null;
    if (!blob && !o.uri) {
      throw new ProviderError('The model returned an output without a file');
    }
    if (storage && !blob && o.uri && !/^(blob|data):/.test(o.uri) && storage.import) {
      stored = await storage.import(o.uri, { signal });
    }
    if (!stored && !blob && (storage || /^data:/.test(o.uri!))) {
      try {
        const r = await fetch(o.uri!);
        if (r.ok) {
          blob = await r.blob();
        }
      } catch {
        /* No access from this page: keep the address as it is. */
      }
    }
    const mimeType = o.mimeType || blob?.type || stored?.mimeType || undefined;
    const kind = kindOf(mimeType, fallback);
    if (!stored && blob && storage) {
      stored = await storage.upload(
        new File([blob], `${name}.${EXT[mimeType ?? ''] ?? kind}`, { type: mimeType }),
        { signal, progress: () => {}, kind },
      );
    }
    const file: StoredFile = {
      ...(o.width ? { width: o.width, height: o.height } : {}),
      ...(o.duration ? { duration: o.duration } : {}),
      ...(o.label ? { label: o.label } : {}),
      ...stored,
      uri: stored?.uri ?? (blob ? URL.createObjectURL(blob) : o.uri!),
      mimeType,
      kind,
    };
    if (kind === 'image' ? !file.width : !file.duration || (kind === 'video' && !file.width)) {
      Object.assign(
        file,
        kind === 'image'
          ? await this.engine.runtime.imageSize(file.uri)
          : await this.engine.runtime
              .probe(file.uri)
              .then(({ duration, width, height }) => ({ duration, ...(width ? { width, height } : {}) })),
      );
    }
    return file;
  }

  private shelve(f: StoredFile, label: string, p: Provenance): void {
    const { asset } = this.engine;
    if (!asset.findAllSources().includes(SOURCE)) {
      asset.addLocalSource(SOURCE);
    }
    const { uri, mimeType, width, height, duration, thumbUri } = f;
    asset.addAssetToSource(SOURCE, {
      id: globalThis.crypto.randomUUID(),
      label: { en: String(p.input.prompt ?? p.input.text ?? f.label ?? label).slice(0, 60) },
      meta: {
        uri,
        mimeType,
        width,
        height,
        thumbUri,
        kind: f.kind as string,
        ...(duration ? { duration: String(duration) } : {}),
      },
    } as AssetDefinition);
  }

  kind(clip: Id): MediaKind | null {
    const m = this.mediaOf(clip)?.mimeType;
    return m ? kindOf(m, 'image') : null;
  }

  /** Fit a new file into a clip that has none yet. */
  private fill(clip: Id, f: StoredFile, p: Provenance): void {
    const { block: B } = this.engine;
    const page = this.edits.page()!;
    if (f.kind === 'audio') {
      B.setString(clip, 'audio/fileURI', f.uri);
      B.setDouble(clip, 'audio/totalDuration', f.duration!);
      B.setTrimOffset(clip, 0);
      B.setTrimLength(clip, f.duration!);
      B.setDuration(clip, f.duration!);
    } else {
      const k = Math.min(B.getWidth(page) / f.width!, B.getHeight(page) / f.height!);
      const w = f.width! * k;
      const h = f.height! * k;
      this.setMedia(clip, f, 0, f.duration ?? 0);
      B.setFillEnabled(clip, true);
      B.setKind(clip, f.kind as string);
      B.setSize(clip, w, h);
      B.setPosition(clip, (B.getWidth(page) - w) / 2, (B.getHeight(page) - h) / 2);
      if (f.kind === 'video') {
        B.setDuration(clip, f.duration!);
      }
    }
    this.stamp(clip, p);
    this.makeRoom(clip);
  }

  private setMedia(clip: Id, f: StoredFile, trim: number, length: number): void {
    const { block: B } = this.engine;
    const old = B.getFill(clip);
    const video = f.kind === 'video';
    const wanted = video ? 'video' : 'image';
    const fill = old !== null && B.getType(old).endsWith(`/${wanted}`) ? old : B.createFill(wanted, true);
    if (video) {
      B.setString(fill, 'fill/video/fileURI', f.uri);
      B.setDouble(fill, 'fill/video/totalDuration', f.duration!);
      B.setInt(fill, 'fill/video/width', Math.round(f.width!));
      B.setInt(fill, 'fill/video/height', Math.round(f.height!));
      B.setTrimOffset(fill, trim);
      B.setTrimLength(fill, length);
    } else {
      B.setString(fill, 'fill/image/imageFileURI', f.uri);
    }
    if (fill !== old) {
      B.setFill(clip, fill);
    }
  }

  private stamp(clip: Id, p: Provenance): void {
    const { block: B } = this.engine;
    if (B.hasMetadata(clip, PENDING)) {
      B.removeMetadata(clip, PENDING);
    }
    B.setMetadata(clip, META, JSON.stringify(p));
  }

  /** Put a changed version in a clip, keeping its place, box, effects and keyframes. */
  private swap(clip: Id, f: StoredFile, p: Provenance): void {
    const { block: B } = this.engine;
    const before = this.provenance(clip)?.original ?? this.snapshot(clip);
    const m = this.edits.mediaOf(clip);
    if (f.kind === 'audio' || (f.kind === 'video' && m !== null)) {
      const map = this.engine.runtime.evaluator.remap(m!);
      const used = this.used(clip, m!);
      const trim = B.getTrimOffset(m!);
      const total = B.getAVResourceTotalDuration(m!);
      const length = f.duration!;
      // Models return either the part in use or the whole file. Whichever length matches decides.
      const whole =
        p.type !== 'speech-edit' && total > used + 0.05 && Math.abs(length - total) < Math.abs(length - used);
      const start = whole ? trim : 0;
      const longer = p.type === 'video-extend' || p.type === 'speech-edit' ? length : used;
      const span = Math.min(longer, length - start);
      if (f.kind === 'audio') {
        B.setString(clip, 'audio/fileURI', f.uri);
        B.setDouble(clip, 'audio/totalDuration', length);
        B.setTrimOffset(clip, start);
        B.setTrimLength(clip, span);
      } else {
        this.setMedia(clip, f, start, span);
      }
      const media = this.edits.mediaOf(clip)!;
      const room = this.room(clip);
      const duration = map.inverse(span);
      B.setDuration(clip, Math.min(duration, Math.max(room, B.getDuration(clip))));
      if (p.type === 'speech-edit' && duration > B.getDuration(clip) + 0.01) {
        B.setDuration(clip, duration);
        this.makeRoom(clip);
      }
      B.setTrimLength(media, this.used(clip, media));
    } else {
      const w = B.getFrameWidth(clip);
      const h = B.getFrameHeight(clip);
      const same = f.width && f.height ? f.width / f.height : w / h;
      this.setMedia(clip, f, 0, Math.min(f.duration ?? Infinity, B.getDuration(clip)));
      if (f.kind === 'video') {
        B.setDuration(clip, Math.min(B.getDuration(clip), f.duration!));
      }
      if (p.type === 'image-outpaint' && Math.abs(same - w / h) > 0.01) {
        const nw = same > w / h ? h * same : w;
        const nh = same > w / h ? h : w / same;
        B.setSize(clip, nw, nh);
        B.setPosition(clip, B.getPositionX(clip) - (nw - w) / 2, B.getPositionY(clip) - (nh - h) / 2);
      }
    }
    this.stamp(clip, before ? { ...p, original: before } : p);
  }

  private snapshot(clip: Id): Provenance['original'] | null {
    const { block: B } = this.engine;
    const m = this.edits.mediaOf(clip);
    const f = this.kind(clip);
    if (!f) {
      return null;
    }
    if (f === 'image') {
      return {
        uri: B.getString(B.getFill(clip)!, 'fill/image/imageFileURI'),
        trim: 0,
        length: 0,
        total: 0,
        duration: B.getDuration(clip),
      };
    }
    return {
      uri: B.getString(m!, f === 'video' ? 'fill/video/fileURI' : 'audio/fileURI'),
      trim: B.getTrimOffset(m!),
      length: B.getTrimLength(m!),
      total: B.getAVResourceTotalDuration(m!),
      duration: B.getDuration(clip),
    };
  }

  /** Free time after a clip on its own track. */
  private room(clip: Id): number {
    const ev = this.engine.runtime.evaluator;
    const track = this.engine.block.getParent(clip);
    if (track === null || ev.isAutoTrack(track)) {
      return Infinity;
    }
    return Math.min(
      Infinity,
      ...this.engine.block
        .getChildren(track)
        .filter((c) => c !== clip && ev.start(c) >= ev.start(clip))
        .map((c) => ev.start(c) - ev.start(clip)),
    );
  }

  private makeRoom(clip: Id): void {
    const { block: B } = this.engine;
    if (B.getDuration(clip) > this.room(clip) + 0.01) {
      const at = this.engine.runtime.evaluator.start(clip);
      B.appendChild(this.edits.newTrack(), clip);
      B.setTimeOffset(clip, at);
    }
  }

  /** Seconds of source a clip plays. */
  private used(clip: Id, media: Id): number {
    return this.engine.runtime.evaluator.remap(media).at(this.engine.block.getDuration(clip));
  }

  private copySpeed(from: Id, to: Id): void {
    const { block: B } = this.engine;
    const keys = B.getTimedKeyframes(from, 'playback/speed');
    this.engine.asset.setAny(to, 'playback/speed', B.getPlaybackSpeed(from));
    if (keys.length) {
      B.setTimedKeyframes(to, 'playback/speed', keys);
    }
  }

  /** Line new sound up with the part of the clip it was made from. */
  private match(sound: Id, clip: Id): void {
    const { block: B } = this.engine;
    const m = this.edits.mediaOf(clip);
    if (m === null) {
      return;
    }
    const used = this.used(clip, m);
    const length = B.getAVResourceTotalDuration(sound);
    const total = B.getAVResourceTotalDuration(m);
    const whole = total > used + 0.05 && Math.abs(length - total) < Math.abs(length - used);
    const start = whole ? B.getTrimOffset(m) : 0;
    B.setTrimOffset(sound, start);
    B.setTrimLength(sound, Math.min(used, length - start));
    this.copySpeed(m, sound);
    B.setDuration(
      sound,
      Math.min(B.getDuration(clip), this.engine.runtime.evaluator.remap(m).inverse(length - start)),
    );
  }

  private mask(target: Id, f: StoredFile, mode: string): Id {
    const { block: B } = this.engine;
    const ev = this.engine.runtime.evaluator;
    const m = B.create('graphic', true);
    const media = this.edits.mediaOf(target);
    B.setShape(m, B.createShape('rect', true));
    B.setFill(m, B.createFill('color', true));
    B.setSize(m, B.getFrameWidth(target), B.getFrameHeight(target));
    B.setKind(m, f.kind as string);
    B.setName(m, 'Mask');
    B.setDuration(m, B.getDuration(target));
    const used = media === null ? 0 : this.used(target, media);
    const total = media === null ? 0 : B.getAVResourceTotalDuration(media);
    const whole =
      f.kind === 'video' &&
      media !== null &&
      total > used + 0.05 &&
      Math.abs(f.duration! - total) < Math.abs(f.duration! - used);
    const start = whole ? B.getTrimOffset(media!) : 0;
    this.setMedia(m, f, start, Math.min(used || Infinity, (f.duration ?? 0) - start));
    if (f.kind === 'video' && media !== null) {
      this.copySpeed(media, B.getFill(m)!);
    }
    B.appendChild(this.edits.newTrack(), m);
    this.edits.startAt(m, ev.start(target));
    for (const p of ['position/x', 'position/y', 'rotation', 'transform/scale/x', 'transform/scale/y']) {
      const keys = B.getTimedKeyframes(target, p);
      if (keys.length) {
        B.setTimedKeyframes(m, p, keys);
      } else {
        B.setFloat(m, p, B.getFloat(target, p));
      }
    }
    B.setMatte(target, m, /^alpha/i.test(mode) ? 'Alpha' : 'Luma');
    return m;
  }

  /** Captions for the open sequence or for one clip, from whichever speech model is connected. */
  async caption(
    o: {
      clip?: Id;
      provider?: string;
      style?: string;
      language?: string;
      rules?: CaptionRules;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ track: Id; clips: Id[] }> {
    const { block: B, editor } = this.engine;
    const page = this.edits.page();
    if (page === null) {
      throw new Error('There is no scene');
    }
    const audio: MediaRef | Id =
      o.clip ??
      (await B.exportAudio(page, { mimeType: 'audio/wav', abortSignal: o.signal } as never).then((blob) => ({
        uri: URL.createObjectURL(blob),
        blob,
        mimeType: 'audio/wav',
        name: 'sequence.wav',
        duration: B.getDuration(page),
        start: 0,
        end: B.getDuration(page),
      })));
    const g = await this.start(
      'speech-to-text',
      { audio, ...(o.language ? { language: o.language } : {}) },
      { provider: o.provider, signal: o.signal, place: 'none', target: undefined },
    );
    const { result } = await g.done;
    const cues = this.timed(cuesOf(result, o.rules), o.clip);
    if (!cues.length) {
      throw new ProviderError('No speech was found');
    }
    editor.addUndoStep();
    const made = this.edits.captions.add(cues, { style: o.style });
    editor.addUndoStep();
    return made;
  }

  /** What happens to captions a model returns. */
  captions: (cues: Cue[], target: Id | undefined) => Id[] | Promise<Id[]> = (cues, target) =>
    this.edits.captions.add(this.timed(cues, target)).clips;

  /** From times in a clip's source to times on the timeline. */
  timed(cues: Cue[], target: Id | undefined): Cue[] {
    if (target === undefined || !this.engine.block.isValid(target)) {
      return cues;
    }
    const { block: B } = this.engine;
    const at = this.engine.runtime.evaluator.start(target);
    const end = at + B.getDuration(target);
    const m = this.edits.mediaOf(target);
    const ev = this.engine.runtime.evaluator;
    const when =
      m === null
        ? (t: number): number => t
        : (t: number): number => ev.remap(m).inverse(ev.reversed(m) ? 0 : t);
    const go = <T extends { start: number; end: number }>(c: T): T => ({
      ...c,
      start: at + when(c.start),
      end: Math.min(end, at + when(c.end)),
    });
    return cues
      .map((c) => ({ ...go(c), ...(c.words ? { words: c.words.map(go) } : {}) }))
      .filter((c) => c.end - c.start > 0.02);
  }

  // --- afterwards ---
  provenance(clip: Id): Provenance | null {
    const { block: B } = this.engine;
    return B.hasMetadata(clip, META) ? JSON.parse(B.getMetadata(clip, META)) : null;
  }

  /** What an unfinished clip was waiting for. */
  pending(
    clip: Id,
  ): { type: string; provider: string; input: Input; resume?: Record<string, unknown> } | null {
    const { block: B } = this.engine;
    return B.hasMetadata(clip, PENDING) ? JSON.parse(B.getMetadata(clip, PENDING)) : null;
  }

  /** Same request again, into the same clip. */
  async again(clip: Id, change: Input = {}, provider?: string): Promise<Generation> {
    const p = this.pending(clip) ?? this.provenance(clip);
    if (!p) {
      throw new Error('This clip was not generated');
    }
    if (this.pending(clip)) {
      return this.start(p.type, { ...p.input, ...change }, { provider: provider ?? p.provider, into: clip });
    }
    const { original } = p as Provenance;
    const t = modelType(p.type);
    const key = t.source;
    const input: Input = { ...p.input, ...change };
    if (original && key && isMedia(input[key])) {
      input[key] = { ...(input[key] as MediaRef), uri: this.engine.editor.getAbsoluteURI(original.uri) };
    }
    // Something made from nothing is replaced where it stands.
    if (!t.source || !original) {
      return this.start(p.type, input, { provider: provider ?? p.provider, into: clip, place: 'replace' });
    }
    return this.start(p.type, input, { provider: provider ?? p.provider, target: clip });
  }

  /** Go back to the file from before any model touched it. */
  restore(clip: Id): void {
    const original = this.provenance(clip)?.original;
    const { block: B } = this.engine;
    if (!original) {
      throw new Error('There is no earlier version of this clip');
    }
    const kind = this.kind(clip);
    const f = kind === 'audio' ? null : B.getFill(clip);
    if (kind === 'audio') {
      B.setString(clip, 'audio/fileURI', original.uri);
      B.setDouble(clip, 'audio/totalDuration', original.total);
      B.setTrimOffset(clip, original.trim);
      B.setTrimLength(clip, original.length);
    } else if (original.total) {
      const n = f !== null && B.getType(f).endsWith('/video') ? f : B.createFill('video', true);
      B.setString(n, 'fill/video/fileURI', original.uri);
      B.setDouble(n, 'fill/video/totalDuration', original.total);
      B.setTrimOffset(n, original.trim);
      B.setTrimLength(n, original.length);
      if (n !== f) {
        B.setFill(clip, n);
      }
    } else {
      const n = f !== null && B.getType(f).endsWith('/image') ? f : B.createFill('image', true);
      B.setString(n, 'fill/image/imageFileURI', original.uri);
      if (n !== f) {
        B.setFill(clip, n);
      }
    }
    B.setDuration(clip, Math.min(original.duration, Math.max(this.room(clip), 0.05)));
    B.removeMetadata(clip, META);
  }

  /** After a project opens: carry on with jobs that can be picked up again. */
  resume(): void {
    for (const b of this.engine.store.all()) {
      const p = this.pending(b.id);
      if (
        !p?.resume ||
        this.active.has(b.id) ||
        !this.providers.list(p.type).some((x) => x.id === p.provider)
      ) {
        continue;
      }
      void this.start(p.type, p.input, { provider: p.provider, resume: p.resume, into: b.id }).catch(
        () => {},
      );
    }
  }
}
/** Without files that only exist in memory: those can't be saved. */
const portable = (input: Input): Input =>
  JSON.parse(JSON.stringify(input, (k, v) => (k === 'blob' && v instanceof Blob ? undefined : v))) as Input;
/** Words grouped into lines a person can read, or ready-made cues when there are no words. */
export function cuesOf(r: Result, rules?: CaptionRules): Cue[] {
  const d = r.data as { segments?: Cue[]; words?: Word[] } | undefined;
  const words = (d?.words ?? []).filter((w) => w.text?.trim() && w.end >= w.start);
  if (words.length) {
    return group(words, rules);
  }
  return (d?.segments ?? [])
    .map(({ start, end, text }) => ({ start, end, text: text.trim() }))
    .filter((c) => c.text && c.end > c.start);
}
