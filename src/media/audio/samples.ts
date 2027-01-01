/** One stretch of a file's sound, as models like to get it: a small WAV. */
import type { MediaRef } from '../../core/schema/fields';
export interface PartOptions {
  /** Samples a second. Default 44100. */
  rate?: number;
  /** No longer than this, in seconds. */
  max?: number;
  /** Leave out silence at both ends, and bring quiet speech up. */
  tidy?: boolean;
  stereo?: boolean;
}
export interface Part {
  wav: Blob;
  buffer: AudioBuffer | null;
  duration: number;
}

export function wavOf(channels: readonly Float32Array[], rate: number): Blob {
  const n = channels[0]!.length;
  const c = channels.length;
  const v = new DataView(new ArrayBuffer(44 + n * c * 2));
  const text = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) {
      v.setUint8(at + i, s.charCodeAt(i));
    }
  };
  text(0, 'RIFF');
  v.setUint32(4, 36 + n * c * 2, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, c, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * c * 2, true);
  v.setUint16(32, c * 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, n * c * 2, true);
  for (let i = 0, at = 44; i < n; i++) {
    for (const x of channels) {
      v.setInt16(at, Math.max(-1, Math.min(1, x[i]!)) * 32767, true);
      at += 2;
    }
  }
  return new Blob([v.buffer], { type: 'audio/wav' });
}
/** The stretch from `start` to `end` of whatever the file is, video included. */
export async function soundPart(m: MediaRef, o: PartOptions = {}): Promise<Part> {
  const rate = o.rate ?? 44100;
  const from = m.start ?? 0;
  // On a server there is nothing to decode with, so the file goes as it is.
  if (typeof OfflineAudioContext === 'undefined') {
    const wav = m.blob ?? (await (await fetch(m.uri)).blob());
    return { wav, buffer: null, duration: (m.end ?? m.duration ?? 0) - from };
  }
  const { ALL_FORMATS, AudioBufferSink, BlobSource, Input } = await import('mediabunny');
  const { sourceOf } = await import('../source');
  const input = new Input({
    source: m.blob ? new BlobSource(m.blob) : sourceOf(m.uri),
    formats: ALL_FORMATS,
  });
  let pieces: { buffer: AudioBuffer; timestamp: number }[] = [];
  let end = m.end ?? m.duration ?? Infinity;
  if (o.max && !o.tidy) {
    end = Math.min(end, from + o.max);
  } else if (o.max) {
    end = Math.min(end, from + o.max * 2);
  }
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) {
      throw new Error('There is no sound in this file');
    }
    end = Math.min(end, await track.computeDuration());
    if (await track.canDecode()) {
      for await (const p of new AudioBufferSink(track).buffers(from, end)) {
        pieces.push(p);
      }
    } else {
      pieces = [
        {
          buffer: await new OfflineAudioContext(1, 1, 48000).decodeAudioData(
            await (m.blob ?? (await (await fetch(m.uri)).blob())).arrayBuffer(),
          ),
          timestamp: 0,
        },
      ];
    }
  } finally {
    input.dispose();
  }
  const length = end - from;
  if (!(length > 0.02)) {
    throw new Error('This part has no sound');
  }
  const context = new OfflineAudioContext(o.stereo ? 2 : 1, Math.ceil(length * rate), rate);
  for (const p of pieces) {
    const s = context.createBufferSource();
    const at = p.timestamp - from;
    s.buffer = p.buffer;
    s.connect(context.destination);
    if (at >= 0) {
      s.start(at);
    } else if (-at < p.buffer.duration) {
      s.start(0, -at);
    }
  }
  let buffer = await context.startRendering();
  if (o.tidy) {
    buffer = tidy(buffer, o.max);
  }
  return {
    wav: wavOf(
      Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)),
      rate,
    ),
    buffer,
    duration: buffer.duration,
  };
}
function tidy(b: AudioBuffer, max = Infinity): AudioBuffer {
  const x = b.getChannelData(0);
  const step = Math.round(b.sampleRate / 100);
  let top = 0;
  for (const v of x) {
    top = Math.max(top, Math.abs(v));
  }
  if (top < 0.002) {
    throw new Error('This part is silent');
  }
  const loud = (i: number): boolean => {
    for (let k = i; k < Math.min(x.length, i + step); k++) {
      if (Math.abs(x[k]!) > top * 0.03) {
        return true;
      }
    }
    return false;
  };
  let a = 0;
  let z = x.length;
  while (a < z && !loud(a)) {
    a += step;
  }
  while (z > a + step && !loud(z - step)) {
    z -= step;
  }
  a = Math.max(0, a - step * 5);
  z = Math.min(x.length, z + step * 10, a + Math.floor(max * b.sampleRate));
  const out = new AudioBuffer({ length: z - a, sampleRate: b.sampleRate, numberOfChannels: 1 });
  const y = out.getChannelData(0);
  const gain = Math.min(8, 0.8 / top);
  for (let i = a; i < z; i++) {
    y[i - a] = x[i]! * gain;
  }
  return out;
}
/** Several stretches after one another, with a breath between them. */
export async function soundParts(list: readonly MediaRef[], o: PartOptions = {}): Promise<Part> {
  if (list.length === 1) {
    return soundPart(list[0]!, o);
  }
  const rate = o.rate ?? 44100;
  const got: Float32Array[] = [];
  let size = 0;
  const most = (o.max ?? Infinity) * rate;
  for (const m of list) {
    if (size >= most) {
      break;
    }
    const p = await soundPart(m, { ...o, stereo: false }).catch(() => null);
    if (!p?.buffer) {
      continue;
    }
    got.push(p.buffer.getChannelData(0), new Float32Array(Math.round(rate * 0.2)));
    size += p.buffer.length + rate * 0.2;
  }
  if (!got.length) {
    throw new Error('This part is silent');
  }
  const all = new Float32Array(Math.min(most, size) | 0);
  let at = 0;
  for (const g of got) {
    all.set(g.subarray(0, Math.max(0, all.length - at)), Math.min(at, all.length));
    at += g.length;
  }
  const buffer = new AudioBuffer({ length: all.length, sampleRate: rate, numberOfChannels: 1 });
  buffer.copyToChannel(all, 0);
  return { wav: wavOf([all], rate), buffer, duration: buffer.duration };
}
