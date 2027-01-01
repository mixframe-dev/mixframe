/** The mixing desk: clip, track and master strips as Web Audio nodes. Preview and export build the same one. */
import type { Evaluator } from '../../scene/document/evaluator';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;
const gainOf = (db: number): number => 10 ** (db / 20);
interface Strip {
  input: GainNode;
  output: GainNode;
  nodes: AudioNode[];
  shape: string;
  to: AudioNode | null;
  meter: AnalyserNode[] | null;
}

/** The browser's compressor adds its own make-up gain. This undoes it, so 0 dB of make-up means none. */
export const autoMakeup = (threshold: number, ratio: number): number => -0.6 * threshold * (1 - 1 / ratio);
/** Soft ceiling at -1 dB: untouched below -3 dB, and never over. */
export function ceilingCurve(): Float32Array<ArrayBuffer> {
  const n = 16385;
  const out = new Float32Array(n);
  const top = gainOf(-1);
  const knee = gainOf(-3);
  const room = top - knee;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 8 - 4;
    const a = Math.abs(x);
    out[i] = a <= knee ? x : Math.sign(x) * (knee + room * Math.tanh((a - knee) / room));
  }
  return out;
}

export class SoundGraph {
  private strips = new Map<Id, Strip>();
  private ceiling: { input: GainNode; output: AudioNode };
  constructor(
    readonly context: BaseAudioContext,
    destination: AudioNode,
    private readonly ev: () => Evaluator,
    private readonly metered = false,
  ) {
    const down = context.createGain();
    const shaper = context.createWaveShaper();
    down.gain.value = 0.25;
    shaper.curve = ceilingCurve();
    down.connect(shaper).connect(destination);
    this.ceiling = { input: down, output: shaper };
  }

  /** Where a clip's sound goes in. */
  input(id: Id): AudioNode {
    return this.strip(id).input;
  }

  /** What leaves a strip, before the ceiling: to measure it. */
  tap(id: Id): AudioNode {
    return this.strip(id).output;
  }

  /** Bring every strip in line with the document. */
  sync(): void {
    const { blocks } = this.ev().state;
    for (const [id, s] of this.strips) {
      if (blocks[id]) {
        this.settle(id, s);
      } else {
        this.drop(s);
        this.strips.delete(id);
      }
    }
  }

  /** Peak level of a track, a clip or the page right now, per side. */
  level(id: Id): [number, number] {
    const s = this.strips.get(id);
    if (!s?.meter) {
      return [0, 0];
    }
    return s.meter.map((m) => {
      const d = new Float32Array(m.fftSize);
      m.getFloatTimeDomainData(d);
      let top = 0;
      for (const v of d) {
        top = Math.max(top, Math.abs(v));
      }
      return top;
    }) as [number, number];
  }

  private strip(id: Id): Strip {
    let s = this.strips.get(id);
    if (s) {
      return s;
    }
    const c = this.context;
    const input = c.createGain();
    const output = c.createGain();
    // Mono comes in on both sides, so every later step sees stereo.
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    s = { input, output, nodes: [], shape: '', to: null, meter: null };
    this.strips.set(id, s);
    if (this.metered) {
      const split = c.createChannelSplitter(2);
      output.connect(split);
      s.meter = [0, 1].map((side) => {
        const a = c.createAnalyser();
        a.fftSize = 1024;
        split.connect(a, side);
        return a;
      });
    }
    this.settle(id, s);
    return s;
  }

  /** The next strip on the way out: the clip's track, the track of the nest it is in, the page. */
  private next(id: Id): AudioNode {
    const ev = this.ev();
    for (let at = ev.block(id).parent; at !== null; at = ev.block(at)?.parent ?? null) {
      const type = ev.block(at)?.type;
      if (type === 'track' || type === 'page') {
        return this.strip(at).input;
      }
    }
    return this.ceiling.input;
  }

  private settle(id: Id, s: Strip): void {
    const ev = this.ev();
    const b = ev.block(id);
    const on = b.type === 'track' || b.type === 'page' ? id : (ev.media(id) ?? id);
    const n = (k: string): number => ev.raw<number>(on, `sound/${k}`);
    const c = this.context;
    const eq = ev.raw<boolean>(on, 'sound/eq/enabled');
    const comp = ev.raw<boolean>(on, 'sound/compressor/enabled');
    const pan = n('pan');
    const shape = [eq, comp, pan !== 0].map(Number).join('');
    if (shape !== s.shape) {
      s.shape = shape;
      s.input.disconnect();
      for (const x of s.nodes) {
        x.disconnect();
      }
      s.nodes = [
        ...(eq
          ? (['highpass', 'lowshelf', 'peaking', 'peaking', 'highshelf', 'lowpass'] as const).map((type) => {
              const f = c.createBiquadFilter();
              f.type = type;
              return f;
            })
          : []),
        ...(comp ? [c.createDynamicsCompressor(), c.createGain()] : []),
        ...(pan !== 0 ? [c.createStereoPanner()] : []),
      ];
      [s.input, ...s.nodes, s.output].reduce((a, z) => {
        a.connect(z);
        return z;
      });
    }
    const put = (p: AudioParam, v: number): void => {
      if (c instanceof OfflineAudioContext || Math.abs(p.value - v) < 1e-9) {
        p.value = v;
      } else {
        p.setTargetAtTime(v, c.currentTime, 0.015);
      }
    };
    let i = 0;
    if (eq) {
      const top = c.sampleRate / 2 - 100;
      const bands: [string, boolean, boolean][] = [
        ['lowCut', false, false],
        ['low', true, false],
        ['lowMid', true, true],
        ['highMid', true, true],
        ['high', true, false],
        ['highCut', false, false],
      ];
      for (const [name, gain, q] of bands) {
        const f = s.nodes[i++] as BiquadFilterNode;
        put(f.frequency, Math.min(top, gain ? n(`eq/${name}/frequency`) : n(`eq/${name}`)));
        if (gain) {
          put(f.gain, n(`eq/${name}/gain`));
        }
        put(f.Q, q ? n(`eq/${name}/q`) : Math.SQRT1_2);
      }
    }
    if (comp) {
      const d = s.nodes[i++] as DynamicsCompressorNode;
      const g = s.nodes[i++] as GainNode;
      const threshold = n('compressor/threshold');
      const ratio = n('compressor/ratio');
      d.threshold.value = threshold;
      d.ratio.value = ratio;
      d.knee.value = 0;
      d.attack.value = n('compressor/attack');
      d.release.value = n('compressor/release');
      put(g.gain, gainOf(n('compressor/makeup') - autoMakeup(threshold, ratio)));
    }
    if (pan !== 0) {
      put((s.nodes[i++] as StereoPannerNode).pan, pan);
    }
    put(s.output.gain, gainOf(n('gain')) * (b.type === 'track' ? ev.raw<number>(id, 'playback/volume') : 1));
    const to = b.type === 'page' ? this.ceiling.input : this.next(id);
    if (to !== s.to) {
      if (s.to) {
        s.output.disconnect(s.to);
      }
      s.output.connect(to);
      s.to = to;
    }
  }

  private drop(s: Strip): void {
    for (const x of [s.input, s.output, ...s.nodes, ...(s.meter ?? [])]) {
      x.disconnect();
    }
  }
}
