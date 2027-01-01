/** The preview's speakers: the media engine schedules sound here, and it runs through the mixing desk. */
import type { AudioChannel, AudioOutput } from '@miraiclip/renderer';
import type { Evaluator } from '../../scene/document/evaluator';
import { blockOfClip } from '../compile';
import { SoundClock } from '../../media/audio/clock';
import { SoundGraph } from './graph';
import { missed } from '../../media/audio/read-ahead';
import { grain } from './mix';

class Channel implements AudioChannel {
  private gain: GainNode;
  private active = new Set<AudioBufferSourceNode>();
  constructor(
    private readonly context: AudioContext,
    into: AudioNode,
    private readonly clock: SoundClock,
  ) {
    this.gain = context.createGain();
    this.gain.connect(into);
  }

  schedule(native: unknown, whenUs: number, offsetUs: number, durationUs: number, rate: number): void {
    if (durationUs <= 0) {
      return;
    }
    whenUs -= this.clock.ahead * 1e6;
    const node = this.context.createBufferSource();
    const now = this.context.currentTime;
    const late = Math.max(0, now - whenUs / 1e6);
    node.buffer = native as AudioBuffer;
    node.playbackRate.value = rate;
    node.connect(this.gain);
    const hz = this.context.sampleRate;
    const first = Math.round((whenUs / 1e6) * hz);
    const frames = Math.round((whenUs / 1e6 + durationUs / 1e6 / rate) * hz) - first;
    const over = late * rate - durationUs / 1e6;
    if (over > 0) {
      missed(native, over);
      node.disconnect();
      return;
    }
    if (late > 0) {
      node.start(now, offsetUs / 1e6 + late * rate, Math.max(0, durationUs / 1e6 - late * rate));
    } else {
      node.start(first / hz, offsetUs / 1e6, grain(Math.max(1, frames), hz, rate));
    }
    this.active.add(node);
    node.onended = () => this.active.delete(node);
  }

  setGain(value: number): void {
    this.gain.gain.cancelScheduledValues(0);
    this.gain.gain.value = value;
  }

  setGainAutomation(points: readonly { atOutputUs: number; value: number }[]): void {
    if (!points.length) {
      return;
    }
    const shift = this.clock.ahead * 1e6;
    if (shift) {
      points = points.map((p) => ({ ...p, atOutputUs: p.atOutputUs - shift }));
    }
    const p = this.gain.gain;
    const now = this.context.currentTime;
    const first = points[0]!;
    p.cancelScheduledValues(0);
    // Start on the curve, not wherever the last playback left the fader.
    p.setValueAtTime(first.atOutputUs / 1e6 <= now ? valueAt(points, now * 1e6) : first.value, now);
    for (const { atOutputUs, value } of points) {
      if (atOutputUs / 1e6 > now) {
        p.linearRampToValueAtTime(value, atOutputUs / 1e6);
      }
    }
  }

  stopAll(): void {
    for (const n of this.active) {
      try {
        n.stop();
      } catch {
        /* it had ended */
      }
    }
    this.active.clear();
  }

  close(): void {
    this.stopAll();
    this.gain.disconnect();
  }
}
function valueAt(points: readonly { atOutputUs: number; value: number }[], us: number): number {
  const i = points.findIndex((p) => p.atOutputUs > us);
  if (i < 0) {
    return points[points.length - 1]!.value;
  }
  if (i === 0) {
    return points[0]!.value;
  }
  const a = points[i - 1]!;
  const b = points[i]!;
  return a.value + (b.value - a.value) * ((us - a.atOutputUs) / (b.atOutputUs - a.atOutputUs || 1));
}
export function createSoundOutput(
  volume: number,
  ev: () => Evaluator,
  onReturn: () => void = () => {},
): { output: AudioOutput; setGain(v: number): void; graph: SoundGraph } {
  const context = new AudioContext();
  const monitor = context.createGain();
  const graph = new SoundGraph(context, monitor, ev, true);
  const clock = new SoundClock(context, onReturn);
  // A phone says 'interrupted' where others say 'suspended', and a browser may refuse until the next click.
  const resume = (): void => {
    if (context.state !== 'running' && context.state !== 'closed') {
      void context.resume().catch(() => {});
    }
  };
  const gestures = ['pointerup', 'keydown'] as const;
  let wanted = false;
  const again = (): void => {
    if (wanted) {
      resume();
    }
  };
  for (const g of gestures) {
    globalThis.addEventListener?.(g, again, true);
  }
  monitor.gain.value = volume;
  monitor.connect(context.destination);
  return {
    graph,
    setGain: (v) => void monitor.gain.setTargetAtTime(v, context.currentTime, 0.015),
    output: {
      get currentTimeUs() {
        return clock.time * 1e6;
      },
      channel: (id) => new Channel(context, graph.input(blockOfClip(id)), clock),
      resume: () => {
        wanted = true;
        clock.begin();
        resume();
        return Promise.resolve();
      },
      close: () => {
        for (const g of gestures) {
          globalThis.removeEventListener?.(g, again, true);
        }
        void context.close();
      },
    },
  };
}
