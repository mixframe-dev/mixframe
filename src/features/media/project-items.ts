/** What a project holds: uploaded and generated media, whatever else its timelines use, and its sequences. */
import { EngineError } from '../../core/errors';
import type { AssetResult, CompleteAssetResult } from '../../scene/api/asset';
import { colorOfLabel, type ItemNotes, sequenceKey } from '../../scene/media/bins';
import type { MediaRecord } from '../../scene/interchange/media';
import { rateOf, toTimecode } from '../../scene/interchange/time';
import type { DesignBlockId } from '../../scene/document/types';
import { upload } from '../library/uploads';
import type { Mixframe } from '../../editor/sdk';
import { labelOf } from '../../editor/library';

export interface ProjectItem {
  key: string;
  kind: 'video' | 'audio' | 'image' | 'sequence';
  name: string;
  thumb?: string | undefined;
  uri?: string;
  sequence?: number;
  duration?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  fps?: number | undefined;
  start?: number | undefined;
  reel?: string | undefined;
  used: number;
  offline: boolean;
  record: Partial<MediaRecord>;
  notes: ItemNotes;
  asset: CompleteAssetResult;
}
/** The source a dragged sequence claims to come from. */
export const SEQUENCES = 'nle.sequence';
const EXT = /\.(mp4|mov|webm|mkv|m4v|mp3|wav|m4a|aac|ogg|flac|png|jpe?g|webp|gif|svg|avif)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|svg|avif)$/i;
/** Library assets that belong to the project, not to a stock library a host connects. */
export async function projectAssets(sdk: Mixframe): Promise<CompleteAssetResult[]> {
  const { asset } = sdk.engine;
  const known = new Set(asset.findAllSources());
  const ids = [
    ...new Set(
      ['ly.img.media', 'ly.img.audio'].flatMap((e) => {
        const s = sdk.ui.getAssetLibraryEntry(e)?.sourceIds ?? [];
        return typeof s === 'function' ? s({}) : s;
      }),
    ),
  ].filter((id) => known.has(id) && (id === 'nle.generated' || asset.canManageAssets(id)));
  const pages = await Promise.all(
    ids.map(async (id) => {
      const out: CompleteAssetResult[] = [];
      for (let page: number | undefined = 0; page !== undefined && page < 50;) {
        const r: { assets: CompleteAssetResult[]; nextPage?: number } = await asset.findAssets(id, {
          page,
          perPage: 200,
        });
        out.push(...r.assets);
        page = r.nextPage;
      }
      return out;
    }),
  );
  return pages.flat();
}
export function projectItems(sdk: Mixframe, assets: readonly CompleteAssetResult[]): ProjectItem[] {
  const E = sdk.edits;
  const book = E.interchange.media;
  const names = E.bins.names();
  const notes = E.bins.notes();
  const used = new Map(book.list().map((e) => [e.uri, e]));
  const out = new Map<string, ProjectItem>();
  for (const a of assets) {
    const uri = a.meta?.uri;
    const kind = a.meta?.kind;
    if (!uri || out.has(uri) || (kind !== 'video' && kind !== 'audio' && kind !== 'image')) {
      continue;
    }
    const r = book.record(uri);
    out.set(uri, {
      key: uri,
      uri,
      kind,
      name: names[uri] ?? labelOf(a),
      thumb: a.meta?.thumbUri,
      duration: kind === 'image' ? undefined : Number(a.meta?.duration) || r.duration,
      width: a.meta?.width ?? r.width,
      height: a.meta?.height ?? r.height,
      fps: r.fps,
      start: r.start,
      reel: r.reel,
      used: used.get(uri)?.clips.length ?? 0,
      offline: book.offline(uri),
      record: r,
      notes: notes[uri] ?? {},
      asset: a,
    });
  }
  // What a template carries inside itself, such as the pop of the leader, isn't footage.
  for (const e of used.values()) {
    if (!out.has(e.uri) && !e.uri.startsWith('data:')) {
      const name = names[e.uri] ?? e.name;
      out.set(e.uri, {
        key: e.uri,
        uri: e.uri,
        kind: e.kind,
        name,
        duration: e.kind === 'image' ? undefined : e.duration,
        width: e.width,
        height: e.height,
        fps: e.fps,
        start: e.start,
        reel: e.reel,
        used: e.clips.length,
        offline: e.offline,
        record: book.record(e.uri),
        notes: notes[e.uri] ?? {},
        asset: {
          id: e.uri,
          label: name,
          meta: {
            uri: e.uri,
            kind: e.kind,
            ...(e.duration ? { duration: String(e.duration) } : {}),
            ...(e.width ? { width: e.width, height: e.height } : {}),
          },
          context: { sourceId: `ly.img.${e.kind}.upload` },
        } as unknown as CompleteAssetResult,
      });
    }
  }
  if (sdk.ui.hasFeature('sequences')) {
    for (const s of E.sequences.list()) {
      const key = sequenceKey(s.id);
      out.set(key, {
        key,
        kind: 'sequence',
        sequence: s.id,
        name: s.name,
        duration: s.duration,
        width: s.width,
        height: s.height,
        fps: sdk.engine.block.getFloat(sdk.engine.scene.get()!, 'scene/frameRate'),
        used: 0,
        offline: false,
        record: book.record(key),
        notes: notes[key] ?? {},
        asset: {
          id: key,
          label: s.name,
          meta: { kind: 'sequence' },
          payload: { sequence: s.id },
          context: { sourceId: SEQUENCES },
        } as unknown as CompleteAssetResult,
      });
    }
  }
  return [...out.values()];
}
/** Store files without putting them on the timeline. Returns their addresses. */
export async function importMedia(sdk: Mixframe, files: readonly File[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of files) {
    const kind =
      f.type.split('/')[0] ||
      (AUDIO.test(f.name) ? 'audio' : IMAGE.test(f.name) ? 'image' : EXT.test(f.name) ? 'video' : 'file');
    const source = `ly.img.${kind}.upload`;
    if (!sdk.engine.asset.findAllSources().includes(source)) {
      throw new EngineError(`${f.name} can't be added: that kind of file isn't supported here`);
    }
    const d = await upload(sdk, source, f);
    const uri = d.meta?.uri;
    if (typeof uri === 'string') {
      out.push(uri);
      sdk.edits.interchange.media.note(uri, { name: f.name, size: f.size });
    }
  }
  return out;
}
/** Put something dragged onto the timeline: an asset, or a copy of a sequence as one nested clip. */
export async function applyDropped(
  sdk: Mixframe,
  a: CompleteAssetResult,
): Promise<DesignBlockId | undefined> {
  if (a.context.sourceId === SEQUENCES) {
    return sdk.edits.sequences.insert((a.payload as unknown as { sequence: number }).sequence);
  }
  const id = await sdk.engine.asset.apply(a.context.sourceId, a as AssetResult);
  const name = a.meta?.uri && sdk.edits.bins.names()[a.meta.uri];
  if (id !== undefined && name) {
    for (const c of sdk.edits.cuts.linked(id)) {
      sdk.engine.block.setName(c, name);
    }
  }
  return id;
}

