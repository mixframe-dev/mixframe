/** Between the timeline and a plain cut, both ways. */
import type { SceneEngine } from '../engine';
import type { Edits } from '../edits';
import { definitionOf as custom } from '../document/schema';
import { invert, type Matrix, multiply, transformPoint } from '../document/evaluator';
import { fitOf } from '../masks/mask';
import type { DesignBlockId, Keyframe } from '../document/types';
import type { MediaBook } from './media';
import {
  type Cut,
  type CutClip,
  type CutFile,
  type CutKey,
  type CutPlace,
  type CutTrack,
  type CutTransition,
  endOf,
  type Notes,
} from './model';
import { rateOf } from './time';

type Id = DesignBlockId;
const db = (v: number): number => 10 ** (v / 20);
/** Drop points a straight line already passes through. */
function thin<T extends { time: number }>(keys: T[], values: (k: T) => number[], tolerance: number[]): T[] {
  if (keys.length < 3) {
    return keys;
  }
  const keep = new Set([0, keys.length - 1]);
  const walk = (a: number, b: number): void => {
    let worst = 1;
    let at = -1;
    const p = values(keys[a]!);
    const q = values(keys[b]!);
    for (let i = a + 1; i < b; i++) {
      const u = (keys[i]!.time - keys[a]!.time) / (keys[b]!.time - keys[a]!.time);
      const off = Math.max(
        ...values(keys[i]!).map((v, j) => Math.abs(v - (p[j]! + (q[j]! - p[j]!) * u)) / tolerance[j]!),
      );
      if (off > worst) {
        worst = off;
        at = i;
      }
    }
    if (at >= 0) {
      keep.add(at);
      walk(a, at);
      walk(at, b);
    }
  };
  walk(0, keys.length - 1);
  return keys.filter((_, i) => keep.has(i));
}
const TRANSITIONS: Record<string, CutTransition['kind']> = {
  'transition/cross-fade': 'dissolve',
  'transition/fade-to-black': 'black',
  'transition/fade-to-white': 'white',
  'transition/wipe': 'wipe',
};

