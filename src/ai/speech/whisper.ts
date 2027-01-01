/** Speech written down on the person's own computer: Whisper, by ONNX Runtime, on the graphics processor or without one. The sound doesn't leave the page. */
import { soundPart } from '../../media/audio/part';
import { ProviderError } from '../../core/http';
import type { MediaRef } from '../../core/schema/fields';
import { addressOf, Downloaded, folderOf, ModelThread, withinReach } from '../model-thread';
import type { ProviderMap, RunContext, Word } from '../providers';
import { clean, RATE, windows } from './whisper/windows';
import type { Heard } from './whisper/worker';

export type WhisperSize = 'tiny' | 'base' | 'small' | 'turbo';
export interface BrowserWhisperOptions {
  /**
   * `tiny`, `base`, `small` or `turbo`, from quick to precise, or the name of any Whisper on Hugging Face exported for word times.
   * Default `auto`: `small` with a graphics processor, `base` without one.
   */
  model?: WhisperSize | 'auto' | (string & {});
  /** Where the model lies: a folder with one folder for each model. Better your own copy than the default, Hugging Face. */
  models?: string;
  /** Where the files of ONNX Runtime lie. Default jsDelivr. */
  runtime?: string;
  /** `webgpu`, or `wasm` for the processor alone. Default: whichever this computer can do. */
  device?: 'auto' | 'webgpu' | 'wasm';
  /** What is spoken, such as `en`. Left out, it is worked out for each recording. */
  language?: string;
  label?: string;
  /** Get the model ready while people work. `true` downloads it without asking; `'downloaded'` only prepares what this browser already has. */
  preload?: boolean | 'downloaded';
  /** @internal People already agreed to the download. */
  agreed?: boolean;
  /** The thread itself, for tests. */
  worker?: () => Worker;
}
const BASE = 'onnx-community/whisper-';
const NAMES: Record<string, string> = {
  tiny: 'tiny_timestamped',
  base: 'base_timestamped',
  small: 'small_timestamped',
  turbo: 'large-v3-turbo_timestamped',
};
/** Megabytes to download, with a graphics processor and without. */
const SIZES: Record<string, [number, number]> = {
  tiny: [120, 41],
  base: [206, 77],
  small: [586, 249],
  turbo: [759, 1085],
};
const heard = new Downloaded('nle.whisper');

/** What this computer would use, or why it can't. */
export async function whisperHere(
  o: BrowserWhisperOptions = {},
  gpu: { requestAdapter(o?: object): Promise<any> } | undefined = (
    globalThis.navigator as { gpu?: any } | undefined
  )?.gpu,
): Promise<{ ok: true; device: 'webgpu' | 'wasm'; model: string } | { ok: false; reason: string }> {
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
    return { ok: false, reason: 'This browser has no WebAssembly' };
  }
  let device: 'webgpu' | 'wasm' = 'wasm';
  if (o.device !== 'wasm') {
    const a = await gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
    const soft =
      !a ||
      a.isFallbackAdapter ||
      a.info?.isFallbackAdapter ||
      /swiftshader|llvmpipe|basic render/i.test(
        `${a.info?.architecture} ${a.info?.description} ${a.info?.device}`,
      );
    if (!soft && a.limits.maxStorageBufferBindingSize >= 128e6) {
      device = 'webgpu';
    } else if (o.device === 'webgpu') {
      return { ok: false, reason: 'There is no graphics processor to use' };
    }
  }
  const model = !o.model || o.model === 'auto' ? (device === 'webgpu' ? 'small' : 'base') : o.model;
  return { ok: true, device, model };
}
const nameOf = (model: string): string => (NAMES[model] ? BASE + NAMES[model] : model);
/** Whether the model can be had from this page. */
export const whisperWithinReach = (o: BrowserWhisperOptions, model: string): Promise<boolean> =>
  withinReach(o.models, nameOf(model), heard);

