/**
 * Block tree in, media timeline out. The timeline carries only what needs decoding, mixing and a
 * clock; everything visual is drawn from the block tree itself (see `backend.ts`). Pure function,
 * so syncing is "compile again and let the project diff".
 */
import { trackSrc } from '../scene/sound/soundtracks';
import { pickSource } from '../scene/document/source-sets';
import {
  registerClipKind,
  type AudioClip,
  type Keyframe as MediaKeyframe,
  type ProjectDocument,
  type VideoClip,
} from '@miraiclip/core';
import { z } from 'zod';
import type { Evaluator, Remap } from '../scene/document/evaluator';
import type { DesignBlockId } from '../scene/document/types';
import { type DuckCurve, soundTracks } from '../scene/sound/ducking';
import { voiceSrc } from './audio/voice';

export const ROOT_KIND = 'nle-root';
registerClipKind(ROOT_KIND, { propsSchema: z.object({}), trackKinds: ['video'] }, { replace: true });

export const us = (seconds: number): number => Math.round(seconds * 1e6);
export const clipIdOf = (block: DesignBlockId, pass = 0): string => `b${block}.${pass}`;
export const blockOfClip = (clip: string): DesignBlockId => Number(clip.slice(1).split('.')[0]);
const TRANSFORM = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 };