export async function takeCut(
  engine: SceneEngine,
  edits: Edits,
  book: MediaBook,
  notes: Notes,
): Promise<Cut> {
  const page = edits.page();
  if (page === null) {
    throw new Error('There is no timeline to export');
  }
  const { block: B, runtime } = engine;
  const ev = runtime.evaluator;
  const entries = new Map((await book.check()).map((e) => [e.uri, e]));
  const ducks = await runtime.duckingNow(page);
  const rate = rateOf(ev.raw<number>(engine.scene.get()!, 'scene/frameRate'));
  const frame = 1 / rate.fps;
  const snap = (t: number): number => Math.round(t * rate.fps) / rate.fps;
  const files = new Map<string, CutFile>();
  const fileOf = (uri: string): CutFile => {
    let f = files.get(uri);
    if (f) {
      return f;
    }
    const e = entries.get(uri)!;
    f = {
      id: uri,
      name: e.name,
      kind: e.kind,
      ...(/^(blob|data|offline):/.test(uri) ? {} : { uri }),
      ...(e.duration ? { duration: e.duration } : {}),
      ...(e.fps ? { rate: rateOf(e.fps) } : {}),
      ...(e.width ? { width: e.width, height: e.height } : {}),
      ...(e.kind !== 'image' ? { channels: e.channels ?? (e.kind === 'audio' ? 2 : undefined) } : {}),
      ...(e.sampleRate ? { sampleRate: e.sampleRate } : {}),
      ...(e.start !== undefined ? { start: e.start } : {}),
      ...(e.reel ? { reel: e.reel } : {}),
    };
    const own = edits.markers.list(uri);
    if (own.length) {
      f.markers = own.map((m) => ({ ...m, duration: m.duration ?? 0 }));
    }
    files.set(uri, f);
    return f;
  };
  const left = (id: Id, what: string): void => notes.add(what, B.getName(id) || undefined, ev.start(id));
  const cutOf = (root: Id, width: number, height: number): Cut => {
    const base: Matrix = root === page ? [1, 0, 0, 1, 0, 0] : invert(ev.worldMatrix(root, ev.start(root)));
    const zero = root === page ? 0 : ev.start(root) - (B.getDouble(root, 'group/trimOffset') || 0);
    const place = (id: Id, t: number, sw: number, sh: number, content = true): CutPlace => {
      const at = ev.start(id) + t;
      const m = multiply(base, ev.worldMatrix(id, at));
      const { width: w, height: h } = ev.size(id, at);
      const fit = content ? fitOf(ev, id, t, w, h, sw, sh) : null;
      const c = transformPoint(m, fit ? fit.x + fit.w / 2 : w / 2, fit ? fit.y + fit.h / 2 : h / 2);
      return {
        scale: Math.hypot(m[0], m[1]) * (fit ? fit.w / sw : 1),
        x: c.x / width - 0.5,
        y: c.y / height - 0.5,
        rotation: (Math.atan2(m[1], m[0]) + (fit?.rotation ?? 0)) * (180 / Math.PI),
      };
    };
    /** Times worth looking at: every keyframe, and a few between them where they ease. */
    const times = (id: Id, props: string[], length: number): number[] => {
      const out = new Set<number>();
      for (const p of props) {
        const keys = B.getTimedKeyframes(id, p);
        keys.forEach((k, i) => {
          const next = keys[i + 1];
          const e = k.easing;
          out.add(k.time);
          if (!next) {
            return;
          }
          if (e?.type === 'Hold') {
            out.add(next.time - frame / 2);
            return;
          }
          if (e?.type === 'Preset' && e.preset === 'Linear') {
            return;
          }
          for (let j = 1; j < 12; j++) {
            out.add(k.time + ((next.time - k.time) * j) / 12);
          }
        });
      }
      return out.size
        ? [...new Set([0, ...[...out].filter((t) => t > 0 && t < length), length])].sort((a, b) => a - b)
        : [];
    };
    const look = (id: Id, c: CutClip, sw: number, sh: number, content = true): void => {
      c.place = place(id, 0, sw, sh, content);
      const t = times(
        id,
        [
          'position/x',
          'position/y',
          'rotation',
          'transform/scale/x',
          'transform/scale/y',
          'width',
          'height',
          'crop/scaleRatio',
          'crop/scaleX',
          'crop/scaleY',
          'crop/translationX',
          'crop/translationY',
        ],
        c.duration,
      );
      if (t.length) {
        c.placeKeys = thin(
          t.map((time) => ({ time, ...place(id, time, sw, sh, content) })),
          (k) => [k.scale, k.x, k.y, k.rotation],
          [0.002, 0.001, 0.001, 0.1],
        );
      }
      const b = ev.block(id);
      const fade = (a: Id | null): number =>
        a !== null && ev.block(a).type === 'animation/fade' ? ev.raw<number>(a, 'playback/duration') : 0;
      const fi = fade(b.inAnimation);
      const fo = fade(b.outAnimation);
      const o = (time: number): number =>
        Math.min(1, Math.max(0, ev.num(id, 'opacity', time))) *
        (fi ? Math.min(1, time / fi) : 1) *
        (fo ? Math.min(1, Math.max(0, c.duration - time) / fo) : 1);
      const ot = [
        ...new Set([
          ...times(id, ['opacity'], c.duration),
          ...(fi ? [0, Math.min(fi, c.duration)] : []),
          ...(fo ? [Math.max(0, c.duration - fo), c.duration] : []),
        ]),
      ].sort((x, y) => x - y);
      c.opacity = o(ot.length ? c.duration / 2 : 0);
      if (ot.length) {
        c.opacityKeys = thin(
          [...new Set([0, ...ot, c.duration])]
            .sort((x, y) => x - y)
            .map((time) => ({ time, value: o(time) })),
          (k) => [k.value],
          [0.01],
        );
      }
      const blend = B.getEnum(id, 'blend/mode');
      if (blend !== 'Normal' && blend !== 'PassThrough') {
        c.blend = blend;
      }
      const names = [
        ...b.effects.filter((e) => ev.raw<boolean>(e, 'effect/enabled')).map((e) => ev.block(e).type),
        ...(b.blur !== null && ev.raw<boolean>(id, 'blur/enabled') ? ['blur'] : []),
      ];
      if (names.includes('effect/color')) {
        left(id, 'Color correction is left out');
      }
      if (names.some((n) => n !== 'effect/color')) {
        left(id, 'Effects are left out');
      }
      if (b.modifiers.some((m) => ev.block(m).type === 'modifier/mask')) {
        left(id, 'Masks are left out');
      }
      if (b.matte !== null) {
        left(id, 'Masking by another clip is left out');
      }
      if (
        [b.inAnimation, b.outAnimation].some((a) => a !== null && ev.block(a).type !== 'animation/fade') ||
        b.loopAnimation !== null ||
        b.modifiers.some((m) => ev.block(m).type === 'modifier/text')
      ) {
        left(id, 'Ready-made animations other than fades are left out');
      }
      if (
        custom(b.type, 'dropShadow/enabled') &&
        (ev.raw(id, 'dropShadow/enabled') || ev.raw(id, 'stroke/enabled'))
      ) {
        left(id, 'Shadows and outlines are left out');
      }
      if (ev.raw(id, 'flip/horizontal') || ev.raw(id, 'flip/vertical')) {
        left(id, 'Mirroring is left out');
      }
      const sx = ev.num(id, 'transform/scale/x', 0);
      const sy = ev.num(id, 'transform/scale/y', 0);
      if (Math.abs(sx - sy) > 0.005 * Math.abs(sx)) {
        left(id, 'Uneven stretching becomes even');
      }
      if (content) {
        const s = ev.size(id, ev.start(id));
        if (Math.abs(s.width / s.height - sw / sh) > 0.02 * (sw / sh)) {
          left(id, 'Cropping is left out, so the whole picture shows');
        }
      }
    };
    /** Level over a clip: its own, its fades, its track's and any ducking. */
    const sound = (id: Id, media: Id, track: Id | null, c: CutClip): void => {
      const has = (x: Id | null, k: string, or: number): number =>
        x === null ? or : ((ev.raw(x, k) as number | undefined) ?? or);
      const still =
        db(has(media, 'sound/gain', 0)) *
        (track === null ? 1 : has(track, 'playback/volume', 1) * db(has(track, 'sound/gain', 0)));
      const fi = has(media, 'playback/fadeIn/duration', 0);
      const fo = has(media, 'playback/fadeOut/duration', 0);
      const duck = ducks.get(id);
      const start = ev.start(id);
      const length = ev.duration(id);
      const at = (t: number): number =>
        Math.min(
          3.98,
          Math.max(0, ev.num(media, 'playback/volume', t)) *
            still *
            (fi ? Math.min(1, t / fi) : 1) *
            (fo ? Math.min(1, Math.max(0, length - t) / fo) : 1) *
            (duck ? duck.at(start + t) : 1),
        );
      c.gain = at(length / 2);
      if (duck || fi || fo || B.getTimedKeyframes(media, 'playback/volume').length) {
        const n = Math.max(2, Math.min(6000, Math.ceil(length * 15)));
        const pts = [
          ...new Set([
            ...Array.from({ length: n + 1 }, (_, i) => (i / n) * length),
            Math.min(fi, length),
            Math.max(0, length - fo),
            ...(duck?.bends.map((x) => x - start).filter((x) => x > 0 && x < length) ?? []),
          ]),
        ].sort((x, y) => x - y);
        c.gainKeys = thin(
          pts.map((time) => ({ time, value: at(time) })),
          (k) => [k.value],
          [0.012],
        );
        if (c.gainKeys.every((k) => Math.abs(k.value - c.gainKeys![0]!.value) < 0.006)) {
          delete c.gainKeys;
        }
      }
      if (has(media, 'sound/pan', 0) || (track !== null && has(track, 'sound/pan', 0))) {
        left(id, 'Panning is left out');
      }
      if (
        [media, track].some(
          (x) => x !== null && (ev.raw(x, 'sound/eq/enabled') || ev.raw(x, 'sound/compressor/enabled')),
        )
      ) {
        left(id, 'EQ and compression are left out');
      }
    };
    /** One clip, or several where its speed changes or it repeats: other editors play a clip at a single speed. */
    const pieces = (c: CutClip, media: Id): CutClip[] => {
      const all = forward(c, media);
      return ev.reversed(media)
        ? all.map((p) => ({ ...p, in: Math.max(0, ev.fileLength(media) - p.in), speed: -p.speed }))
        : all;
    };
    const forward = (c: CutClip, media: Id): CutClip[] => {
      const map = ev.remap(media);
      const trim = ev.raw<number>(media, 'playback/trimOffset');
      const length = c.duration;
      const part = (from: number, to: number, source: number, speed: number): CutClip => {
        const cut = <T extends { time: number }>(k?: T[]): T[] | undefined =>
          k?.map((x) => ({ ...x, time: x.time - from }));
        return {
          ...c,
          start: c.start + from,
          duration: to - from,
          in: source,
          speed,
          ...(c.gainKeys ? { gainKeys: cut(c.gainKeys) } : {}),
          ...(c.opacityKeys ? { opacityKeys: cut(c.opacityKeys) } : {}),
          ...(c.placeKeys ? { placeKeys: cut(c.placeKeys) } : {}),
        };
      };
      if (map.constant !== null) {
        const total = c.file?.duration ?? Infinity;
        const span = Math.min(ev.raw<number>(media, 'playback/trimLength') || Infinity, total - trim);
        const pass = span / map.constant;
        if (!ev.raw<boolean>(media, 'playback/looping') || !(pass > frame) || pass >= length - frame) {
          return [part(0, length, trim, map.constant)];
        }
        return Array.from({ length: Math.ceil(length / pass - 1e-6) }, (_, i) =>
          part(snap(i * pass), Math.min(length, snap((i + 1) * pass)), trim, map.constant!),
        );
      }
      const keys = B.getTimedKeyframes(media, 'playback/speed');
      const marks = [0, length];
      keys.forEach((k, i) => {
        const next = keys[i + 1];
        marks.push(k.time);
        if (
          next &&
          k.easing?.type !== 'Hold' &&
          Math.abs((k.value.value as number) - (next.value.value as number)) > 0.02
        ) {
          const n = Math.min(12, Math.max(2, Math.round((next.time - k.time) / 0.2)));
          for (let j = 1; j < n; j++) {
            marks.push(k.time + ((next.time - k.time) * j) / n);
          }
        }
      });
      const cuts = [
        ...new Set(marks.filter((t) => t >= 0 && t <= length).map((t) => (t === length ? length : snap(t)))),
      ].sort((a, b) => a - b);
      const rates = cuts.slice(0, -1).map((a, i) => (map.at(cuts[i + 1]!) - map.at(a)) / (cuts[i + 1]! - a));
      if (rates.some((r) => Math.abs(r - rates[0]!) > 0.02)) {
        notes.add('A speed ramp becomes a row of clips, each at one speed', c.name, c.start);
      }
      return rates
        .map((r, i) => part(cuts[i]!, cuts[i + 1]!, trim + map.at(cuts[i]!), r < 0.02 ? 0 : r))
        .reduce<CutClip[]>((out, p) => {
          const last = out[out.length - 1];
          if (last && Math.abs(last.speed - p.speed) < 0.005) {
            last.duration = endOf(p) - last.start;
          } else {
            out.push(p);
          }
          return out;
        }, []);
    };
    interface Made {
      id: Id;
      clips: CutClip[];
      end: number;
      transition: Id | null;
      sound: CutClip[];
    }
    const rows = B.getChildren(root).map((c) =>
      B.getType(c).endsWith('/track')
        ? { track: c as Id | null, clips: B.getChildren(c).sort((a, b) => ev.start(a) - ev.start(b)) }
        : { track: null, clips: [c] },
    );
    const video: CutTrack[] = [];
    const audio: CutTrack[] = [];
    for (const { track, clips } of rows) {
      const isSound = clips.length > 0 && B.getType(clips[0]!).endsWith('/audio');
      const made: Made[] = [];
      const shown = track === null || ev.raw<boolean>(track, 'visible');
      const heard = track === null || !ev.raw<boolean>(track, 'playback/muted');
      for (const id of clips) {
        const type = ev.block(id).type;
        const media = edits.mediaOf(id);
        const start = ev.start(id) - zero;
        const duration = ev.duration(id);
        const key = B.hasMetadata(id, 'nle/link') ? B.getMetadata(id, 'nle/link') : undefined;
        if (duration < frame / 2) {
          continue;
        }
        const c: CutClip = {
          name: B.getName(id),
          start,
          duration,
          in: 0,
          speed: 1,
          enabled: ev.raw<boolean>(id, 'visible'),
          opacity: 1,
          gain: 1,
          ...(key ? { link: key } : {}),
        };
        const m: Made = {
          id,
          clips: [c],
          end: start + duration,
          transition: ev.block(id).transition,
          sound: [],
        };
        if (type === 'audio') {
          const uri = ev.raw<string>(id, 'audio/fileURI');
          if (!uri) {
            continue;
          }
          c.file = fileOf(uri);
          c.enabled = !ev.raw<boolean>(id, 'playback/muted');
          sound(id, id, track, c);
          if (ev.raw<number>(id, 'audio/trackIndex') > 0) {
            left(
              id,
              `Plays soundtrack ${ev.raw<number>(id, 'audio/trackIndex') + 1} of its file; the other editor may pick the first`,
            );
          }
          m.clips = pieces(c, id);
        } else if (type === 'graphic') {
          const fill = B.getFill(id);
          const kind = fill === null ? '' : ev.block(fill).type;
          if (media !== null) {
            const uri = ev.raw<string>(media, 'fill/video/fileURI');
            const e = entries.get(uri);
            if (!uri || !e) {
              continue;
            }
            c.file = fileOf(uri);
            look(id, c, e.width || width, e.height || height);
            m.clips = pieces(c, media);
            if (!ev.raw<boolean>(media, 'playback/muted') && (e.channels ?? 0) > 0) {
              const s: CutClip = { ...c, opacity: 1, gain: 1, enabled: true };
              delete s.place;
              delete s.placeKeys;
              delete s.opacityKeys;
              delete s.blend;
              sound(id, media, track, s);
              const link = key ?? `clip-${id}`;
              s.link = link;
              m.sound = pieces(s, media);
              if (m.clips.length === 1) {
                m.clips[0]!.link = link;
              }
            }
          } else if (kind === 'fill/image') {
            const uri = ev.raw<string>(fill!, 'fill/image/imageFileURI');
            const e = entries.get(uri);
            if (!uri || !e) {
              continue;
            }
            c.file = fileOf(uri);
            look(id, c, e.width || width, e.height || height);
          } else {
            const box = ev.bounds(id, ev.start(id));
            if (
              kind !== 'fill/color' ||
              box.x > 1 ||
              box.y > 1 ||
              box.x + box.width < B.getWidth(page) - 1 ||
              box.y + box.height < B.getHeight(page) - 1
            ) {
              left(id, 'Shapes and gradients are left out');
              continue;
            }
            const v = ev.color(fill!, 'fill/color/value', 0);
            c.color = [v.r, v.g, v.b, v.a];
            look(id, c, width, height, false);
            delete c.place;
            delete c.placeKeys;
          }
        } else if (type === 'text') {
          const fill = B.getFill(id);
          const v =
            fill !== null && ev.block(fill).type === 'fill/color'
              ? ev.color(fill, 'fill/color/value', 0)
              : { r: 1, g: 1, b: 1, a: 1 };
          look(id, c, width, height, false);
          c.text = {
            text: B.getString(id, 'text/text'),
            font: (ev.raw(id, 'text/typeface') as { name: string }).name
              .split(',')[0]!
              .replace(/["']/g, '')
              .trim(),
            size: ev.num(id, 'text/fontSize', 0) * c.place!.scale,
            color: [v.r, v.g, v.b, v.a],
            align:
              ({ Left: 'left', Right: 'right' } as Record<string, 'left' | 'right'>)[
                B.getEnum(id, 'text/horizontalAlignment')
              ] ?? 'center',
          };
          c.place = { ...c.place!, scale: 1 };
          c.name ||= c.text.text.split('\n')[0]!.slice(0, 40);
          notes.add('Titles become plain text: check their font, size and place', c.name, start);
        } else if (type === 'group') {
          c.nested = cutOf(
            id,
            ...(() => {
              const s = ev.size(id, ev.start(id));
              return [Math.round(s.width) || width, Math.round(s.height) || height] as const;
            })(),
          );
          c.nested.name = c.name || 'Nested';
          c.name ||= 'Nested';
          c.in = B.getDouble(id, 'group/trimOffset') || 0;
          look(id, c, c.nested.width, c.nested.height, false);
          if (c.nested.tracks.some((t) => t.kind === 'audio' && t.clips.length)) {
            c.link = key ?? `clip-${id}`;
            m.sound = [
              {
                name: c.name,
                start,
                duration,
                in: c.in,
                speed: 1,
                enabled: true,
                opacity: 1,
                gain: 1,
                link: c.link,
                nested: c.nested,
              },
            ];
          }
          if (
            Math.abs(c.place!.scale - 1) < 1e-4 &&
            Math.abs(c.place!.x) < 1e-4 &&
            Math.abs(c.place!.y) < 1e-4 &&
            !c.placeKeys &&
            !c.place!.rotation
          ) {
            delete c.place;
          }
        } else {
          left(
            id,
            type === 'adjustment' ? 'Adjustment layers are left out' : 'This kind of clip is left out',
          );
          continue;
        }
        for (const x of [...m.clips, ...m.sound]) {
          x.name ||= x.file?.name ?? type;
        }
        made.push(m);
      }
      // Clips overlap here while a transition plays. Elsewhere they meet in the middle of it.
      const lanes: CutClip[][] = [];
      const ends: number[] = [];
      made.forEach((m, i) => {
        const next = made[i + 1];
        const first = m.clips[0]!;
        let lane = ends.findIndex((e) => e <= first.start + frame / 2);
        if (next && m.transition !== null && next.clips[0]!.start < m.end - frame / 2) {
          const type = ev.block(m.transition).type;
          const from = next.clips[0]!;
          const last = m.clips[m.clips.length - 1]!;
          const mid = snap((from.start + m.end) / 2);
          const before = mid - from.start;
          const after = m.end - mid;
          if (last.duration > after + frame / 2 && from.duration > before + frame / 2) {
            last.duration -= after;
            last.out = {
              kind: TRANSITIONS[type] ?? 'other',
              name: type
                .split('/')[1]!
                .replace(/-/g, ' ')
                .replace(/^./, (x) => x.toUpperCase()),
              before,
              after,
            };
            from.start += before;
            from.duration -= before;
            from.in += before * from.speed;
            for (const k of ['placeKeys', 'opacityKeys', 'gainKeys'] as const) {
              if (from[k]) {
                (from as { [k in typeof k]?: { time: number }[] })[k] = from[k]!.map((x) => ({
                  ...x,
                  time: x.time - before,
                }));
              }
            }
          }
        }
        if (lane < 0) {
          lanes.push([]);
          lane = lanes.length - 1;
        }
        // Transitions on one clip alone reach from its edge inward.
        const own = ev.block(m.id);
        const alone = (x: Id | null, before: number, after: number): CutTransition | undefined =>
          x === null
            ? undefined
            : {
                kind: TRANSITIONS[ev.block(x).type] ?? 'other',
                name: ev
                  .block(x)
                  .type.split('/')[1]!
                  .replace(/-/g, ' ')
                  .replace(/^./, (l) => l.toUpperCase()),
                before,
                after,
              };
        const { head, tail } = ev.edges(m.id);
        if (head) {
          first.from = alone(own.headTransition, 0, head);
        }
        if (tail && !m.clips[m.clips.length - 1]!.out) {
          m.clips[m.clips.length - 1]!.out = alone(own.tailTransition, tail, 0);
        }
        lanes[lane]!.push(...m.clips);
        ends[lane] = endOf(m.clips[m.clips.length - 1]!);
      });
      const base = {
        enabled: isSound ? heard : shown,
        locked: track !== null && !B.getBool(track, 'selectionEnabled'),
        name: track === null ? '' : B.getName(track),
      };
      for (const l of lanes) {
        (isSound ? audio : video).push({ kind: isSound ? 'audio' : 'video', ...base, clips: l });
      }
      const extra = made.flatMap((m) => m.sound).sort((a, b) => a.start - b.start);
      const rowsOf: CutClip[][] = [];
      for (const s of extra) {
        const r = rowsOf.find((l) => endOf(l[l.length - 1]!) <= s.start + frame / 2);
        if (r) {
          r.push(s);
        } else {
          rowsOf.push([s]);
        }
      }
      for (const l of rowsOf) {
        audio.push({ kind: 'audio', name: base.name, locked: base.locked, enabled: heard, clips: l });
      }
    }
    return { name: '', rate, drop: false, width, height, tracks: [...video, ...audio], markers: [] };
  };
  const cut = cutOf(page, Math.round(B.getWidth(page)), Math.round(B.getHeight(page)));
  const scene = engine.scene.get()!;
  const start = B.hasMetadata(page, 'nle/start') ? Number(B.getMetadata(page, 'nle/start')) : undefined;
  if (B.isMuted(page) || B.getFloat(page, 'playback/volume') !== 1) {
    notes.add('The master volume is left out');
  }
  return {
    ...cut,
    name:
      (engine.scene.getPages().length > 1 ? B.getName(engine.scene.getCurrentPage()!) : '') ||
      B.getName(scene) ||
      'Timeline',
    drop: rate.ntsc && rate.base % 30 === 0,
    ...(start !== undefined ? { start } : {}),
    markers: edits.markers.list().map((m) => ({ ...m, duration: m.duration ?? 0 })),
  };
}

const line = (keys: CutKey[] | { time: number; value: number }[]): Keyframe[] =>
  keys.map((k) => ({
    time: k.time,
    value: { type: 'Float', value: k.value },
    easing: { type: 'Preset', preset: 'Linear' },
  }));
/** Put a cut's tracks inside a page or a group. `uriOf` says where each file is now. Returns the clips. */
export function placeCut(
  engine: SceneEngine,
  edits: Edits,
  cut: Cut,
  root: Id,
  uriOf: (f: CutFile) => string,
  startOf: (f: CutFile) => number,
  notes: Notes,
  at = 0,
): Id[] {
  const { block: B } = engine;
  const all: Id[] = [];
  const links = new Map<string, Id[]>();
  const { width: W, height: H } = { width: B.getWidth(root), height: B.getHeight(root) };
  for (const t of cut.tracks) {
    // A nested sequence brings its own sound along with its picture.
    const useful =
      t.kind === 'audio'
        ? t.clips.filter((c) => {
            if (c.file) {
              return true;
            }
            if (
              !cut.tracks.some(
                (v) =>
                  v.kind === 'video' &&
                  v.clips.some((x) => x.nested && Math.abs(x.start - c.start) < 1 && x.start < endOf(c)),
              )
            ) {
              notes.add('A sound clip that isn’t a file was left out', c.name, c.start);
            }
            return false;
          })
        : t.clips;
    if (!useful.length) {
      continue;
    }
    const track = B.create('track', true);
    const made: { id: Id; c: CutClip }[] = [];
    B.setBool(track, 'track/automaticallyManageBlockOffsets', false);
    if (t.name) {
      B.setName(track, t.name);
    }
    B.appendChild(root, track);
    if (!t.enabled) {
      if (t.kind === 'audio') {
        B.setMuted(track, true);
      } else {
        B.setVisible(track, false);
      }
    }
    const list = useful.map((c) => ({
      ...c,
      file: c.file,
      in: c.file && c.absolute ? c.in - startOf(c.file) : c.in,
    }));
    list.forEach((c, i) => {
      // A transition needs both clips on screen, so they reach into each other again.
      const next = list[i + 1];
      if (c.out && next && Math.abs(next.start - endOf(c)) < 0.6 / cut.rate.fps) {
        const { file: f } = next;
        const before = Math.min(
          c.out.before,
          next.speed > 0 && f && f.kind !== 'image' ? next.in / next.speed : Infinity,
          c.duration - 0.05,
        );
        const room =
          c.file?.duration && c.speed > 0 && c.file.kind !== 'image'
            ? Math.max(0, (c.file.duration - c.in) / c.speed - c.duration)
            : Infinity;
        const after = Math.min(c.out.after, room, next.duration);
        if (before + after < c.out.before + c.out.after - 0.5 / cut.rate.fps) {
          notes.add('A transition was shortened: there isn’t enough footage past the cut', c.name, c.start);
        }
        if (before + after < 0.02) {
          delete c.out;
          return;
        }
        c.out = { ...c.out, before, after };
        c.duration += after;
        next.start -= before;
        next.duration += before;
        next.in -= before * next.speed;
        for (const k of ['placeKeys', 'opacityKeys', 'gainKeys'] as const) {
          if (next[k]) {
            (next as { [k in typeof k]?: { time: number }[] })[k] = next[k]!.map((x) => ({
              ...x,
              time: x.time + before,
            }));
          }
        }
      } else if (c.out) {
        c.out = { ...c.out, after: 0 };
      }
    });
    list.forEach((c, i) => {
      const f = c.file;
      const still = f?.kind === 'image';
      const backwards = c.speed < 0;
      const speed = Math.min(10, Math.abs(c.speed));
      if (Math.abs(c.speed) > 10) {
        notes.add('Speed is limited to 1000%', c.name, c.start);
      }
      const use = c.duration * speed;
      const from = Math.max(0, backwards ? c.in - use : c.in);
      const total = f?.duration ?? from + use;
      let id: Id;
      let media: Id | null = null;
      if (t.kind === 'audio') {
        if (!f) {
          return;
        }
        id = media = B.create('audio', true);
        B.setString(id, 'audio/fileURI', uriOf(f));
        B.setDouble(id, 'audio/totalDuration', total);
        if (!c.enabled) {
          B.setMuted(id, true);
        }
      } else if (c.nested) {
        id = B.create('group', true);
        B.appendChild(track, id);
        B.setSize(id, W, H);
        B.setBool(id, 'clipped', true);
      } else if (c.text) {
        const x = c.text;
        id = B.create('text', true);
        B.replaceText(id, x.text);
        if (x.size) {
          B.setTextFontSize(id, x.size);
        }
        if (x.font) {
          B.setTypeface(id, { name: x.font, fonts: [] });
        }
        const [r, g, b, a] = x.color ?? [1, 1, 1, 1];
        B.setFillSolidColor(id, r, g, b, a);
        B.setEnum(
          id,
          'text/horizontalAlignment',
          { left: 'Left', center: 'Center', right: 'Right' }[x.align ?? 'center'],
        );
      } else {
        id = B.create('graphic', true);
        B.setShape(id, B.createShape('rect', true));
        B.setSize(id, W, H);
        if (f) {
          const fill = B.createFill(still ? 'image' : 'video', true);
          B.setString(fill, still ? 'fill/image/imageFileURI' : 'fill/video/fileURI', uriOf(f));
          if (!still) {
            media = fill;
            B.setDouble(fill, 'fill/video/totalDuration', total);
            if (f.width) {
              B.setInt(fill, 'fill/video/width', f.width);
              B.setInt(fill, 'fill/video/height', f.height!);
            }
            B.setMuted(fill, true);
          }
          B.setFill(id, fill);
        } else if (c.color) {
          B.setFillSolidColor(id, ...c.color);
        } else {
          B.destroy(id);
          return;
        }
      }
      if (B.getParent(id) !== track) {
        B.appendChild(track, id);
      }
      B.setName(id, c.name);
      if (media !== null) {
        B.setTrimOffset(media, from);
        B.setTrimLength(media, use || Math.min(1, total));
        if (backwards) {
          B.setReversed(media, true);
        }
        if (c.speed === 0) {
          B.setTimedKeyframes(media, 'playback/speed', [
            { time: 0, value: { type: 'Float', value: 0 }, easing: { type: 'Hold' } },
          ]);
        } else if (speed !== 1) {
          engine.asset.setAny(media, 'playback/speed', speed);
        }
        if (t.kind === 'audio') {
          const top = Math.max(1, c.gain, ...(c.gainKeys ?? []).map((k) => k.value));
          if (top > 1) {
            B.setFloat(media, 'sound/gain', Math.min(24, 20 * Math.log10(top)));
          }
          if (c.gainKeys) {
            B.setTimedKeyframes(
              media,
              'playback/volume',
              line(c.gainKeys.map((k) => ({ time: k.time, value: k.value / top }))),
            );
          } else {
            B.setFloat(media, 'playback/volume', c.gain / top);
          }
        }
      }
      if (c.nested) {
        placeCut(
          engine,
          edits,
          { ...c.nested, width: c.nested.width || cut.width, height: c.nested.height || cut.height },
          id,
          uriOf,
          startOf,
          notes,
        );
      }
      B.setDuration(id, c.duration);
      B.setTimeOffset(id, Math.max(0, c.start + at));
      if (c.nested && c.in) {
        B.setDouble(id, 'group/trimOffset', c.in);
      }
      if (t.kind === 'video') {
        const sw = f?.width || W;
        const sh = f?.height || H;
        const fit = c.text || c.nested || !f ? 1 : Math.min(W / sw, H / sh);
        const w = c.text ? B.getFrameWidth(id) : f ? sw * fit : W;
        const h = c.text ? B.getFrameHeight(id) : f ? sh * fit : H;
        if (f && !c.text) {
          B.setSize(id, w, h);
        }
        const spot = (p: CutPlace): { x: number; y: number; s: number; r: number } => ({
          x: (p.x + 0.5) * W - w / 2,
          y: (p.y + 0.5) * H - h / 2,
          s: p.scale / (f && !f.width ? 1 : fit),
          r: (p.rotation * Math.PI) / 180,
        });
        const p = spot(c.place ?? { scale: fit, x: 0, y: 0, rotation: 0 });
        if (!c.nested || c.place) {
          B.setPosition(id, p.x, p.y);
          if (Math.abs(p.s - 1) > 1e-4) {
            B.setFloat(id, 'transform/scale/x', p.s);
            B.setFloat(id, 'transform/scale/y', p.s);
          }
          if (p.r) {
            B.setFloat(id, 'rotation', p.r);
          }
        }
        if (c.placeKeys) {
          const k = c.placeKeys.map((x) => ({ time: x.time, ...spot(x) }));
          const put = (prop: string, v: 'x' | 'y' | 's' | 'r', least: number): void => {
            if (k.some((x) => Math.abs(x[v] - k[0]![v]) > least)) {
              B.setTimedKeyframes(id, prop, line(k.map((x) => ({ time: x.time, value: x[v] }))));
            }
          };
          put('position/x', 'x', 0.05);
          put('position/y', 'y', 0.05);
          put('transform/scale/x', 's', 1e-4);
          put('transform/scale/y', 's', 1e-4);
          put('rotation', 'r', 1e-4);
        }
        if (c.opacityKeys) {
          B.setTimedKeyframes(id, 'opacity', line(c.opacityKeys));
        } else if (c.opacity !== 1) {
          B.setFloat(id, 'opacity', c.opacity);
        }
        if (c.blend) {
          B.setEnum(id, 'blend/mode', c.blend);
        }
        if (!c.enabled) {
          B.setVisible(id, false);
        }
        const next = list[i + 1];
        const alone = (x: CutTransition, side: 'head' | 'tail', length: number): void =>
          edits.edge(
            id,
            side,
            {
              dissolve: 'cross-fade',
              black: 'fade-to-black',
              white: 'fade-to-white',
              wipe: 'wipe',
              other: 'cross-fade',
            }[x.kind],
            length,
          );
        if (c.from && c.from.after) {
          alone(c.from, 'head', c.from.after);
        }
        if (c.out && !(next && next.start < endOf(c) - 1e-6) && c.out.before) {
          alone(c.out, 'tail', c.out.before);
        }
      } else {
        if (c.out?.before && !(list[i + 1] && list[i + 1]!.start < endOf(c) - 1e-6)) {
          B.setDouble(id, 'playback/fadeOut/duration', c.out.before);
        }
        if (c.from?.after) {
          B.setDouble(id, 'playback/fadeIn/duration', c.from.after);
        }
      }
      made.push({ id, c });
      all.push(id);
      if (c.link) {
        links.set(c.link, [...(links.get(c.link) ?? []), id]);
      }
    });
    let lap: Id | null = null;
    made.forEach(({ id, c }, i) => {
      const next = made[i + 1];
      if (!c.out || !next || next.c.start >= endOf(c) - 1e-6) {
        return;
      }
      const length = endOf(c) - next.c.start;
      if (t.kind === 'audio') {
        // Sound crosses over on a second track, back and forth.
        if (lap === null) {
          lap = B.create('track', true);
          B.setBool(lap, 'track/automaticallyManageBlockOffsets', false);
          if (t.name) {
            B.setName(lap, t.name);
          }
          if (!t.enabled) {
            B.setMuted(lap, true);
          }
          B.insertChild(root, lap, B.getChildren(root).indexOf(track) + 1);
        }
        B.setDouble(id, 'playback/fadeOut/duration', length);
        B.setDouble(next.id, 'playback/fadeIn/duration', length);
        B.appendChild(B.getParent(id) === track ? lap : track, next.id);
        return;
      }
      const kind = {
        dissolve: 'cross-fade',
        black: 'fade-to-black',
        white: 'fade-to-white',
        wipe: 'wipe',
        other: 'cross-fade',
      }[c.out.kind];
      const x = B.createTransition(kind, true);
      if (c.out.kind === 'other') {
        notes.add(`“${c.out.name}” became a cross dissolve`, c.name, c.start);
      }
      B.setDuration(x, length);
      B.setTransition(id, x);
    });
    if (t.locked) {
      B.setBool(track, 'selectionEnabled', false);
    }
  }
  for (const ids of links.values()) {
    if (ids.length > 1) {
      edits.cuts.link(ids);
    }
  }
  return all;
}
