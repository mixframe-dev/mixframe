/** Final Cut Pro 7 XML, which Premiere, Resolve and most older tools read. Timing rules follow what Premiere does with it. */
import type { Cut, CutClip, CutFile, CutKey, CutPlace, CutTrack, CutTransition, Notes } from './model';
import { endOf, type CutMarker, markersOn, noteMarker } from './model';
import { baseName } from './otio';
import { fromTimecode, type Rate, rateOf, toTimecode } from './time';
import { h, kid, kids, type Node, numberOf, parseXml, print, type Tag, textOf } from '../../core/files/xml';

const BLENDS: Record<string, string> = {
  Normal: 'normal',
  Multiply: 'multiply',
  Screen: 'screen',
  Overlay: 'overlay',
  LinearDodge: 'add',
  Subtract: 'subtract',
  Difference: 'difference',
  Darken: 'darken',
  Lighten: 'lighten',
  HardLight: 'hardlight',
  SoftLight: 'softlight',
};
const n4 = (v: number): number => Math.round(v * 1e4) / 1e4;
/** Addresses always start `file://localhost/`, with everything unusual percent-encoded. */
const address = (path: string): string =>
  `file://localhost/${path
    .replace(/^file:\/\/(localhost)?/, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .map((p) => encodeURIComponent(p).replace(/%3A/g, ':'))
    .join('/')}`;

