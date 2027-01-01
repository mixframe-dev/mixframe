/** The shape of a sound, side by side for left and right: the lowest and highest sample in each slice of time. */
export interface Wave {
  /** Seconds where it starts. */
  from: number;
  perSecond: number;
  channels: { low: Float32Array; high: Float32Array }[];
  /** Slices filled so far. */
  done: number;
}
interface Chunk {
  timestampUs: number;
  native: unknown;
}
interface Source {
  chunksFrom(startUs: number): AsyncGenerator<Chunk, void, undefined>;
  dispose(): void;
}
export interface WaveOptions {
  from?: number;
  to: number;
  perSecond: number;
  signal?: AbortSignal | undefined;
  /** Told now and then with what there is so far. */
  onPart?: ((w: Wave) => void) | undefined;
}
/** Reads a stretch of a file piece by piece, so even an hour of sound never sits in memory at once. */
export async function readWave(
  source: Source,
  { from = 0, to, perSecond, signal, onPart }: WaveOptions,
): Promise<Wave> {
  const n = Math.max(1, Math.ceil((to - from) * perSecond));
  const w: Wave = { from, perSecond, channels: [], done: 0 };
  let told = performance.now();
  try {
    for await (const c of source.chunksFrom(Math.round(from * 1e6))) {
      signal?.throwIfAborted();
      const start = c.timestampUs / 1e6;
      const b = c.native as AudioBuffer;
      const rate = b.sampleRate;
      if (start >= to) {
        break;
      }
      for (let ch = 0; ch < Math.min(2, b.numberOfChannels); ch++) {
        const lane = (w.channels[ch] ??= {
          low: new Float32Array(n).fill(NaN),
          high: new Float32Array(n).fill(NaN),
        });
        const d = b.getChannelData(ch);
        const first = Math.max(0, Math.ceil((from - start) * rate));
        for (let i = first; i < d.length; i++) {
          const k = Math.floor((start + i / rate - from) * perSecond + 1e-6);
          const v = d[i]!;
          if (k >= n) {
            break;
          }
          if (!(lane.low[k]! <= v)) {
            lane.low[k] = v;
          }
          if (!(lane.high[k]! >= v)) {
            lane.high[k] = v;
          }
        }
      }
      w.done = Math.min(n, Math.max(0, Math.floor((start + b.duration - from) * perSecond)));
      if (onPart && performance.now() - told > 120) {
        told = performance.now();
        onPart(w);
      }
    }
  } finally {
    source.dispose();
  }
  w.done = n;
  return w;
}