/** Something the project panel can show about an item. */
export interface Field {
  id: string;
  label: string;
  width: number;
  /** For sorting. */
  value: (i: ProjectItem) => string | number;
  text: (i: ProjectItem) => string;
  /** How it is changed, if it can be. */
  edit?: 'text' | 'tags' | 'label' | 'good';
  group: string;
}
/** `kind` until someone gives it a label: the color all clips of its kind have. */
export const labelOfItem = (i: ProjectItem): string => i.notes.label ?? 'kind';
export const labelColor = (i: ProjectItem): string =>
  i.notes.label ? colorOfLabel(i.notes.label) : `var(--clip-${i.kind === 'sequence' ? 'group' : i.kind})`;
const KINDS = { video: 'Video', audio: 'Audio', image: 'Still', sequence: 'Sequence' } as const;
const up = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());
export const showLength = (s?: number): string =>
  s ? `${Math.floor(s / 60)}:${(s % 60).toFixed(s < 60 ? 1 : 0).padStart(s < 60 ? 4 : 2, '0')}` : '';
const code = (i: ProjectItem, s: number): string => {
  const r = rateOf(i.fps ?? 30);
  return toTimecode(Math.round(s * r.fps), r);
};
const bytes = (n?: number): string =>
  !n
    ? ''
    : n < 1e6
      ? `${Math.round(n / 1e3)} KB`
      : n < 1e9
        ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`
        : `${(n / 1e9).toFixed(2)} GB`;
const day = (n?: number): string =>
  n ? new Date(n).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
const CODECS: Record<string, string> = {
  avc: 'H.264',
  hevc: 'H.265',
  vp9: 'VP9',
  vp8: 'VP8',
  av1: 'AV1',
  prores: 'ProRes',
  aac: 'AAC',
  mp3: 'MP3',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
};
const codec = (c?: string): string => (c ? (CODECS[c] ?? c.replace(/^pcm-(.*)$/, 'PCM $1')) : '');
const at = (r: number | null | undefined): number => r ?? -1;
const written = (
  id: 'comment' | 'description' | 'log' | 'scene' | 'shot',
  label: string,
  width: number,
): Field => ({
  id,
  label,
  width,
  edit: 'text',
  group: 'Notes',
  value: (i) => (i.notes[id] ?? '').toLowerCase(),
  text: (i) => i.notes[id] ?? '',
});
const fact = (
  id: string,
  label: string,
  width: number,
  group: string,
  value: (i: ProjectItem) => string | number | undefined,
  text: (i: ProjectItem) => string = (i) => String(value(i) ?? ''),
): Field => ({ id, label, width, group, value: (i) => value(i) ?? -1, text });
const bitrate = (i: ProjectItem): number | undefined =>
  i.record.size && i.duration ? (i.record.size * 8) / i.duration : undefined;
/** Built in, in the order people read them. */
export const FIELDS: readonly Field[] = [
  {
    id: 'label',
    label: 'Label',
    width: 86,
    edit: 'label',
    group: 'Notes',
    value: (i) => labelOfItem(i),
    text: (i) => (i.notes.label ? up(i.notes.label) : ''),
  },
  {
    id: 'good',
    label: 'Good',
    width: 52,
    edit: 'good',
    group: 'Notes',
    value: (i) => (i.notes.good === undefined ? 1 : i.notes.good ? 0 : 2),
    text: (i) => (i.notes.good === undefined ? '' : i.notes.good ? 'Good' : 'No good'),
  },
  {
    id: 'tags',
    label: 'Tags',
    width: 130,
    edit: 'tags',
    group: 'Notes',
    value: (i) => (i.notes.tags ?? []).join(' ').toLowerCase(),
    text: (i) => (i.notes.tags ?? []).join(', '),
  },
  written('comment', 'Comment', 160),
  written('description', 'Description', 160),
  written('log', 'Log note', 130),
  written('scene', 'Scene', 60),
  written('shot', 'Shot', 60),
  fact('type', 'Type', 72, 'File', (i) => KINDS[i.kind]),
  fact(
    'duration',
    'Length',
    62,
    'Media',
    (i) => i.duration,
    (i) => showLength(i.duration),
  ),
  fact(
    'fps',
    'Frame rate',
    74,
    'Picture',
    (i) => i.fps,
    (i) => (i.fps ? `${Math.round(i.fps * 1000) / 1000} fps` : ''),
  ),
  fact(
    'size',
    'Frame size',
    92,
    'Picture',
    (i) => (i.width ?? 0) * (i.height ?? 0),
    (i) => (i.width ? `${i.width} × ${i.height}` : ''),
  ),
  fact(
    'videoCodec',
    'Video codec',
    78,
    'Picture',
    (i) => i.record.videoCodec,
    (i) => codec(i.record.videoCodec),
  ),
  fact(
    'channels',
    'Audio channels',
    94,
    'Sound',
    (i) => i.record.channels,
    (i) =>
      i.record.channels
        ? (({ 1: 'Mono', 2: 'Stereo', 6: '5.1' } as Record<number, string>)[i.record.channels] ??
          String(i.record.channels))
        : '',
  ),
  fact(
    'sampleRate',
    'Sample rate',
    80,
    'Sound',
    (i) => i.record.sampleRate,
    (i) => (i.record.sampleRate ? `${i.record.sampleRate} Hz` : ''),
  ),
  fact(
    'audioCodec',
    'Audio codec',
    78,
    'Sound',
    (i) => i.record.audioCodec,
    (i) => codec(i.record.audioCodec),
  ),
  fact(
    'start',
    'Media start',
    86,
    'Media',
    (i) => i.start,
    (i) => (i.start === undefined ? '' : code(i, i.start)),
  ),
  fact(
    'end',
    'Media end',
    86,
    'Media',
    (i) => (i.duration && i.kind !== 'sequence' ? (i.start ?? 0) + i.duration : undefined),
    (i) => (i.duration && i.kind !== 'sequence' ? code(i, (i.start ?? 0) + i.duration) : ''),
  ),
  fact(
    'in',
    'In point',
    86,
    'Media',
    (i) => at(i.record.in),
    (i) => (i.record.in == null ? '' : code(i, i.record.in + (i.start ?? 0))),
  ),
  fact(
    'out',
    'Out point',
    86,
    'Media',
    (i) => at(i.record.out),
    (i) => (i.record.out == null ? '' : code(i, i.record.out + (i.start ?? 0))),
  ),
  fact(
    'reel',
    'Reel',
    80,
    'Media',
    (i) => (i.reel ?? '').toLowerCase(),
    (i) => i.reel ?? '',
  ),
  fact(
    'used',
    'Used',
    48,
    'File',
    (i) => i.used,
    (i) => (i.used ? `${i.used}×` : ''),
  ),
  fact(
    'added',
    'Date added',
    142,
    'File',
    (i) => i.record.added,
    (i) => day(i.record.added),
  ),
  fact(
    'fileSize',
    'File size',
    68,
    'File',
    (i) => i.record.size,
    (i) => bytes(i.record.size),
  ),
  fact('bitrate', 'Bit rate', 76, 'File', bitrate, (i) => {
    const b = bitrate(i);
    return b ? `${(b / 1e6).toFixed(1)} Mbps` : '';
  }),
  fact(
    'file',
    'File name',
    130,
    'File',
    (i) => (i.record.name ?? '').toLowerCase(),
    (i) => i.record.name ?? '',
  ),
  fact(
    'status',
    'Status',
    62,
    'File',
    (i) => (i.offline ? 1 : 0),
    (i) => (i.offline ? 'Offline' : 'Online'),
  ),
];
/** The built-in fields, then those this project adds. */
export const fieldsOf = (sdk: Mixframe): Field[] => [
  ...FIELDS,
  ...sdk.edits.bins.fields().map((f): Field => ({
    id: f.id,
    label: f.name,
    width: 110,
    edit: 'text',
    group: 'Yours',
    value: (i) => (i.notes.own?.[f.id] ?? '').toLowerCase(),
    text: (i) => i.notes.own?.[f.id] ?? '',
  })),
];
export function writeField(sdk: Mixframe, keys: readonly string[], f: Field, text: string): void {
  const v = text.trim();
  sdk.edits.bins.note(
    keys,
    f.id === 'tags'
      ? {
          tags: [
            ...new Set(
              v
                .split(/[,;]/)
                .map((x) => x.trim())
                .filter(Boolean),
            ),
          ],
        }
      : f.group === 'Yours'
        ? { own: { [f.id]: v } }
        : { [f.id]: v },
  );
}
