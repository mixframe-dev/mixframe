/** OpenTimelineIO, the open timeline format Premiere (25.6 on) and Resolve both read and write. */
import type { Cut, CutClip, CutFile, CutKey, CutPlace, CutTrack, CutTransition, Notes } from './model';
import { endOf, type CutMarker, markersOn, noteMarker } from './model';
import { literalFrames, type Rate, rateOf } from './time';

type Json = Record<string, any>;
const OURS = 'nle_editor';
/** OTIO readers tell 24 and 24.0 apart, and some refuse a whole file over it, so every number is written with a point. */
const WHOLE = new Set(['Display Type', 'Type']);
function write(v: unknown, pad = '', key = ''): string {
  if (typeof v === 'number') {
    return Number.isInteger(v) && !WHOLE.has(key) ? v.toFixed(1) : String(v);
  }
  if (v === null || typeof v !== 'object') {
    return JSON.stringify(v ?? null);
  }
  const inner = `${pad}  `;
  const list = Array.isArray(v)
    ? v.map((x) => write(x, inner))
    : Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => `${JSON.stringify(k)}: ${write(x, inner, k)}`);
  const [a, b] = Array.isArray(v) ? '[]' : '{}';
  return list.length ? `${a}\n${inner}${list.join(`,\n${inner}`)}\n${pad}${b}` : `${a}${b}`;
}
const time = (value: number, rate: number): Json => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value });
const range = (start: number, duration: number, rate: number): Json => ({
  OTIO_SCHEMA: 'TimeRange.1',
  start_time: time(start, rate),
  duration: time(duration, rate),
});
const base = (name: string): Json => ({ metadata: {}, name, effects: [], markers: [], enabled: true });