export function browserWhisper(
  o: BrowserWhisperOptions & {
    /** What `whisperHere` said. */
    here: { device: 'webgpu' | 'wasm'; model: string };
  },
): ProviderMap {
  const { device, model } = o.here;
  const id = nameOf(model);
  const key = `${addressOf(o.models, id)}#${device}`;
  const bytes = SIZES[model]?.[device === 'webgpu' ? 0 : 1] ?? 0;
  const thread = new ModelThread({
    name: 'The speech model',
    load: {
      task: 'speech',
      model: id,
      device,
      from: folderOf(o.models),
      dtype:
        device === 'webgpu'
          ? { encoder_model: model === 'turbo' ? 'q4' : 'fp32', decoder_model_merged: 'q4' }
          : { encoder_model: 'q8', decoder_model_merged: 'q8' },
    },
    runtime: o.runtime,
    worker: o.worker,
    stays: !!o.preload,
    onReady: () => heard.add(key),
  });
  const hear = async (
    audio: MediaRef,
    language: string | null,
    ctx: RunContext,
  ): Promise<{ words: Word[]; language: string }> => {
    const first = audio.start ?? 0;
    const total = (audio.end ?? audio.duration ?? 0) - first;
    const words: Word[] = [];
    let tongue = language;
    let at = 0;
    const ready = thread.start(ctx);
    ready.catch(() => {});
    for (;;) {
      ctx.signal.throwIfAborted();
      const span = total ? Math.min(300, total - at) : undefined;
      if (span !== undefined && span < 0.05) {
        break;
      }
      const part = await soundPart(
        { ...audio, start: first + at, ...(span ? { end: first + at + span } : {}) },
        { rate: RATE },
      );
      const x = part.buffer?.getChannelData(0);
      if (!x) {
        throw new ProviderError('The sound could not be read here');
      }
      const more = !!span && at + span < total - 0.05;
      const { list, rest: next } = windows(x, { more });
      await ready;
      for (const [i, z] of list.entries()) {
        ctx.signal.throwIfAborted();
        const seconds = (z.to - z.from) / RATE;
        ctx.progress(total ? (at + z.from / RATE) / total : i / list.length, 'Listening');
        const r = await Promise.race([
          thread.ask<Heard>({ audio: x.slice(z.from, z.to), language: tongue }),
          new Promise<never>((_, no) =>
            ctx.signal.addEventListener('abort', () => no(ctx.signal.reason), { once: true }),
          ),
        ]);
        if (!tongue && seconds > 3 && r.words.length) {
          tongue = r.language;
        }
        for (const v of clean(r.words, seconds)) {
          words.push({ text: v.text, start: at + z.from / RATE + v.start, end: at + z.from / RATE + v.end });
        }
      }
      if (!more) {
        break;
      }
      at += Math.max(1, next / RATE);
    }
    return { words, language: tongue ?? '' };
  };
  const ready = heard.has(key);
  return {
    'speech-to-text': {
      id: 'whisper',
      label: o.label ?? 'On this computer',
      description: 'Runs on this computer. The sound doesn’t leave the page.',
      local: true,
      concurrency: 1,
      retries: 0,
      timeout: 6 * 3600,
      setup: async () =>
        o.preload === true || o.agreed || heard.has(key) || thread.busy
          ? null
          : { bytes: bytes * 1e6, about: 'The speech model is kept for next time.' },
      warm: async (ctx) => {
        if (
          (o.preload === 'downloaded' && !ready) ||
          (!ready && (navigator as { connection?: { saveData?: boolean } }).connection?.saveData)
        ) {
          return;
        }
        await thread.start(ctx);
        ctx.signal.throwIfAborted();
        await thread.ask({ audio: new Float32Array(RATE), language: 'en' });
      },
      run: async (i: { audio: MediaRef; language?: string }, ctx) => {
        try {
          const r = await hear(i.audio, i.language || o.language || null, ctx);
          return { text: r.words.map((w) => w.text).join(' '), data: r, model: id };
        } finally {
          thread.rest();
        }
      },
    },
  };
}
/** Whether the model is in this browser already. */
export const whisperKept = (o: BrowserWhisperOptions, here: { device: string; model: string }): boolean =>
  heard.has(`${addressOf(o.models, nameOf(here.model))}#${here.device}`);
