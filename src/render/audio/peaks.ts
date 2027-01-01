/** Where the mix, or a track in it, goes over full scale. Works in the background, ten seconds at a time, and only again where something changed. */
import type { AudioSourceFactory } from '@miraiclip/renderer';
import type { ProjectDocument } from '@miraiclip/core';
import type { Evaluator } from '../../scene/document/evaluator';
import type { DesignBlockId } from '../../scene/document/types';
import { soundTracks } from '../../scene/sound/ducking';
import { mixTaps } from './mix';

type Id = DesignBlockId;
export interface Peak {
  /** Track, or the page for the whole mix. */
  id: Id;
  start: number;
  end: number;
  /** Decibels over full scale. */
  over: number;
}
export const CHUNK = 10;
/** Steps a second that levels are kept at. */
export const STEP = 50;
/** Overs closer than this read as one. */
const JOIN = 0.2;

/** Highest sample in every step, both sides together. */
export function loudestSteps(sides: readonly Float32Array[], rate: number): Float32Array {
  const size = rate / STEP;
  const out = new Float32Array(Math.ceil((sides[0]?.length ?? 0) / size));
  for (const s of sides) {
    for (let k = 0; k < out.length; k++) {
      let top = out[k]!;
      for (let i = Math.ceil(k * size), end = Math.min(s.length, Math.ceil((k + 1) * size)); i < end; i++) {
        const v = s[i]!;
        if (v > top) {
          top = v;
        } else if (-v > top) {
          top = -v;
        }
      }
      out[k] = top;
    }
  }
  return out;
}
/** Runs of steps at or over full scale. */
export function oversOf(id: Id, steps: ArrayLike<number>): Peak[] {
  const out: Peak[] = [];
  for (let i = 0; i < steps.length; i++) {
    const v = steps[i]!;
    if (!(v >= 0.9999)) {
      continue;
    }
    const start = i / STEP;
    const end = (i + 1) / STEP;
    const over = 20 * Math.log10(v);
    const last = out[out.length - 1];
    if (last && start - last.end < JOIN) {
      last.end = end;
      last.over = Math.max(last.over, over);
    } else {
      out.push({ id, start, end, over });
    }
  }
  return out;
}
/** What a stretch sounds like depends on this and nothing else. */
function signature(
  doc: ProjectDocument,
  ev: Evaluator,
  ids: readonly Id[],
  from: number,
  to: number,
): string {
  const clips = Object.values(doc.clips).filter(
    (c) =>
      (c.kind === 'audio' || c.kind === 'video') &&
      c.startUs < to * 1e6 &&
      c.startUs + c.durationUs > (from - 2) * 1e6,
  );
  const strips = [
    ...ids,
    ...new Set(clips.map((c) => ev.media(Number(/\d+/.exec(c.id)?.[0]))).filter((x): x is Id => x !== null)),
  ];
  return JSON.stringify([
    clips,
    strips.map((id) => [
      id,
      Object.entries(ev.block(id)?.props ?? {}).filter(
        ([k]) => k.startsWith('sound/') || k === 'playback/volume',
      ),
    ]),
  ]);
}
export class PeakWatch {
  private known = new Map<number, { sign: string; steps: Map<Id, Float32Array> }>();
  /** Every place that is too loud, in time order. */
  list: Peak[] = [];
  /** @param open how to read a sound file */
  constructor(private readonly open: AudioSourceFactory) {}
  async run(
    doc: ProjectDocument,
    ev: Evaluator,
    page: Id,
    end: number,
    o: {
      signal: AbortSignal;
      near?: number;
      /** Waits while there is something more urgent. */
      rest?: () => Promise<void>;
    },
  ): Promise<Peak[]> {
    const tracks = soundTracks(ev, page)
      .filter((t) => t.clips.length && !t.muted)
      .map((t) => t.id);
    const ids = [page, ...tracks];
    const n = Math.ceil(end / CHUNK - 1e-6);
    const chunks = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => Math.abs(a - (o.near ?? 0) / CHUNK) - Math.abs(b - (o.near ?? 0) / CHUNK),
    );
    for (const k of [...this.known.keys()]) {
      if (k >= n) {
        this.known.delete(k);
      }
    }
    for (const k of chunks) {
      const from = k * CHUNK;
      const to = Math.min(end, from + CHUNK);
      const sign = signature(doc, ev, ids, from, to);
      if (this.known.get(k)?.sign === sign) {
        continue;
      }
      await o.rest?.();
      const steps = new Map<Id, Float32Array>();
      // An offline mix holds 32 channels at most: 15 tracks and the mix at a time.
      for (let i = 0; i < Math.max(1, tracks.length); i += 15) {
        const part = [page, ...tracks.slice(i, i + 15)];
        const heard = await mixTaps({
          document: doc,
          evaluator: ev,
          startUs: from * 1e6,
          endUs: to * 1e6,
          openAudio: this.open,
          signal: o.signal,
          taps: part,
        });
        part.forEach((id, j) => steps.set(id, loudestSteps(heard.slice(j * 2, j * 2 + 2), 48000)));
      }
      o.signal.throwIfAborted();
      this.known.set(k, { sign, steps });
      // Leave room for everything else the page is doing.
      await new Promise((r) => setTimeout(r));
    }
    const all = new Map<Id, Float32Array>();
    for (const id of ids) {
      const line = new Float32Array(n * CHUNK * STEP);
      for (const [k, v] of this.known) {
        const s = v.steps.get(id);
        if (s) {
          line.set(s.subarray(0, Math.max(0, line.length - k * CHUNK * STEP)), k * CHUNK * STEP);
        }
      }
      all.set(id, line);
    }
    return (this.list = [...all]
      .flatMap(([id, line]) => oversOf(id, line))
      .sort((a, b) => a.start - b.start));
  }
}
