/**
 * Sound that plays backwards, or at another speed without changing pitch. It reaches the player as a source of
 * its own, worked out piece by piece while it plays, so the preview and the export hear the same thing.
 */
import type { AudioSourceFactory, AudioTrackSource } from '@miraiclip/renderer';
import type { Remap } from '../../scene/document/evaluator';
import { remapOf } from '../../scene/document/evaluator';
import type { Keyframe } from '../../scene/document/types';

export interface VoiceSpec {
  uri: string;
  /** Length of the file. */
  total: number;
  trim: number;
  /** Length of one pass, when it repeats. */
  span: number | null;
  reversed: boolean;
  pitch: boolean;
  speed: number;
  keys: readonly Keyframe[] | null;
  /** Seconds on the timeline. */
  length: number;
}
const MARK = 'voice:';
export const voiceSrc = (s: VoiceSpec): string => MARK + JSON.stringify(s);
/** Seconds into the file, or into the file played backwards, at a time on the clip. */
const placeOf = (s: VoiceSpec): ((t: number) => number) => {
  const map: Remap = remapOf(s.keys ?? undefined, s.speed);
  return (t) => {
    const played = map.at(Math.max(0, t));
    return s.trim + (s.span ? played % s.span : played);
  };
};

/** A file's samples by position, read in blocks and kept while they are near. */
class Samples {
  private blocks = new Map<number, Promise<Float32Array[]>>();
  rate = 48000;
  channels = 1;
  constructor(
    private readonly open: () => Promise<AudioTrackSource | null>,
    private readonly total: number,
    private readonly reversed: boolean,
  ) {}

  private static readonly SECONDS = 2;
  private source: Promise<AudioTrackSource | null> | null = null;
  async ready(): Promise<boolean> {
    const b = await this.block(0);
    return b.length > 0;
  }

  private block(i: number): Promise<Float32Array[]> {
    let b = this.blocks.get(i);
    if (b) {
      this.blocks.delete(i);
      this.blocks.set(i, b);
      return b;
    }
    b = this.load(i);
    this.blocks.set(i, b);
    b.catch(() => this.blocks.delete(i));
    if (this.blocks.size > 6) {
      this.blocks.delete(this.blocks.keys().next().value!);
    }
    return b;
  }

  private async load(i: number): Promise<Float32Array[]> {
    const source = await (this.source ??= this.open());
    if (!source) {
      return [];
    }
    const from = i * Samples.SECONDS;
    const to = from + Samples.SECONDS;
    let out: Float32Array[] = [];
    for await (const c of source.chunksFrom(Math.round(from * 1e6))) {
      const at = c.timestampUs / 1e6;
      const buffer = c.native as AudioBuffer;
      if (!out.length) {
        this.rate = buffer.sampleRate;
        this.channels = Math.min(2, buffer.numberOfChannels);
        out = Array.from(
          { length: this.channels },
          () => new Float32Array(Math.round(Samples.SECONDS * this.rate)),
        );
      }
      if (at >= to) {
        break;
      }
      const offset = Math.round((at - from) * this.rate);
      const skip = Math.max(0, -offset);
      for (let ch = 0; ch < this.channels; ch++) {
        const d = buffer.getChannelData(ch);
        const room = out[ch]!.length - Math.max(0, offset);
        if (room > 0 && d.length > skip) {
          out[ch]!.set(d.subarray(skip, Math.min(d.length, skip + room)), Math.max(0, offset));
        }
      }
    }
    return out;
  }

  /** Samples from a position on, in play order. Silence outside the file. */
  async read(position: number, count: number): Promise<Float32Array[]> {
    const out = Array.from({ length: this.channels }, () => new Float32Array(count));
    const size = Math.round(Samples.SECONDS * this.rate);
    const end = Math.round(this.total * this.rate);
    const first = this.reversed ? end - position - count : position;
    for (let at = Math.max(0, first); at < first + count;) {
      const i = Math.floor(at / size);
      const b = await this.block(i);
      const from = at - i * size;
      const n = Math.min(size - from, first + count - at);
      for (let ch = 0; ch < Math.min(out.length, b.length); ch++) {
        out[ch]!.set(b[ch]!.subarray(from, from + n), at - first);
      }
      at += n;
    }
    if (this.reversed) {
      for (const o of out) {
        o.reverse();
      }
    }
    return out;
  }