export function writeXmeml(cut: Cut, pathOf: (f: CutFile) => string, notes: Notes): string {
  const written = new Set<string>();
  const fileIds = new Map<string, string>();
  let serial = 0;
  const nests = new Map<Cut, string>();
  const inner = (c: Cut): Tag => {
    const known = nests.get(c);
    if (known) {
      return h('sequence', { $: { id: known } });
    }
    const id = `sequence-${++serial}`;
    nests.set(c, id);
    return sequence(c, id);
  };
  const sequence = (cut: Cut, id: string): Tag => {
    const { rate } = cut;
    const F = (s: number): number => Math.round(s * rate.fps);
    const rateTag = (r: Rate = rate): Tag =>
      h('rate', h('timebase', r.base), h('ntsc', r.ntsc ? 'TRUE' : 'FALSE'));
    const fileTag = (f: CutFile): Tag => {
      let key = fileIds.get(f.id);
      if (!key) {
        fileIds.set(f.id, (key = `file-${fileIds.size + 1}`));
      }
      if (written.has(f.id)) {
        return h('file', { $: { id: key } });
      }
      written.add(f.id);
      const r = f.rate ?? rate;
      const from = Math.round((f.start ?? 0) * r.fps);
      return h(
        'file',
        { $: { id: key } },
        h('name', f.name),
        h('pathurl', address(pathOf(f))),
        rateTag(r),
        f.kind !== 'image' && f.duration ? h('duration', Math.round(f.duration * r.fps)) : null,
        h(
          'timecode',
          rateTag(r),
          h('string', toTimecode(from, r)),
          h('frame', from),
          h('displayformat', toTimecode(0, r).includes(';') ? 'DF' : 'NDF'),
          f.reel ? h('reel', h('name', f.reel)) : null,
        ),
        h(
          'media',
          f.kind === 'audio'
            ? null
            : h(
                'video',
                f.kind !== 'image' && f.duration ? h('duration', Math.round(f.duration * r.fps)) : null,
                h(
                  'samplecharacteristics',
                  rateTag(r),
                  h('width', f.width ?? cut.width),
                  h('height', f.height ?? cut.height),
                  h('pixelaspectratio', 'square'),
                ),
              ),
          f.kind === 'image' || f.channels === 0
            ? null
            : h(
                'audio',
                h('samplecharacteristics', h('depth', 16), h('samplerate', f.sampleRate ?? 48000)),
                h('channelcount', f.channels ?? 2),
              ),
        ),
      );
    };
    const filter = (name: string, id: string, media: string, ...params: Tag[]): Tag =>
      h(
        'filter',
        h(
          'effect',
          h('name', name),
          h('effectid', id),
          h('effectcategory', id),
          h('effecttype', id === 'audiolevels' ? 'filter' : 'motion'),
          h('mediatype', media),
          ...params,
        ),
      );
    const param = (
      id: string,
      name: string,
      value: number | string | Tag,
      limits: [number, number] | null,
      keys?: { when: number; value: number | Tag }[],
    ): Tag =>
      h(
        'parameter',
        h('parameterid', id),
        h('name', name),
        limits ? h('valuemin', limits[0]) : null,
        limits ? h('valuemax', limits[1]) : null,
        typeof value === 'object' ? { ...value, tag: 'value' } : h('value', value),
        ...(keys ?? []).map((k) =>
          h(
            'keyframe',
            h('when', k.when),
            typeof k.value === 'object' ? { ...k.value, tag: 'value' } : h('value', k.value),
          ),
        ),
      );
    const point = (p: CutPlace): Tag => h('value', h('horiz', n4(p.x)), h('vert', n4(p.y)));
    const mark = (m: CutMarker, speed: number): Tag =>
      h(
        'marker',
        h('comment', m.note ?? ''),
        h('name', m.name),
        h('in', F(m.time / speed)),
        h('out', m.duration ? F((m.time + m.duration) / speed) : -1),
      );
    const inOf = (c: CutClip): number => {
      if (c.speed > 0) {
        return Math.round((c.in / c.speed) * rate.fps);
      }
      if (c.speed === 0) {
        return F(c.in);
      }
      // Played backwards, the file is counted from its end.
      return Math.round((((c.file?.duration ?? 0) - c.in) / -c.speed) * rate.fps);
    };
    const filters = (c: CutClip, media: 'video' | 'audio', from: number, length: number): Tag[] => {
      const out: Tag[] = [];
      const when = (t: number): number => from + F(t);
      if (Math.abs(c.speed - 1) > 1e-6) {
        out.push(
          filter(
            'Time Remap',
            'timeremap',
            media,
            param('variablespeed', 'variablespeed', c.speed === 0 ? 1 : 0, [0, 1]),
            param('speed', 'speed', c.speed === 0 ? 100 : n4(Math.abs(c.speed) * 100), [-100000, 100000]),
            h(
              'parameter',
              h('parameterid', 'reverse'),
              h('name', 'reverse'),
              h('value', c.speed < 0 ? 'TRUE' : 'FALSE'),
            ),
            ...(c.speed === 0
              ? [
                  h(
                    'parameter',
                    h('parameterid', 'graphdict'),
                    h('name', 'graphdict'),
                    h('valuemin', 0),
                    h('valuemax', F(c.file?.duration ?? 0)),
                    h('value', 0),
                    h('keyframe', h('when', 0), h('value', from)),
                    h('keyframe', h('when', length), h('value', from)),
                  ),
                ]
              : []),
          ),
        );
      }
      if (media === 'audio') {
        if (c.gain !== 1 || c.gainKeys) {
          out.push(
            filter(
              'Audio Levels',
              'audiolevels',
              'audio',
              param(
                'level',
                'Level',
                n4(c.gainKeys?.[0]?.value ?? c.gain),
                [0, 3.98109],
                c.gainKeys?.map((k) => ({ when: when(k.time), value: n4(k.value) })),
              ),
            ),
          );
        }
        return out;
      }
      if (c.place) {
        const p = c.place;
        const keys = c.placeKeys;
        const turn = (k: 'scale' | 'rotation', by: number) =>
          keys?.map((x) => ({ when: when(x.time), value: n4(x[k] * by) }));
        out.push(
          filter(
            'Basic Motion',
            'basic',
            'video',
            param('scale', 'Scale', n4(p.scale * 100), [0, 1000], turn('scale', 100)),
            param('rotation', 'Rotation', n4(p.rotation), [-8640, 8640], turn('rotation', 1)),
            param(
              'center',
              'Center',
              point(p),
              null,
              keys?.map((x) => ({ when: when(x.time), value: point(x) })),
            ),
            param('centerOffset', 'Anchor Point', point({ scale: 1, x: 0, y: 0, rotation: 0 }), null),
          ),
        );
      }
      if (c.opacity !== 1 || c.opacityKeys) {
        out.push(
          filter(
            'Opacity',
            'opacity',
            'video',
            param(
              'opacity',
              'opacity',
              n4((c.opacityKeys?.[0]?.value ?? c.opacity) * 100),
              [0, 100],
              c.opacityKeys?.map((k) => ({ when: when(k.time), value: n4(k.value * 100) })),
            ),
          ),
        );
      }
      return out;
    };
    // Every clip gets its id first, so links can point both ways. Stereo sound takes a pair of tracks.
    interface Row {
      kind: 'video' | 'audio';
      track: CutTrack;
      half: number;
      ids: string[];
    }
    const count = { video: 0, audio: 0 };
    const rows: (Row & { index: number })[] = [];
    const links = new Map<string, { id: string; kind: string; track: number; clip: number }[]>();
    for (const t of cut.tracks) {
      for (const half of t.kind === 'audio' && t.clips.some((c) => (c.file?.channels ?? 2) !== 1)
        ? [0, 1]
        : [0]) {
        const row = {
          kind: t.kind,
          track: t,
          half,
          index: ++count[t.kind],
          ids: t.clips.map(() => `clipitem-${++serial}`),
        };
        rows.push(row);
        t.clips.forEach((c, i) => {
          const key = c.link ?? (t.kind === 'audio' ? `${row.index - half}:${i}` : null);
          if (key) {
            links.set(key, [
              ...(links.get(key) ?? []),
              { id: row.ids[i]!, kind: t.kind, track: row.index, clip: i + 1 },
            ]);
          }
        });
      }
    }
    const generator = (c: CutClip, start: number, end: number): Tag => {
      const t = c.text;
      const color = (v: [number, number, number, number]): Tag =>
        h(
          'value',
          h('alpha', Math.round(v[3] * 255)),
          h('red', Math.round(v[0] * 255)),
          h('green', Math.round(v[1] * 255)),
          h('blue', Math.round(v[2] * 255)),
        );
      const p = (id: string, name: string, value: string | number | Tag): Tag =>
        h(
          'parameter',
          h('parameterid', id),
          h('name', name),
          typeof value === 'object' ? value : h('value', value),
        );
      return h(
        'generatoritem',
        h('name', c.name),
        h('duration', end - start),
        rateTag(),
        h('start', start),
        h('end', end),
        h('in', 0),
        h('out', end - start),
        h('enabled', c.enabled ? 'TRUE' : 'FALSE'),
        h('anamorphic', 'FALSE'),
        h('alphatype', t ? 'black' : 'none'),
        t
          ? h(
              'effect',
              h('name', 'Text'),
              h('effectid', 'Text'),
              h('effectcategory', 'Text'),
              h('effecttype', 'generator'),
              h('mediatype', 'video'),
              p('str', 'Text', t.text),
              p('fontname', 'Font', t.font ?? 'Helvetica'),
              p('fontsize', 'Size', Math.round(t.size ?? 48)),
              p('fontalign', 'Alignment', { left: 1, center: 2, right: 3 }[t.align ?? 'center']),
              p('fontcolor', 'Font Color', color(t.color ?? [1, 1, 1, 1])),
            )
          : h(
              'effect',
              h('name', 'Color'),
              h('effectid', 'Color'),
              h('effectcategory', 'Matte'),
              h('effecttype', 'generator'),
              h('mediatype', 'video'),
              p('fillcolor', 'Color', color(c.color!)),
            ),
        ...filters(c, 'video', 0, end - start),
      );
    };
    const shift = (t: CutTransition, at: number, black: 'in' | 'out' | null): Tag => {
      if (t.kind === 'other') {
        notes.add(`“${t.name}” becomes a cross dissolve`);
      }
      const wipe = t.kind === 'wipe';
      const dip = t.kind === 'black' || t.kind === 'white';
      const name = wipe ? 'Edge Wipe' : dip ? 'Dip to Color Dissolve' : 'Cross Dissolve';
      return h(
        'transitionitem',
        h('start', at - F(t.before)),
        h('end', at + F(t.after)),
        h('alignment', black === 'in' ? 'start-black' : black === 'out' ? 'end-black' : 'center'),
        rateTag(),
        h(
          'effect',
          h('name', name),
          h('effectid', name),
          h('effectcategory', wipe ? 'Wipe' : 'Dissolve'),
          h('effecttype', 'transition'),
          h('mediatype', 'video'),
          h('wipecode', 0),
          h('wipeaccuracy', 100),
          h('startratio', 0),
          h('endratio', 1),
          h('reverse', 'FALSE'),
          dip
            ? h(
                'parameter',
                h('parameterid', 'color'),
                h('name', 'Color'),
                h(
                  'value',
                  h('alpha', 255),
                  ...['red', 'green', 'blue'].map((k) => h(k, t.kind === 'white' ? 255 : 0)),
                ),
              )
            : null,
        ),
      );
    };
    const body = (r: Row & { index: number }): Tag => {
      const t = r.track;
      const stereo = t.kind === 'audio' && rows.some((x) => x.track === t && x.half === 1);
      const items = t.clips.flatMap((c, i): Tag[] => {
        const start = F(c.start);
        const end = F(endOf(c));
        const next = t.clips[i + 1];
        const joined = !!next && Math.abs(next.start - endOf(c)) < 0.5 / rate.fps;
        const before = i > 0 ? t.clips[i - 1]! : null;
        const sound = t.kind === 'audio';
        const a =
          c.from ?? (before?.out && Math.abs(endOf(before) - c.start) < 0.5 / rate.fps ? before.out : null);
        const around = (x: Tag): Tag[] => [
          ...(c.from && !sound ? [shift({ ...c.from, before: 0 }, start, 'in')] : []),
          x,
          ...(c.out && !sound
            ? [shift(joined ? c.out : { ...c.out, after: 0 }, end, joined ? null : 'out')]
            : []),
        ];
        if (!c.file && !c.nested) {
          return around(generator(c, start, end));
        }
        const from = c.nested ? F(c.in) : inOf(c);
        const length = end - start;
        const group = links.get(c.link ?? (sound ? `${r.index - r.half}:${i}` : '')) ?? [];
        // A clip's edge is left open (-1) where a transition covers it.
        const open = (x: CutTransition | null | undefined, out: number): number => (x && !sound ? -1 : out);
        const s = open(a, start);
        const e = open(c.out, end);
        const lead = s === -1 && !c.from ? F(a!.before) : 0;
        const tail = e === -1 && joined ? F(c.out!.after) : 0;
        return around(
          h(
            'clipitem',
            {
              $: {
                id: r.ids[i]!,
                ...(stereo ? { premiereChannelType: (c.file?.channels ?? 2) === 1 ? 'mono' : 'stereo' } : {}),
              },
            },
            h('name', c.name),
            h('enabled', c.enabled ? 'TRUE' : 'FALSE'),
            c.nested
              ? h('duration', F(Math.max(0, ...c.nested.tracks.flatMap((x) => x.clips.map(endOf)))))
              : c.file!.duration
                ? h('duration', Math.round((c.file!.duration / (Math.abs(c.speed) || 1)) * rate.fps))
                : null,
            rateTag(),
            h('start', s),
            h('end', e),
            h('in', Math.max(0, from - lead)),
            h('out', Math.max(0, from - lead) + Math.min(lead, from) + length + tail),
            c.file?.kind === 'image' ? h('stillframe', 'TRUE') : null,
            sound || !c.blend ? null : h('compositemode', BLENDS[c.blend] ?? 'normal'),
            c.nested ? inner(c.nested) : fileTag(c.file!),
            sound
              ? h(
                  'sourcetrack',
                  h('mediatype', 'audio'),
                  h('trackindex', Math.min(r.half + 1, c.file?.channels || 2)),
                )
              : null,
            ...(c.speed > 0 ? markersOn(c).map((m) => mark(m, c.speed)) : []),
            ...filters(c, t.kind, from, length),
            ...(group.length > 1
              ? group.map((l) =>
                  h(
                    'link',
                    h('linkclipref', l.id),
                    h('mediatype', l.kind),
                    h('trackindex', l.track),
                    h('clipindex', l.clip),
                  ),
                )
              : []),
          ),
        );
      });
      return h(
        'track',
        {
          $: stereo
            ? { currentExplodedTrackIndex: r.half, totalExplodedTrackCount: 2, premiereTrackType: 'Stereo' }
            : t.name
              ? { 'MZ.TrackName': t.name }
              : {},
        },
        ...items,
        h('enabled', t.enabled ? 'TRUE' : 'FALSE'),
        h('locked', t.locked ? 'TRUE' : 'FALSE'),
        t.kind === 'audio' ? h('outputchannelindex', r.half + 1) : null,
      );
    };
    const from = F(cut.start ?? 0);
    const total = F(Math.max(0, ...cut.tracks.flatMap((t) => t.clips.map(endOf))));
    const v = rows.filter((r) => r.kind === 'video').map(body);
    const a = rows.filter((r) => r.kind === 'audio').map(body);
    return h(
      'sequence',
      { $: { id } },
      h('name', cut.name),
      h('duration', total),
      rateTag(),
      h(
        'timecode',
        rateTag(),
        h('string', toTimecode(from, rate, cut.drop)),
        h('frame', from),
        h('displayformat', cut.drop ? 'DF' : 'NDF'),
      ),
      h(
        'media',
        h(
          'video',
          h(
            'format',
            h(
              'samplecharacteristics',
              rateTag(),
              h('width', cut.width),
              h('height', cut.height),
              h('anamorphic', 'FALSE'),
              h('pixelaspectratio', 'square'),
              h('fielddominance', 'none'),
            ),
          ),
          ...v,
        ),
        h(
          'audio',
          h('numOutputChannels', 2),
          h('format', h('samplecharacteristics', h('depth', 16), h('samplerate', 48000))),
          ...a,
        ),
      ),
      ...cut.markers.map((m) => mark(m, 1)),
    );
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n${print(h('xmeml', { $: { version: 5 } }, sequence(cut, 'sequence-1')))}\n`;
}

const marker = (m: Node, fps: number): CutMarker => {
  const a = numberOf(m, 'in') ?? 0;
  const b = numberOf(m, 'out') ?? -1;
  const name = textOf(m, 'name');
  const note = textOf(m, 'comment');
  return {
    name: name || note || 'Marker',
    time: a / fps,
    duration: b > a ? (b - a) / fps : 0,
    ...(name && note ? { note } : {}),
  };
};
export function readXmeml(text: string, notes: Notes): Cut {
  const root = parseXml(text);
  if (root.name === 'fcpxml') {
    throw new Error(
      'This is the newer Final Cut Pro X format. Export “Final Cut Pro XML” from Premiere or Resolve, or an OTIO or EDL file, instead',
    );
  }
  if (root.name !== 'xmeml') {
    throw new Error('This XML file is not a timeline');
  }
  const defs = new Map<string, Node>();
  const sequences: Node[] = [];
  const scan = (n: Node, inside: boolean): void => {
    if (n.attrs.id && n.children.length && (n.name === 'file' || n.name === 'sequence')) {
      const key = `${n.name}:${n.attrs.id}`;
      if (!defs.has(key)) {
        defs.set(key, n);
      }
    }
    const seq = n.name === 'sequence' && !!kid(n, 'media');
    if (seq && !inside) {
      sequences.push(n);
    }
    for (const c of n.children) {
      scan(c, inside || seq);
    }
  };
  scan(root, false);
  const full = (n: Node): Node => (n.children.length ? n : (defs.get(`${n.name}:${n.attrs.id}`) ?? n));
  // A project export can hold every sequence and bin. The one with the most clips is the edit.
  const weight = (n: Node): number =>
    (n.name === 'clipitem' ? 1 : 0) + n.children.reduce((s, c) => s + weight(c), 0);
  const main = [...sequences].sort((a, b) => weight(b) - weight(a))[0];
  if (!main) {
    throw new Error('This file has no timeline in it');
  }
  if (sequences.length > 1) {
    notes.add(`The file has ${sequences.length} timelines. “${textOf(main, 'name')}” was used`);
  }
  const rateFrom = (n: Node | undefined, or: Rate): Rate => {
    const base = numberOf(n, 'rate/timebase');
    return base ? rateOf(/true/i.test(textOf(n, 'rate/ntsc') ?? '') ? (base * 1000) / 1001 : base) : or;
  };
  const files = new Map<string, CutFile>();
  const fileFrom = (ref: Node, kind: 'video' | 'audio', or: Rate): CutFile => {
    const n = full(ref);
    const id = ref.attrs.id ?? textOf(n, 'pathurl') ?? textOf(n, 'name') ?? '';
    let f = files.get(id);
    if (f) {
      return f;
    }
    const path = textOf(n, 'pathurl');
    const name = textOf(n, 'name') || (path ? baseName(path) : 'Missing media');
    const r = rateFrom(n, or);
    const length = numberOf(n, 'duration');
    const video = kid(n, 'media/video');
    const audio = kids(kid(n, 'media'), 'audio');
    const size = kid(video, 'samplecharacteristics');
    const tc = kid(n, 'timecode');
    const frame = numberOf(tc, 'frame');
    const string = textOf(tc, 'string');
    const tr = rateFrom(tc, r);
    const channels = audio.length
      ? Math.max(audio.length, ...audio.map((a) => numberOf(a, 'channelcount') ?? 0))
      : undefined;
    const hasName = /\.\w{2,5}$/.test(name) || !path ? name : baseName(path);
    f = {
      id,
      name: hasName,
      kind: /\.(png|jpe?g|gif|webp|tiff?|bmp|psd|exr|dpx)$/i.test(hasName)
        ? 'image'
        : video
          ? 'video'
          : audio.length
            ? 'audio'
            : kind,
      rate: r,
      ...(path ? { path } : {}),
      ...(length ? { duration: length / r.fps } : {}),
    };
    if (tc) {
      try {
        f.start = (frame ?? fromTimecode(string!, tr, textOf(tc, 'displayformat') === 'DF')) / tr.fps;
      } catch {
        /* No usable timecode. */
      }
    }
    const reel = textOf(tc, 'reel/name');
    const w = numberOf(size, 'width');
    const hh = numberOf(size, 'height');
    if (reel) {
      f.reel = reel;
    }
    if (w && hh) {
      f.width = w;
      f.height = hh;
    }
    if (channels) {
      f.channels = channels;
    }
    files.set(id, f);
    return f;
  };
  const effects = (n: Node): Node[] =>
    kids(n, 'filter')
      .filter((f) => !/false/i.test(textOf(f, 'enabled') ?? ''))
      .map((f) => kid(f, 'effect'))
      .filter((e): e is Node => !!e);
  const params = (e: Node): Map<string, Node> =>
    new Map(
      kids(e, 'parameter').map((p) => [
        (textOf(p, 'parameterid') || textOf(p, 'name') || '').toLowerCase(),
        p,
      ]),
    );
  const read = (seq: Node): Cut => {
    const rate = rateFrom(seq, rateOf(30));
    const video = kid(seq, 'media/video');
    const form = kid(video, 'format/samplecharacteristics');
    const width = numberOf(form, 'width') ?? 1920;
    const height = numberOf(form, 'height') ?? 1080;
    const one = (
      item: Node,
      kind: 'video' | 'audio',
      start: number,
      end: number,
      shiftIn: number,
    ): CutClip => {
      const r = rateFrom(item, rate);
      const fx = effects(item);
      const generator = item.name === 'generatoritem';
      const ref = kid(item, 'file');
      const nested = kid(item, 'sequence');
      const duration = (end - start) / rate.fps;
      const c: CutClip = {
        name: textOf(item, 'name') ?? '',
        start: start / rate.fps,
        duration,
        in: 0,
        speed: 1,
        enabled: !/false/i.test(textOf(item, 'enabled') ?? ''),
        opacity: 1,
        gain: 1,
      };
      let from = Math.max(0, (numberOf(item, 'in') ?? 0) + shiftIn);
      const zero = numberOf(item, 'in') ?? 0;
      const keysOf = (p: Node | undefined): { time: number; node: Node }[] =>
        kids(p, 'keyframe').map((k) => ({
          time: ((numberOf(k, 'when') ?? 0) - zero - shiftIn) / r.fps,
          node: k,
        }));
      const numbers = (p: Node | undefined, by: number): CutKey[] | undefined => {
        const l = keysOf(p).map((k) => ({ time: k.time, value: (numberOf(k.node, 'value') ?? 0) * by }));
        return l.length > 1 ? l : undefined;
      };
      for (const e of fx) {
        const id = (textOf(e, 'effectid') ?? '').toLowerCase();
        const p = params(e);
        const v = (k: string, or: number): number => numberOf(p.get(k), 'value') ?? or;
        if (id === 'timeremap') {
          const graph = keysOf(p.get('graphdict'));
          const variable = v('variablespeed', 0) !== 0;
          const back = /true/i.test(textOf(p.get('reverse'), 'value') ?? '');
          if (variable && graph.length > 1) {
            const values = kids(p.get('graphdict'), 'keyframe').map(
              (k) => [numberOf(k, 'when') ?? 0, numberOf(k, 'value') ?? 0] as const,
            );
            const [a, b] = [values[0]!, values[values.length - 1]!];
            c.speed = Math.abs(a[1] - b[1]) < 1e-3 ? 0 : (b[1] - a[1]) / Math.max(1, b[0] - a[0]);
            if (c.speed !== 0) {
              notes.add('A speed ramp was flattened to its average', c.name, c.start);
            }
            if (c.speed === 0) {
              from = a[1];
            }
          } else {
            c.speed = (v('speed', 100) / 100) * (back ? -1 : 1);
          }
        } else if (id === 'audiolevels') {
          c.gain = v('level', 1);
          const k = numbers(p.get('level'), 1);
          if (k) {
            c.gainKeys = k;
          }
        } else if (id === 'opacity') {
          c.opacity = v('opacity', 100) / 100;
          const k = numbers(p.get('opacity'), 0.01);
          if (k) {
            c.opacityKeys = k;
          }
        } else if (id === 'basic') {
          const center = (n: Node | undefined): { x: number; y: number } => ({
            x: numberOf(n, 'value/horiz') ?? 0,
            y: numberOf(n, 'value/vert') ?? 0,
          });
          c.place = { scale: v('scale', 100) / 100, rotation: v('rotation', 0), ...center(p.get('center')) };
          const lists = ['scale', 'rotation', 'center'].map((k) => keysOf(p.get(k))) as [
            ReturnType<typeof keysOf>,
            ReturnType<typeof keysOf>,
            ReturnType<typeof keysOf>,
          ];
          const times = [
            ...new Set(
              lists
                .filter((l) => l.length > 1)
                .flat()
                .map((k) => k.time),
            ),
          ].sort((a, b) => a - b);
          const along = (
            l: { time: number; node: Node }[],
            get: (n: Node) => number,
            still: number,
            t: number,
          ): number => {
            if (l.length < 2) {
              return still;
            }
            const i = l.findIndex((k) => k.time > t);
            if (i === 0) {
              return get(l[0]!.node);
            }
            if (i < 0) {
              return get(l[l.length - 1]!.node);
            }
            const a = l[i - 1]!;
            const b = l[i]!;
            return (
              get(a.node) + ((get(b.node) - get(a.node)) * (t - a.time)) / Math.max(1e-9, b.time - a.time)
            );
          };
          if (times.length > 1) {
            c.placeKeys = times.map((t) => ({
              time: t,
              scale: along(lists[0], (n) => (numberOf(n, 'value') ?? 100) / 100, c.place!.scale, t),
              rotation: along(lists[1], (n) => numberOf(n, 'value') ?? 0, c.place!.rotation, t),
              x: along(lists[2], (n) => center(n).x, c.place!.x, t),
              y: along(lists[2], (n) => center(n).y, c.place!.y, t),
            }));
          }
        } else if (id === 'graphicandtype') {
          notes.add(
            'Titles made in Premiere arrive empty: the file doesn’t hold their text in a readable form',
            c.name,
            c.start,
          );
        } else {
          notes.add(
            textOf(e, 'name') || id
              ? `The effect “${textOf(e, 'name') || id}” was left out`
              : 'An unnamed effect was left out',
            c.name,
            c.start,
          );
        }
      }
      const mode = textOf(item, 'compositemode');
      const blend = Object.entries(BLENDS).find(([, x]) => x === mode)?.[0];
      if (blend && blend !== 'Normal') {
        c.blend = blend;
      }
      if (generator) {
        const e = kid(item, 'effect');
        const p = e ? params(e) : new Map<string, Node>();
        const color = (n: Node | undefined): [number, number, number, number] | undefined => {
          const v = kid(n, 'value');
          return v
            ? ((
                [
                  ['red', 0],
                  ['green', 0],
                  ['blue', 0],
                  ['alpha', 255],
                ] as const
              ).map(([k, or]) => (numberOf(v, k) ?? or) / 255) as never)
            : undefined;
        };
        const words = textOf(p.get('str'), 'value');
        if (words) {
          c.text = {
            text: words,
            font: textOf(p.get('fontname'), 'value'),
            size: numberOf(p.get('fontsize'), 'value'),
            color: color(p.get('fontcolor')),
            align: (['left', 'center', 'right'] as const)[(numberOf(p.get('fontalign'), 'value') ?? 2) - 1],
          };
        } else if (p.has('fillcolor')) {
          c.color = color(p.get('fillcolor'));
        } else {
          notes.add(
            `The generator “${textOf(e, 'name') ?? 'unknown'}” has no equivalent here`,
            c.name,
            c.start,
          );
        }
      } else if (nested) {
        c.in = from / r.fps;
        const n = full(nested);
        c.nested = kid(n, 'media') ? read(n) : undefined;
        if (!c.nested) {
          notes.add('A nested sequence is missing from the file', c.name, c.start);
        }
      } else if (ref) {
        const f = (c.file = fileFrom(ref, kind, r));
        c.in =
          c.speed > 0
            ? (from / r.fps) * c.speed
            : c.speed === 0
              ? from / r.fps
              : Math.max(0, (f.duration ?? 0) - (from / r.fps) * -c.speed);
        if (f.kind === 'image') {
          c.in = 0;
        }
      }
      return c;
    };
    const track = (n: Node, kind: 'video' | 'audio'): CutTrack => {
      const items = n.children.filter((c) =>
        ['clipitem', 'generatoritem', 'transitionitem'].includes(c.name),
      );
      const clips: CutClip[] = [];
      const cutIn = (t: Node): number => {
        const s = numberOf(t, 'start') ?? 0;
        const e = numberOf(t, 'end') ?? 0;
        const a = textOf(t, 'alignment') ?? 'center';
        return a.startsWith('start') ? s : a.startsWith('end') ? e : Math.round((s + e) / 2);
      };
      const shiftOf = (t: Node, at: number): CutTransition => {
        const name = textOf(t, 'effect/name') ?? 'Cross Dissolve';
        const color = kids(kid(t, 'effect'), 'parameter').find((p) => textOf(p, 'parameterid') === 'color');
        return {
          name,
          kind: /dip/i.test(name)
            ? (numberOf(color, 'value/red') ?? 0) > 127
              ? 'white'
              : 'black'
            : /dissolve|fade/i.test(name)
              ? 'dissolve'
              : /wipe/i.test(name)
                ? 'wipe'
                : 'other',
          before: (at - (numberOf(t, 'start') ?? at)) / rate.fps,
          after: ((numberOf(t, 'end') ?? at) - at) / rate.fps,
        };
      };
      items.forEach((item, i) => {
        if (item.name === 'transitionitem') {
          return;
        }
        const before = items[i - 1]?.name === 'transitionitem' ? items[i - 1]! : null;
        const after = items[i + 1]?.name === 'transitionitem' ? items[i + 1]! : null;
        let start = numberOf(item, 'start') ?? -1;
        let end = numberOf(item, 'end') ?? -1;
        let shift = 0;
        if (start < 0 && before) {
          start = cutIn(before);
          shift = start - (numberOf(before, 'start') ?? start);
        }
        if (end < 0 && after) {
          end = cutIn(after);
        }
        if (start < 0 || end <= start) {
          return;
        }
        const c = one(item, kind, start, end, shift);
        if (c.file && c.speed > 0) {
          for (const m of kids(item, 'marker')) {
            noteMarker(c.file, marker(m, rate.fps / c.speed));
          }
        }
        if (after) {
          c.out = shiftOf(after, end);
        }
        if (before && items[i - 2]?.name !== 'clipitem' && items[i - 2]?.name !== 'generatoritem') {
          c.from = shiftOf(before, start);
        }
        const id = item.attrs.id;
        if (id) {
          (c as { id?: string }).id = id;
        }
        const links = kids(item, 'link')
          .map((l) => textOf(l, 'linkclipref'))
          .filter((x): x is string => !!x);
        if (links.length > 1 || (links.length === 1 && links[0] !== id)) {
          (c as { links?: string[] }).links = [...new Set([...links, ...(id ? [id] : [])])];
        }
        (c as { side?: number }).side = numberOf(item, 'sourcetrack/trackindex') ?? 1;
        clips.push(c);
      });
      return {
        kind,
        name: n.attrs['MZ.TrackName'] ?? '',
        enabled: !/false/i.test(textOf(n, 'enabled') ?? ''),
        locked: /true/i.test(textOf(n, 'locked') ?? ''),
        clips,
      };
    };
    type Raw = CutClip & { id?: string; links?: string[]; side?: number };
    const tracks: CutTrack[] = kids(video, 'track').map((t) => track(t, 'video'));
    // Stereo files are written as two tracks, one for each side.
    const sound: CutTrack[] = [];
    for (const t of kids(kid(seq, 'media/audio'), 'track').map((t) => track(t, 'audio'))) {
      const twin = (c: Raw): boolean =>
        sound.some((s) =>
          s.clips.some(
            (x) =>
              x.file === c.file &&
              !!c.file &&
              (x as Raw).side !== c.side &&
              ((x as Raw).links?.includes(c.id ?? '')
                ? Math.abs(x.start - c.start) < 1
                : (c.side ?? 1) > 1 &&
                  Math.abs(x.start - c.start) < 1e-6 &&
                  Math.abs(x.duration - c.duration) < 1e-6 &&
                  Math.abs(x.in - c.in) < 1e-6),
          ),
        );
      const left = t.clips.filter((c) => !twin(c as Raw));
      if (left.length || !t.clips.length) {
        sound.push({ ...t, clips: left });
      }
    }
    tracks.push(...sound);
    const all = tracks.flatMap((t) => t.clips) as Raw[];
    const byId = new Map(all.map((c) => [c.id, c]));
    all.forEach((c, i) => {
      if (c.link) {
        return;
      }
      const group = [c, ...(c.links ?? []).map((id) => byId.get(id)).filter((x): x is Raw => !!x && x !== c)];
      if (group.length > 1) {
        for (const g of group) {
          g.link = `link-${i}`;
        }
      }
    });
    for (const c of all) {
      delete c.id;
      delete c.links;
      delete c.side;
    }
    const tc = kid(seq, 'timecode');
    const drop = textOf(tc, 'displayformat') === 'DF';
    const string = textOf(tc, 'string');
    const frame = numberOf(tc, 'frame');
    let start: number | undefined;
    try {
      if (tc) {
        start = (frame ?? fromTimecode(string!, rate, drop)) / rate.fps;
      }
    } catch {
      /* No usable timecode. */
    }
    return {
      name: textOf(seq, 'name') || 'Timeline',
      rate,
      drop,
      width,
      height,
      ...(start !== undefined ? { start } : {}),
      tracks: tracks.filter((t) => t.clips.length),
      markers: kids(seq, 'marker').map((m) => marker(m, rate.fps)),
    };
  };
  return read(main);
}