export function compile(
  ev: Evaluator,
  page: DesignBlockId,
  resolve: (uri: string) => string = (u) => u,
  ducking: ReadonlyMap<DesignBlockId, DuckCurve> = new Map(),
  view: {
    /** Pixels of the canvas to a page unit. Without it every clip uses its largest file. */
    scale?: number;
    /** Only this plays; other pictures stand still where they are at a time. */
    solo?: {
      has(id: DesignBlockId): boolean;
      at: number;
    } | null;
  } = {},
): ProjectDocument {
  const doc: ProjectDocument = {
    schemaVersion: 1,
    settings: { width: ev.raw(page, 'width'), height: ev.raw(page, 'height'), fps: frameRate(ev) },
    assets: {},
    tracks: {},
    trackOrder: [],
    clips: {},
    transitions: {},
  };
  const addTrack = (id: string, kind: 'video' | 'audio'): void => {
    doc.tracks[id] = { id, kind, name: id, muted: false, solo: false, locked: false };
    doc.trackOrder.push(id);
  };
  const total = ev.duration(page);
  // One clip spans the page: it sets the length and tells the drawing layer what time it is.
  addTrack('root', 'video');
  if (total > 0) {
    doc.clips.root = {
      id: 'root',
      trackId: 'root',
      kind: ROOT_KIND,
      startUs: 0,
      durationUs: us(total),
      transform: TRANSFORM,
      props: {},
    };
  }

  const solo = soundTracks(ev, page).some((t) => ev.raw<boolean>(t.id, 'playback/solo'));
  const visit = (
    id: DesignBlockId,
    inherited: { muted: boolean; hidden: boolean; from: number; until: number; alone: boolean },
  ): void => {
    const block = ev.block(id);
    const hidden = inherited.hidden || !ev.raw<boolean>(id, 'visible');
    const muted =
      inherited.muted ||
      ((block.type === 'track' || block.type === 'page') && ev.raw<boolean>(id, 'playback/muted'));
    const until = Math.min(inherited.until, ev.end(id));
    const from = Math.max(inherited.from, block.type === 'group' ? ev.start(id) : 0);
    const alone = inherited.alone || (block.type === 'track' && ev.raw<boolean>(id, 'playback/solo'));
    for (const child of block.children) {
      visit(child, { muted, hidden, from, until, alone });
    }
    const media = ev.media(id);
    if (media !== null && (block.type === 'graphic' || block.type === 'audio')) {
      addMedia(id, media, muted || (solo && !alone), hidden, from, until, ducking.get(id) ?? null);
    }
  };
  const addMedia = (
    id: DesignBlockId,
    media: DesignBlockId,
    parentMuted: boolean,
    hidden: boolean,
    from: number,
    until: number,
    duck: DuckCurve | null,
  ): void => {
    const audio = ev.block(media).type === 'audio';
    const uri = audio
      ? ev.raw<string>(media, 'audio/fileURI')
      : pickSource(ev, id, media, view.scale ?? Infinity);
    const index = audio ? ev.raw<number>(media, 'audio/trackIndex') : -1;
    const src = uri && trackSrc(resolve(uri), index);
    const back = ev.reversed(media);
    const keep =
      ev.raw<boolean>(media, 'playback/keepPitch') &&
      (ev.raw<number>(media, 'playback/speed') !== 1 ||
        !!ev.block(media).keyframes['playback/speed']?.length);
    const available = ev.raw<number>(media, audio ? 'audio/totalDuration' : 'fill/video/totalDuration');
    if (!uri || uri.startsWith('offline:') || !(available > 0) || (audio && hidden)) {
      return;
    }
    const muted = parentMuted || hidden || ev.raw<boolean>(media, 'playback/muted');
    const assetId = `${audio ? 'audio' : 'video'}:${trackSrc(uri, index)}`;
    if (view.solo && !view.solo.has(id)) {
      const { at } = view.solo;
      if (audio || hidden || !ev.isActive(id, at) || ev.reversed(media)) {
        return;
      }
      doc.assets[assetId] = { id: assetId, kind: 'video', src, durationUs: us(available) };
      addTrack(`t${id}`, 'video');
      doc.clips[clipIdOf(id, 0)] = {
        id: clipIdOf(id, 0),
        kind: 'video',
        trackId: `t${id}`,
        assetId,
        startUs: 0,
        durationUs: us(total),
        trimStartUs: us(Math.min(available - 0.02, Math.max(0, ev.sourceAt(media, at - ev.start(id))))),
        transform: TRANSFORM,
        speed: 0,
        volume: 0,
      } as VideoClip;
      return;
    }
    doc.assets[assetId] = { id: assetId, kind: audio ? 'audio' : 'video', src, durationUs: us(available) };
    const map = ev.remap(media);
    const speed = map.constant ?? 1;
    const ramped = map.constant === null;
    const trim = Math.min(ev.raw<number>(media, 'playback/trimOffset'), Math.max(0, available - 0.02));
    const span = Math.min(ev.raw<number>(media, 'playback/trimLength') || Infinity, available - trim);
    const start = ev.start(id);
    const end = Math.min(until, ev.end(id));
    const head = Math.max(0, from - start);
    const length = end - start;
    if (length - head <= 0.001) {
      return;
    }
    const pass = span / speed;
    const looping = !ramped && ev.raw<boolean>(media, 'playback/looping');
    const plain = gainOf(ev, id, media, page, muted);
    const level = duck ? (t: number): number => plain(t) * duck.at(start + t) : plain;
    const bends = duck?.bends.map((t) => t - start) ?? [];
    if (back || keep) {
      const voice = voiceSrc({
        uri: src,
        total: available,
        trim,
        span: looping ? span : null,
        reversed: back,
        pitch: keep,
        speed,
        keys: ramped ? (ev.block(media).keyframes['playback/speed'] ?? null) : null,
        length: ev.duration(id),
      });
      const playable = Math.min(length, looping ? Infinity : map.inverse(available - trim));
      if (!muted && playable - head > 0.001) {
        doc.assets[`voice:${id}`] = {
          id: `voice:${id}`,
          kind: 'audio',
          src: voice,
          durationUs: us(ev.duration(id)),
        };
        addTrack(`v${id}`, 'audio');
        doc.clips[clipIdOf(id, 100000)] = {
          id: clipIdOf(id, 100000),
          kind: 'audio',
          trackId: `v${id}`,
          assetId: `voice:${id}`,
          startUs: us(start + head),
          durationUs: us(start + playable) - us(start + head),
          trimStartUs: us(head),
          transform: TRANSFORM,
          volume: 1,
          animations: { volume: sampleGain(level, head, playable - head, bends) },
        } as unknown as AudioClip;
      }
      // Pictures of a reversed clip are read by the drawing layer itself.
      if (audio || back) {
        return;
      }
    }
    const silent = muted || keep;
    const trackId = `t${id}`;
    const animated = ramped || !!ev.block(media).keyframes['playback/volume']?.length || head > 0 || !!duck;
    addTrack(trackId, audio ? 'audio' : 'video');
    // The media engine plays a clip at one speed, so a ramp becomes short pieces that each start on the exact source time.
    const parts = ramped
      ? pieces(map, length)
          .slice(0, -1)
          .map((at, i, all) => ({
            at,
            to: all[i + 1] ?? length,
            source: map.at(at),
            rate: (map.at(all[i + 1] ?? length) - map.at(at)) / ((all[i + 1] ?? length) - at),
          }))
      : Array.from({ length: looping ? Math.ceil(length / pass - 1e-6) : 1 }, (_, i) => ({
          at: i * pass,
          to: Math.min(length, (i + 1) * pass),
          source: 0,
          rate: speed,
        }));
    parts.forEach((p, i) => {
      const at = Math.max(p.at, head);
      const size = p.to - at;
      const source = trim + p.source + (at - p.at) * p.rate;
      const hold = p.rate < 0.03;
      if (size <= 0.001 || source > available - 0.02 || (hold && audio)) {
        return;
      }
      const rate = hold ? 0 : Math.min(16, Math.max(0.0625, p.rate));
      const fadeIn = i === 0 ? Math.min(ev.raw<number>(media, 'playback/fadeIn/duration'), size) : 0;
      const fadeOut =
        i === parts.length - 1 ? Math.min(ev.raw<number>(media, 'playback/fadeOut/duration'), size) : 0;
      doc.clips[clipIdOf(id, i)] = {
        id: clipIdOf(id, i),
        kind: audio ? 'audio' : 'video',
        trackId,
        assetId,
        startUs: us(start + at),
        durationUs: us(start + p.to) - us(start + at),
        trimStartUs: us(source),
        transform: TRANSFORM,
        ...(rate !== 1 ? { speed: rate } : {}),
        ...(silent || hold
          ? { volume: 0 }
          : animated
            ? { volume: 1, animations: { volume: sampleGain(level, at, size, bends) } }
            : {
                volume: ev.raw<number>(media, 'playback/volume') * ev.raw<number>(page, 'playback/volume'),
                ...(fadeIn ? { fadeInUs: us(fadeIn) } : {}),
                ...(fadeOut ? { fadeOutUs: us(fadeOut) } : {}),
              }),
      } as VideoClip | AudioClip;
    });
  };
  visit(page, { muted: false, hidden: false, from: 0, until: total, alone: false });
  return doc;
}
/** Where to cut a ramp: often where the speed changes, seldom where it doesn't. */
function pieces(map: Remap, length: number): number[] {
  const out = [0];
  const step = 1 / 30;
  let base = map.speed(step / 2);
  for (let t = step; t < length - step / 2; t += step) {
    const v = map.speed(t + step / 2);
    if (Math.abs(v - base) > 0.015 * Math.max(0.2, base) || t - out[out.length - 1]! > 2) {
      out.push(t);
      base = v;
    }
  }
  return [...out, length];
}
type Level = (local: number) => number;
/** Everything that shapes a clip's loudness, at a time from the clip's start. */
export function gainOf(
  ev: Evaluator,
  id: DesignBlockId,
  media: DesignBlockId,
  page: DesignBlockId,
  muted: boolean,
): Level {
  if (muted) {
    return () => 0;
  }
  const master = ev.raw<number>(page, 'playback/volume');
  const length = ev.duration(id);
  const fadeIn = ev.raw<number>(media, 'playback/fadeIn/duration');
  const fadeOut = ev.raw<number>(media, 'playback/fadeOut/duration');
  return (t) =>
    Math.max(0, ev.num(media, 'playback/volume', t)) *
    master *
    (fadeIn > 0 ? Math.min(1, Math.max(0, t / fadeIn)) : 1) *
    (fadeOut > 0 ? Math.min(1, Math.max(0, (length - t) / fadeOut)) : 1);
}
const LINEAR = { kind: 'bezier' as const, x1: 0, y1: 0, x2: 1, y2: 1 };
function sampleGain(
  level: Level,
  from: number,
  length: number,
  bends: readonly number[] = [],
): MediaKeyframe[] {
  const steps = Math.max(1, Math.min(2400, Math.ceil(length * (bends.length ? 10 : 40))));
  const times = Array.from({ length: steps + 1 }, (_, i) => (i / steps) * length);
  // A curve that bends at its own times is kept exactly, however long the clip is.
  if (bends.length) {
    times.push(...bends.map((t) => t - from).filter((t) => t > 0 && t < length));
    times.sort((a, b) => a - b);
  }
  return times
    .filter((t, i) => i === 0 || us(t) > us(times[i - 1]!))
    .map((t) => ({ timeUs: us(t), value: level(from + t), easing: LINEAR }));
}
export const frameRate = (ev: Evaluator): number =>
  ev.state.scene === null ? 30 : ev.raw<number>(ev.state.scene, 'scene/frameRate');