export function writeOtio(cut: Cut, pathOf: (f: CutFile) => string, notes: Notes): string {
  const { fps } = cut.rate;
  const F = (s: number): number => Math.round(s * fps);
  const start = cut.start ?? 0;
  const place = (p: CutPlace, f: CutFile | undefined): Json => {
    // Resolve fits every file to the frame first, so its zoom counts from there.
    const fit = f?.width && f.height ? Math.min(cut.width / f.width, cut.height / f.height) : 1;
    const zoom = p.scale / fit;
    const param = (id: string, v: number, d: number, min: number, max: number): Json => ({
      'Parameter ID': id,
      'Parameter Value': v,
      'Default Parameter Value': d,
      'Variant Type': 'Double',
      'Key Frames': {},
      minValue: min,
      maxValue: max,
    });
    return {
      OTIO_SCHEMA: 'Effect.1',
      name: 'Transform',
      effect_name: 'Resolve Effect',
      enabled: true,
      metadata: {
        Resolve_OTIO: {
          'Effect Name': 'Transform',
          Name: 'Transform',
          Enabled: true,
          'Display Type': 1,
          Type: 2,
          Parameters: [
            param('transformationZoomX', zoom, 1, 0, 100),
            param('transformationZoomY', zoom, 1, 0, 100),
            param('transformationPan', p.x, 0, -4, 4),
            param('transformationTilt', -p.y, 0, -4, 4),
            param('transformationRotationAngle', -p.rotation, 0, -360, 360),
          ],
        },
      },
    };
  };
  const plain = (p?: CutPlace, f?: CutFile): boolean =>
    !p ||
    (Math.abs(p.x) < 1e-4 &&
      Math.abs(p.y) < 1e-4 &&
      Math.abs(p.rotation) < 1e-3 &&
      !!f?.width &&
      Math.abs(p.scale - Math.min(cut.width / f.width, cut.height / f.height!)) < 1e-3);
  const item = (c: CutClip, frames: number): Json => {
    const keep: Json = {};
    for (const k of [
      'link',
      'place',
      'placeKeys',
      'opacityKeys',
      'gainKeys',
      'blend',
      'text',
      'color',
    ] as const) {
      if (c[k] !== undefined) {
        keep[k] = c[k];
      }
    }
    if (c.opacity !== 1) {
      keep.opacity = c.opacity;
    }
    if (c.gain !== 1) {
      keep.gain = c.gain;
    }
    const metadata = Object.keys(keep).length ? { [OURS]: keep } : {};
    const effects: Json[] = [];
    if (c.speed === 0) {
      effects.push({
        OTIO_SCHEMA: 'FreezeFrame.1',
        metadata: {},
        name: 'Freeze',
        effect_name: 'FreezeFrame',
        enabled: true,
        time_scalar: 0,
      });
    } else if (Math.abs(c.speed - 1) > 1e-6) {
      effects.push({
        OTIO_SCHEMA: 'LinearTimeWarp.1',
        metadata: {},
        name: 'Speed',
        effect_name: 'LinearTimeWarp',
        enabled: true,
        time_scalar: c.speed,
      });
    }
    if (c.nested) {
      return {
        OTIO_SCHEMA: 'Stack.1',
        ...base(c.name),
        metadata,
        effects,
        enabled: c.enabled,
        source_range: range(F(c.in), frames, fps),
        children: c.nested.tracks.map(row),
      };
    }
    const f = c.file;
    if (!f) {
      const kind = c.text ? 'Text' : 'SolidColor';
      return {
        OTIO_SCHEMA: 'Clip.2',
        ...base(c.name),
        metadata,
        effects,
        enabled: c.enabled,
        source_range: range(0, frames, fps),
        media_references: {
          DEFAULT_MEDIA: {
            OTIO_SCHEMA: 'GeneratorReference.1',
            metadata: {},
            name: c.name,
            available_range: null,
            available_image_bounds: null,
            generator_kind: kind,
            parameters: c.text ? { text: c.text.text } : { color: c.color },
          },
        },
        active_media_reference_key: 'DEFAULT_MEDIA',
      };
    }
    if (!plain(c.place, f)) {
      effects.push(place(c.place!, f));
    }
    const r = f.rate?.fps ?? fps;
    const from = Math.round((f.start ?? 0) * r);
    const source = from + Math.round(c.in * r * 1000) / 1000;
    if (Object.keys(f).length) {
      metadata[OURS] = {
        ...metadata[OURS],
        file: {
          id: f.id,
          name: f.name,
          kind: f.kind,
          uri: f.uri,
          reel: f.reel,
          width: f.width,
          height: f.height,
          channels: f.channels,
        },
      };
    }
    return {
      OTIO_SCHEMA: 'Clip.2',
      ...base(c.name),
      metadata,
      effects,
      enabled: c.enabled,
      markers: markersOn(c).map((m) => mark(m, from, r)),
      // The length is the clip's own; readers multiply by the speed.
      source_range: {
        OTIO_SCHEMA: 'TimeRange.1',
        start_time: time(source, r),
        duration: time(Math.round((frames / fps) * r * 1000) / 1000, r),
      },
      media_references: {
        DEFAULT_MEDIA: {
          OTIO_SCHEMA: 'ExternalReference.1',
          metadata: f.reel ? { reel: f.reel } : {},
          name: f.name,
          available_range:
            f.kind === 'image' || !f.duration ? null : range(from, Math.round(f.duration * r), r),
          available_image_bounds: null,
          target_url: pathOf(f),
        },
      },
      active_media_reference_key: 'DEFAULT_MEDIA',
    };
  };
  const mark = (m: CutMarker, from: number, r: number): Json => ({
    OTIO_SCHEMA: 'Marker.2',
    metadata: {},
    name: m.name,
    color: (m.color ?? 'yellow').startsWith('#') ? 'YELLOW' : (m.color ?? 'yellow').toUpperCase(),
    comment: m.note ?? '',
    marked_range: range(from + Math.round(m.time * r), Math.round(m.duration * r), r),
  });
  const transition = (t: CutTransition): Json => {
    if (t.kind !== 'dissolve') {
      notes.add(`Transitions other than a dissolve become a dissolve (${t.name})`);
    }
    return {
      OTIO_SCHEMA: 'Transition.1',
      metadata: { [OURS]: { kind: t.kind, name: t.name } },
      name: t.name,
      transition_type: 'SMPTE_Dissolve',
      in_offset: time(F(t.before), fps),
      out_offset: time(F(t.after), fps),
    };
  };
  const row = (t: CutTrack): Json => {
    const children: Json[] = [];
    let at = 0;
    t.clips.forEach((c) => {
      // The picture's stack already holds the sound inside.
      if (c.nested && t.kind === 'audio') {
        notes.add(
          'Check the sound inside nested sequences: editors differ in how they bring it in',
          c.name,
          c.start,
        );
        return;
      }
      const from = F(c.start);
      const to = F(endOf(c));
      if (from > at) {
        children.push({ OTIO_SCHEMA: 'Gap.1', ...base(''), source_range: range(0, from - at, fps) });
      }
      if (c.from) {
        children.push(transition(c.from));
      }
      children.push(item(c, to - from));
      if (c.out) {
        children.push(transition(c.out));
      }
      at = to;
    });
    return {
      OTIO_SCHEMA: 'Track.1',
      ...base(t.name),
      metadata: t.locked ? { [OURS]: { locked: true } } : {},
      enabled: t.enabled,
      kind: t.kind === 'audio' ? 'Audio' : 'Video',
      source_range: null,
      children,
    };
  };
  if (cut.tracks.some((t) => t.clips.some((c) => c.gain !== 1 || c.gainKeys))) {
    notes.add('OTIO has no sound levels: other editors will play clips at full level');
  }
  if (cut.tracks.some((t) => t.clips.some((c) => c.opacity !== 1 || c.opacityKeys || c.placeKeys))) {
    notes.add('OTIO has no opacity or movement: other editors won’t show them');
  }
  return write({
    OTIO_SCHEMA: 'Timeline.1',
    metadata: { [OURS]: { width: cut.width, height: cut.height, drop: cut.drop } },
    name: cut.name,
    // Resolve reads a drop-frame start as plain digits.
    global_start_time: time(literalFrames(F(start), cut.rate, cut.drop), fps),
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      ...base('tracks'),
      source_range: null,
      markers: cut.markers.map((m) => mark(m, 0, fps)),
      children: cut.tracks.map(row),
    },
  });
}

