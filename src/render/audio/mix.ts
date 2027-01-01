/** Offline mixing through the same desk as the preview. */
import type { AudioClip, Keyframe, ProjectDocument, VideoClip } from '@miraiclip/core';
import type { AudioSourceFactory } from '@miraiclip/renderer';
import type { Evaluator } from '../../scene/document/evaluator';
import { blockOfClip } from '../compile';
import { SoundGraph } from './graph';

type SoundClip = (VideoClip | AudioClip) & { animations?: { volume?: Keyframe[] } };
/** How long to play for exactly so many frames. Without this, pieces that meet share a frame, and that is a click. */
export const grain = (frames: number, rate: number, speed: number): number =>
  ((frames - 0.25) / rate) * speed;
export interface MixOptions {
  document: ProjectDocument;
  evaluator: Evaluator;
  startUs: number;
  endUs: number;
  openAudio: AudioSourceFactory;
  sampleRate?: number;
  signal?: AbortSignal;
  /** Only these clips. */
  only?: (block: number) => boolean;
}
/** Filters and compressors need a moment to settle, so mixing starts this much early and the start is thrown away. */
const WARM = 2e6;

export async function mixSound(o: MixOptions): Promise<AudioBuffer> {
  const rate = o.sampleRate ?? 48000;
  const mixed = await render(o, []);
  const out = new AudioBuffer({
    numberOfChannels: 2,
    length: Math.max(1, Math.round(((o.endUs - o.startUs) / 1e6) * rate)),
    sampleRate: rate,
  });
  mixed.forEach((side, k) => out.copyToChannel(side, k));
  return out;
}
/** The sound of single tracks inside the mix, before the ceiling: left and right of each in turn. */
export async function mixTaps(
  o: MixOptions & { taps: readonly number[] },
): Promise<Float32Array<ArrayBuffer>[]> {
  return render(o, o.taps);
}

async function render(o: MixOptions, taps: readonly number[]): Promise<Float32Array<ArrayBuffer>[]> {
  const rate = o.sampleRate ?? 48000;
  const from = Math.max(0, o.startUs - WARM);
  const frames = (us: number): number => Math.round((us / 1e6) * rate);
  const skip = frames(o.startUs - from);
  const length = Math.max(1, frames(o.endUs - o.startUs));
  const context = new OfflineAudioContext(taps.length * 2 || 2, skip + length, rate);
  const nowhere = context.createGain();
  const graph = new SoundGraph(context, taps.length ? nowhere : context.destination, () => o.evaluator);
  const clips = (Object.values(o.document.clips) as SoundClip[]).filter(
    (c) =>
      (c.kind === 'audio' || c.kind === 'video') &&
      c.startUs < o.endUs &&
      c.startUs + c.durationUs > from &&
      (c.speed ?? 1) > 0 &&
      (c.volume > 0 || !!c.animations?.volume?.length) &&
      (o.only?.(blockOfClip(c.id)) ?? true),
  );
  let heard = false;
  // A few files at a time: each holds a decoder.
  const queue = [...clips];
  const work = async (): Promise<void> => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      await place(c);
    }
  };
  const place = async (c: SoundClip): Promise<void> => {
    o.signal?.throwIfAborted();
    const asset = o.document.assets[c.assetId!];
    if (!asset) {
      return;
    }
    const source = await o.openAudio(c.assetId!, (asset as { src: unknown }).src).catch(() => null);
    if (!source) {
      return;
    }
    try {
      const gain = context.createGain();
      const speed = c.speed ?? 1;
      const end = Math.min(o.endUs, c.startUs + c.durationUs);
      const begin = Math.max(from, c.startUs);
      const at = (us: number): number => Math.max(0, (us - from) / 1e6);
      gain.connect(graph.input(blockOfClip(c.id)));
      const points = envelope(c, begin, end);
      gain.gain.setValueAtTime(points[0]!.value, at(begin));
      for (const p of points.slice(1)) {
        gain.gain.linearRampToValueAtTime(p.value, at(p.us));
      }
      for await (const chunk of source.chunksFrom(c.trimStartUs + (begin - c.startUs) * speed)) {
        o.signal?.throwIfAborted();
        const starts = c.startUs + (chunk.timestampUs - c.trimStartUs) / speed;
        const ends = starts + chunk.durationUs / speed;
        if (ends <= begin) {
          continue;
        }
        if (starts >= end) {
          break;
        }
        const play = Math.max(starts, begin);
        const node = context.createBufferSource();
        node.buffer = chunk.native as AudioBuffer;
        node.playbackRate.value = speed;
        node.connect(gain);
        const first = Math.round(at(play) * rate);
        const last = Math.round(at(Math.min(ends, end)) * rate);
        if (last > first) {
          node.start(first / rate, ((play - starts) * speed) / 1e6, grain(last - first, rate, speed));
        }
        heard = true;
      }
    } finally {
      source.dispose();
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  if (!heard) {
    return Array.from({ length: context.destination.channelCount }, () => new Float32Array(length));
  }
  if (taps.length) {
    const merge = context.createChannelMerger(taps.length * 2);
    context.destination.channelInterpretation = 'discrete';
    taps.forEach((id, i) => {
      const split = context.createChannelSplitter(2);
      graph.tap(id).connect(split);
      split.connect(merge, 0, i * 2);
      split.connect(merge, 1, i * 2 + 1);
    });
    merge.connect(context.destination);
  }
  const mixed = await context.startRendering();
  return Array.from({ length: mixed.numberOfChannels }, (_, k) =>
    mixed.getChannelData(k).slice(skip, skip + length),
  );
}
/** Volume over a clip as straight lines, fades included. */
function envelope(c: SoundClip, from: number, to: number): { us: number; value: number }[] {
  const keys = c.animations?.volume ?? [];
  const fadeIn = c.fadeInUs ?? 0;
  const fadeOut = c.fadeOutUs ?? 0;
  const end = c.startUs + c.durationUs;
  const value = (us: number): number => {
    const t = us - c.startUs;
    let v = c.volume;
    if (keys.length) {
      let i = keys.findIndex((k) => k.timeUs > t);
      if (i < 0) {
        i = keys.length;
      }
      const a = keys[Math.max(0, i - 1)]!;
      const b = keys[Math.min(keys.length - 1, i)]!;
      v =
        b.timeUs > a.timeUs && t > a.timeUs
          ? (a.value as number) +
            ((b.value as number) - (a.value as number)) * ((t - a.timeUs) / (b.timeUs - a.timeUs))
          : (a.value as number);
    }
    return (
      v *
      (fadeIn ? Math.min(1, Math.max(0, t / fadeIn)) : 1) *
      (fadeOut ? Math.min(1, Math.max(0, (end - us) / fadeOut)) : 1)
    );
  };
  const times = [
    from,
    ...keys.map((k) => c.startUs + k.timeUs),
    c.startUs + fadeIn,
    end - fadeOut,
    to,
  ].filter((t) => t >= from && t <= to);
  return [...new Set(times)].sort((a, b) => a - b).map((us) => ({ us, value: value(us) }));
}
