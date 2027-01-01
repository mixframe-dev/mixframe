/** Loudness as broadcasters and platforms measure it: ITU-R BS.1770-4, gated. */
export interface Loudness {
  /** LUFS over the whole program, or -Infinity for silence. */
  integrated: number;
  /** Loudest three seconds, LUFS. */
  shortTerm: number;
  /** Highest sample between samples too, dBTP. */
  peak: number;
}
type Biquad = [number, number, number, number, number];
/** The two K-weighting filters for any sample rate. */
export function kWeighting(rate: number): [Biquad, Biquad] {
  const shelf = ((): Biquad => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate);
    const q = 0.7071752369554196;
    const vh = 10 ** (3.999843853973347 / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return [
      (vh + (vb * k) / q + k * k) / a0,
      (2 * (k * k - vh)) / a0,
      (vh - (vb * k) / q + k * k) / a0,
      (2 * (k * k - 1)) / a0,
      (1 - k / q + k * k) / a0,
    ];
  })();
  const pass = ((): Biquad => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  })();
  return [shelf, pass];
}
/** Feed it buffers in order, then ask for the result. */
export class LoudnessMeter {
  private readonly filters: [Biquad, Biquad];
  private state: number[][] = [];
  private steps: number[] = [];
  private sum = 0;
  private count = 0;
  private top = 0;
  private tail: number[][] = [];
  private readonly step: number;
  constructor(private readonly rate: number) {
    this.filters = kWeighting(rate);
    this.step = Math.round(rate / 10);
  }

  push(channels: readonly Float32Array[]): void {
    const n = channels[0]?.length ?? 0;
    const [[a, b, c, d, e], [f, g, h, i, j]] = this.filters;
    while (this.state.length < channels.length) {
      this.state.push([0, 0, 0, 0]);
      this.tail.push([0, 0, 0]);
    }
    for (let s = 0; s < n; s++) {
      for (let k = 0; k < channels.length; k++) {
        const x = channels[k]![s]!;
        const z = this.state[k]!;
        const y = a * x + z[0]!;
        z[0] = b * x - d * y + z[1]!;
        z[1] = c * x - e * y;
        const w = f * y + z[2]!;
        z[2] = g * y - i * w + z[3]!;
        z[3] = h * y - j * w;
        this.sum += w * w;
        const t = this.tail[k]!;
        const at = Math.abs(x);
        if (at > this.top) {
          this.top = at;
        }
        // The curve through four samples can rise above all of them.
        if (Math.abs(t[1]!) > this.top * 0.7 || Math.abs(t[2]!) > this.top * 0.7) {
          for (const u of [0.25, 0.5, 0.75]) {
            const v = Math.abs(cubic(t[0]!, t[1]!, t[2]!, x, u));
            if (v > this.top) {
              this.top = v;
            }
          }
        }
        t[0] = t[1]!;
        t[1] = t[2]!;
        t[2] = x;
      }
      if (++this.count === this.step) {
        this.steps.push(this.sum / this.step);
        this.sum = 0;
        this.count = 0;
      }
    }
  }

  result(): Loudness {
    const windows = (size: number): number[] => {
      const out: number[] = [];
      for (let i = size; i <= this.steps.length; i++) {
        let v = 0;
        for (let k = i - size; k < i; k++) {
          v += this.steps[k]!;
        }
        out.push(v / size);
      }
      return out;
    };
    const lufs = (v: number): number => -0.691 + 10 * Math.log10(v);
    const mean = (l: number[]): number => l.reduce((x, y) => x + y, 0) / l.length;
    let blocks = windows(4).filter((v) => v > 0 && lufs(v) > -70);
    if (blocks.length) {
      const gate = lufs(mean(blocks)) - 10;
      blocks = blocks.filter((v) => lufs(v) > gate);
    }
    return {
      integrated: blocks.length ? lufs(mean(blocks)) : -Infinity,
      shortTerm: Math.max(-Infinity, ...windows(30).map((v) => (v > 0 ? lufs(v) : -Infinity))),
      peak: this.top > 0 ? 20 * Math.log10(this.top) : -Infinity,
    };
  }
}
const cubic = (a: number, b: number, c: number, d: number, t: number): number =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