const seconds = (t: Json | null | undefined): number => (t ? t.value / (t.rate || 1) : 0);
const kindOf = (name: string, track: 'video' | 'audio'): CutFile['kind'] =>
  /\.(png|jpe?g|gif|webp|tiff?|bmp|psd|exr|dpx|svg)$/i.test(name)
    ? 'image'
    : track === 'audio' && !/\.(mp4|mov|mxf|mkv|webm|avi|m4v)$/i.test(name)
      ? 'audio'
      : 'video';
export const baseName = (path: string): string => {
  let p = path.split(/[?#]/)[0]!;
  if (/^\w+:/.test(p) || /%[\da-f]{2}/i.test(p)) {
    try {
      p = decodeURIComponent(p);
    } catch {
      /* A literal percent sign. */
    }
  }
  return p
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop()!;
};
export function readOtio(text: string, notes: Notes): Cut {
  let d: Json;
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error('This is not an OTIO file');
  }
  if (d.OTIO_SCHEMA?.startsWith('SerializableCollection')) {
    const all = (d.children ?? []).filter((c: Json) => c.OTIO_SCHEMA?.startsWith('Timeline'));
    if (all.length > 1) {
      notes.add(`The file has ${all.length} timelines. The first was used`);
    }
    d = all[0] ?? d;
  }
  if (!d.OTIO_SCHEMA?.startsWith('Timeline')) {
    throw new Error('This file has no timeline in it');
  }
  const ours: Json = d.metadata?.[OURS] ?? {};
  const schema = (x: Json): string => String(x?.OTIO_SCHEMA ?? '').split('.')[0]!;
  let fps = d.global_start_time?.rate as number | undefined;
  const guess = (n: Json): void => {
    if (fps) {
      return;
    }
    if (schema(n) === 'Gap') {
      fps = n.source_range?.duration?.rate;
    } else if (schema(n) === 'Transition') {
      fps = n.in_offset?.rate;
    }
    for (const c of n.children ?? []) {
      guess(c);
    }
  };
  guess(d.tracks);
  const first = (n: Json): number | undefined => {
    for (const c of n.children ?? []) {
      const r = schema(c) === 'Clip' ? c.source_range?.duration?.rate : first(c);
      if (r) {
        return r;
      }
    }
    return undefined;
  };
  const rate: Rate = rateOf(fps ?? first(d.tracks) ?? 24);
  const files = new Map<string, CutFile>();
  const size = { width: ours.width as number | undefined, height: ours.height as number | undefined };
  const refOf = (c: Json): Json | null =>
    c.media_references?.[c.active_media_reference_key ?? 'DEFAULT_MEDIA'] ?? c.media_reference ?? null;
  const lengthOf = (n: Json): number => {
    if (n.source_range) {
      return seconds(n.source_range.duration);
    }
    if (schema(n) === 'Clip') {
      return seconds(refOf(n)?.available_range?.duration);
    }
    const parts = (n.children ?? []).filter((c: Json) => schema(c) !== 'Transition').map(lengthOf);
    return schema(n) === 'Stack' ? Math.max(0, ...parts) : parts.reduce((a: number, b: number) => a + b, 0);
  };
  const speedOf = (n: Json): number => {
    let s = 1;
    for (const e of n.effects ?? []) {
      if (schema(e) === 'FreezeFrame') {
        s = 0;
      } else if (typeof e.time_scalar === 'number') {
        s *= e.time_scalar;
      } else if (/TimeEffect|TimeWarp/.test(schema(e))) {
        notes.add('A speed change could not be read', n.name);
      }
    }
    return s;
  };
  const moved = (c: Json, f?: CutFile): CutPlace | undefined => {
    const e = (c.effects ?? [])
      .map((x: Json) => x.metadata?.Resolve_OTIO)
      .find((m: Json) => m?.['Effect Name'] === 'Transform');
    if (!e) {
      return undefined;
    }
    const p = (id: string, or: number): number => {
      const v = (e.Parameters ?? []).find((x: Json) => x['Parameter ID'] === id)?.['Parameter Value'];
      return typeof v === 'number' ? v : or;
    };
    const w = size.width ?? 1920;
    const h = size.height ?? 1080;
    return {
      scale: p('transformationZoomX', 1) * (f?.width && f.height ? Math.min(w / f.width, h / f.height) : 1),
      x: p('transformationPan', 0),
      y: -p('transformationTilt', 0),
      rotation: -p('transformationRotationAngle', 0),
    };
  };
  const markOf = (m: Json, zero = 0): CutMarker => {
    const color = String(m.color ?? '').toLowerCase();
    const known = { pink: 'purple', magenta: 'purple', black: 'white' }[color] ?? color;
    return {
      name: m.name || m.comment || 'Marker',
      time: Math.max(0, seconds(m.marked_range?.start_time) - zero),
      duration: seconds(m.marked_range?.duration),
      ...(known ? { color: known } : {}),
      ...(m.comment && m.name ? { note: String(m.comment) } : {}),
    };
  };
  const tracks = (stack: Json): CutTrack[] => {
    const out: CutTrack[] = [];
    for (const n of stack.children ?? []) {
      out.push(
        schema(n) === 'Track'
          ? track(n)
          : track({ OTIO_SCHEMA: 'Track.1', kind: 'Video', name: '', children: [n] }),
      );
    }
    // Some programs list sound first.
    return [...out.filter((t) => t.kind === 'video'), ...out.filter((t) => t.kind === 'audio')];
  };
  const track = (n: Json): CutTrack => {
    const kind = n.kind === 'Audio' ? 'audio' : 'video';
    const clips: CutClip[] = [];
    let at = 0;
    let wait: CutTransition | null = null;
    let last: CutClip | null = null;
    for (const c of n.children ?? []) {
      const type = schema(c);
      if (type === 'Transition') {
        const m = c.metadata?.[OURS];
        const t: CutTransition = {
          kind:
            m?.kind ??
            (/dissolve/i.test(`${c.transition_type} ${c.name}`) || !c.transition_type ? 'dissolve' : 'other'),
          name: m?.name ?? (c.name || 'Dissolve'),
          before: seconds(c.in_offset),
          after: seconds(c.out_offset),
        };
        if (last) {
          last.out = t;
        } else {
          wait = t;
        }
        continue;
      }
      const duration = lengthOf(c);
      if (type === 'Gap') {
        at += duration;
        last = null;
        if (wait) {
          wait = null;
        }
        continue;
      }
      const keep: Json = c.metadata?.[OURS] ?? {};
      const speed = speedOf(c);
      const clip: CutClip = {
        name: c.name || '',
        start: at,
        duration,
        in: 0,
        speed,
        enabled: c.enabled !== false,
        opacity: keep.opacity ?? 1,
        gain: keep.gain ?? 1,
      };
      for (const k of [
        'link',
        'place',
        'placeKeys',
        'opacityKeys',
        'gainKeys',
        'blend',
        'text',
        'color',
      ] as const) {
        if (keep[k] !== undefined) {
          (clip as Json)[k] = keep[k];
        }
      }
      if (type === 'Stack' || type === 'Track') {
        clip.in = seconds(c.source_range?.start_time);
        clip.nested = {
          name: c.name || 'Nested',
          rate,
          drop: false,
          width: size.width ?? 0,
          height: size.height ?? 0,
          tracks: type === 'Stack' ? tracks(c) : [track(c)],
          markers: [],
        };
      } else {
        const ref = refOf(c);
        const path = ref?.target_url as string | undefined;
        const generator = schema(ref ?? {}) === 'GeneratorReference';
        if (generator) {
          if (!clip.text && !clip.color) {
            if (/text|title/i.test(ref!.generator_kind ?? '')) {
              clip.text = { text: String(ref!.parameters?.text ?? c.name) };
            } else if (Array.isArray(ref!.parameters?.color)) {
              clip.color = ref!.parameters.color;
            } else {
              notes.add(
                `A generated clip (${ref!.generator_kind || 'unknown'}) has no equivalent here`,
                clip.name,
                at,
              );
            }
          }
        } else {
          const info: Json = keep.file ?? {};
          const name = info.name ?? (path ? baseName(path) : ref?.name || c.name || 'Missing media');
          const id = info.id ?? path ?? name;
          const reel = info.reel ?? ref?.metadata?.reel ?? c.metadata?.cmx_3600?.reel;
          const r = ref?.available_range ?? null;
          let f = files.get(id);
          if (!f) {
            f = {
              id,
              name,
              kind: info.kind ?? kindOf(name, kind),
              ...(path ? { path } : {}),
              ...(info.uri ? { uri: info.uri } : {}),
              ...(info.width ? { width: info.width, height: info.height } : {}),
              ...(info.channels ? { channels: info.channels } : {}),
              ...(reel ? { reel: String(reel) } : {}),
            };
            if (r) {
              Object.assign(f, {
                duration: seconds(r.duration),
                rate: rateOf(r.start_time.rate),
                start: seconds(r.start_time),
              });
            }
            files.set(id, f);
          }
          clip.file = f;
          const from = seconds(c.source_range?.start_time ?? r?.start_time);
          if (r || f.kind === 'image') {
            for (const m of c.markers ?? []) {
              noteMarker(f, markOf(m, seconds(r?.start_time)));
            }
          }
          if (r) {
            clip.in = Math.max(0, from - seconds(r.start_time));
          } else {
            clip.in = from;
            clip.absolute = f.kind !== 'image';
          }
        }
        if (!clip.place) {
          const p = moved(c, clip.file);
          if (p) {
            clip.place = p;
          }
        }
        if (!clip.name) {
          clip.name = clip.file?.name ?? '';
        }
      }
      if (wait) {
        clip.from = wait;
        wait = null;
      }
      if (duration > 0) {
        clips.push(clip);
        last = clip;
      }
      at += duration;
    }
    return {
      kind,
      name: n.name ?? '',
      enabled: n.enabled !== false,
      locked: !!n.metadata?.[OURS]?.locked,
      clips,
    };
  };
  const g = d.global_start_time;
  const drop = !!ours.drop;
  const start = g ? (drop ? literalToTrue(g.value, rate) : g.value) / rate.fps : undefined;
  const list = tracks(d.tracks);
  const found = [...files.values()].find((f) => f.width);
  return {
    name: d.name || 'Timeline',
    rate,
    drop,
    width: size.width ?? found?.width ?? 0,
    height: size.height ?? found?.height ?? 0,
    ...(start !== undefined ? { start } : {}),
    tracks: list,
    markers: [
      ...(d.tracks.markers ?? []),
      ...(d.tracks.children ?? []).flatMap((t: Json) => t.markers ?? []),
    ].map((m: Json) => markOf(m)),
  };
}
function literalToTrue(value: number, r: Rate): number {
  const minutes = Math.floor(value / (r.base * 60));
  return value - (r.base / 15) * (minutes - Math.floor(minutes / 10));
}
export type { CutKey };