  dispose(): void {
    this.blocks.clear();
    void this.source?.then(
      (s) => s?.dispose(),
      () => {},
    );
  }
}

/** Seconds handed over at a time. */
const PIECE = 0.24;
async function* render(
  s: VoiceSpec,
  samples: Samples,
  startUs: number,
  make: (channels: Float32Array[], rate: number) => unknown,
): AsyncGenerator<{ timestampUs: number; durationUs: number; native: never }, void, undefined> {
  if (!(await samples.ready())) {
    return;
  }
  const rate = samples.rate;
  const place = placeOf(s);
  const pieces = Math.ceil(s.length / PIECE - 1e-9);
  const size = Math.round(PIECE * rate);
  const first = Math.max(0, Math.floor(startUs / 1e6 / PIECE + 1e-6));
  const give = (
    i: number,
    out: Float32Array[],
  ): { timestampUs: number; durationUs: number; native: never } => ({
    timestampUs: Math.round((i * size * 1e6) / rate),
    durationUs: Math.round((size * 1e6) / rate),
    native: make(out, rate) as never,
  });
  if (!s.pitch) {
    // Faster is higher, like tape.
    for (let i = first; i < pieces; i++) {
      const at = Array.from({ length: size }, (_, n) => place((i * size + n) / rate) * rate);
      const low = Math.floor(Math.min(...minmax(at))) - 2;
      const high = Math.ceil(Math.max(...minmax(at))) + 3;
      const src = await samples.read(low, high - low);
      const out = src.map(() => new Float32Array(size));
      for (let ch = 0; ch < src.length; ch++) {
        const d = src[ch]!;
        const o = out[ch]!;
        for (let n = 0; n < size; n++) {
          const x = at[n]! - low;
          const k = Math.floor(x);
          const f = x - k;
          const a = d[k - 1]!;
          const b = d[k]!;
          const c = d[k + 1]!;
          const e = d[k + 2]!;
          o[n] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)));
        }
      }
      yield give(i, out);
    }
    return;
  }
  // Overlapping grains, each taken from where it best carries on from the last one, so pitch stays and nothing flutters.
  const hop = Math.round(rate * 0.016);
  const grain = hop * 2;
  const search = Math.round(rate * 0.012);
  const window = Float32Array.from(
    { length: grain },
    (_, n) => 0.5 - 0.5 * Math.cos((Math.PI * 2 * (n + 0.5)) / grain),
  );
  let k = Math.floor((first * size) / hop) - 1;
  let last: { position: number } | null = null;
  let tail: Float32Array[] | null = null;
  let pending: Float32Array[] = Array.from({ length: samples.channels }, () => new Float32Array(0));
  let pendingAt = (k + 1) * hop;
  for (let i = first; i < pieces; i++) {
    const want = (i + 1) * size;
    const parts: Float32Array[][] = pending.map((p) => [p]);
    let have = pendingAt + pending[0]!.length;
    while (have < want) {
      const target = Math.round(place(Math.max(0, (k * hop + hop) / rate)) * rate) - hop;
      let best = target;
      if (last) {
        const natural = last.position + hop;
        if (Math.abs(natural - target) <= 2) {
          best = natural;
        } else {
          const [now, around] = await Promise.all([
            samples.read(natural, hop),
            samples.read(target - search, hop + search * 2),
          ]);
          best = target - search + match(mono(now), mono(around), search * 2);
        }
      }
      const src = await samples.read(best, grain);
      const out = src.map((d, ch) => {
        const o = new Float32Array(hop);
        const t = tail?.[ch];
        for (let n = 0; n < hop; n++) {
          o[n] = d[n]! * window[n]! + (t ? t[n]! : 0);
        }
        return o;
      });
      const next = src.map((d) => {
        const o = new Float32Array(hop);
        for (let n = 0; n < hop; n++) {
          o[n] = d[n + hop]! * window[n + hop]!;
        }
        return o;
      });
      // The very first grain only fades in, so it is there for its tail.
      if (tail) {
        out.forEach((o, ch) => parts[ch]!.push(o));
        have += hop;
      }
      tail = next;
      last = { position: best };
      k++;
    }
    const joined = parts.map((p) => {
      const o = new Float32Array(p.reduce((n, x) => n + x.length, 0));
      let at = 0;
      for (const x of p) {
        o.set(x, at);
        at += x.length;
      }
      return o;
    });
    const skip = Math.max(0, i * size - pendingAt);
    yield give(
      i,
      joined.map((o) => o.slice(skip, skip + size)),
    );
    pending = joined.map((o) => o.slice(skip + size));
    pendingAt = want;
  }
}
const minmax = (l: readonly number[]): [number, number] => {
  let a = Infinity;
  let b = -Infinity;
  for (const x of l) {
    if (x < a) {
      a = x;
    }
    if (x > b) {
      b = x;
    }
  }
  return [a, b];
};
const mono = (d: Float32Array[]): Float32Array => {
  if (d.length < 2) {
    return d[0]!;
  }
  const o = new Float32Array(d[0]!.length);
  for (let i = 0; i < o.length; i++) {
    o[i] = d[0]![i]! + d[1]![i]!;
  }
  return o;
};
/** Where a stretch looks most like another: a rough look first, then exactly. */
function match(want: Float32Array, among: Float32Array, reach: number): number {
  const score = (at: number, step: number): number => {
    let dot = 0;
    let power = 1e-9;
    for (let n = 0; n < want.length; n += step) {
      const v = among[at + n]!;
      dot += want[n]! * v;
      power += v * v;
    }
    return dot / Math.sqrt(power);
  };
  let best = reach / 2;
  let top = score(Math.round(best), 4) + 1e-6;
  for (let at = 0; at <= reach; at += 6) {
    const s = score(at, 4);
    if (s > top) {
      top = s;
      best = at;
    }
  }
  const from = Math.max(0, Math.round(best) - 6);
  const to = Math.min(reach, Math.round(best) + 6);
  top = -Infinity;
  for (let at = from; at <= to; at++) {
    const s = score(at, 1);
    if (s > top) {
      top = s;
      best = at;
    }
  }
  return Math.round(best);
}
/** Opens files as before, and worked-out sound on top of them. */
export function withVoices(
  open: AudioSourceFactory,
  make: (channels: Float32Array[], rate: number) => unknown = toBuffer,
): AudioSourceFactory {
  return async (id, src) => {
    if (typeof src !== 'string' || !src.startsWith(MARK)) {
      return open(id, src);
    }
    const s = JSON.parse(src.slice(MARK.length)) as VoiceSpec;
    const probe = await open(s.uri, s.uri);
    if (!probe) {
      return null;
    }
    probe.dispose();
    const all = new Set<Samples>();
    return {
      chunksFrom: (us) => {
        const samples = new Samples(() => open(s.uri, s.uri), s.total, s.reversed);
        all.add(samples);
        const run = render(s, samples, us, make);
        return (async function* () {
          try {
            yield* run;
          } finally {
            samples.dispose();
            all.delete(samples);
          }
        })();
      },
      dispose: () => {
        for (const x of all) {
          x.dispose();
        }
        all.clear();
      },
    } as AudioTrackSource;
  };
}
function toBuffer(channels: Float32Array[], rate: number): AudioBuffer {
  const b = new AudioBuffer({
    numberOfChannels: channels.length,
    length: channels[0]!.length,
    sampleRate: rate,
  });
  channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return b;
}
