/** Models on their own thread, so they never hold up the picture: Whisper, and the one that finds the subject of a picture. Everything arrives in messages. */
import { AutoModel, env, pipeline, Tensor } from '@huggingface/transformers';

export interface LoadRequest {
  task: 'speech' | 'cutout';
  model: string;
  device: 'webgpu' | 'wasm';
  dtype: Record<string, string> | string;
  /** Where the model lies, or null for Hugging Face. */
  from: string | null;
  /** Where ONNX Runtime's own files lie. */
  runtime: string;
  threads: number;
}
export type Request =
  | { id: number; load: LoadRequest }
  | { id: number; audio: Float32Array; language: string | null }
  | { id: number; picture: ImageBitmap };
export interface Heard {
  words: { text: string; start: number; end: number }[];
  language: string;
}

let speech: any = null;
let subject: any = null;
let forced = false;
const say = (m: object): void => (self as unknown as Worker).postMessage(m);
async function load(o: LoadRequest): Promise<void> {
  env.allowLocalModels = false;
  env.useBrowserCache = typeof caches !== 'undefined';
  if (o.from) {
    env.remoteHost = o.from;
    env.remotePathTemplate = '{model}/';
  }
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = o.runtime;
  wasm.numThreads = o.threads;
  wasm.proxy = false;
  const files = new Map<string, [number, number]>();
  const progress_callback = (p: any): void => {
    if (p.status !== 'progress' || !p.total) {
      return;
    }
    files.set(p.file, [p.loaded, p.total]);
    let got = 0;
    let all = 0;
    for (const [a, b] of files.values()) {
      got += a;
      all += b;
    }
    say({ loaded: got, total: all });
  };
  if (o.task === 'cutout') {
    subject = await AutoModel.from_pretrained(o.model, {
      device: o.device,
      dtype: o.dtype as never,
      progress_callback,
    });
    return;
  }
  speech = await pipeline('automatic-speech-recognition', o.model, {
    device: o.device,
    dtype: o.dtype as never,
    progress_callback,
  });
  forced = !!speech.model.generation_config?.is_multilingual;
}
/** Which language it is: the model's own first guess after hearing the start. */
async function tongue(audio: Float32Array): Promise<string> {
  if (!forced) {
    return 'en';
  }
  const { input_features } = await speech.processor(audio);
  const g = speech.model.generation_config;
  const start = new Tensor('int64', [BigInt(g.decoder_start_token_id)], [1, 1]);
  const { logits } = await speech.model({ input_features, decoder_input_ids: start });
  const row = logits.data as Float32Array;
  let best = 'en';
  let top = -Infinity;
  for (const [k, v] of Object.entries(g.lang_to_id as Record<string, number>)) {
    if (row[v]! > top) {
      top = row[v]!;
      best = k.replace(/[<|>]/g, '');
    }
  }
  return best;
}
async function hear(audio: Float32Array, wanted: string | null): Promise<Heard> {
  const language = wanted ?? (await tongue(audio));
  const seconds = audio.length / 16000;
  const r = await speech(audio, {
    return_timestamps: 'word',
    ...(forced ? { language, task: 'transcribe' } : {}),
    max_new_tokens: Math.min(440, 24 + Math.ceil(seconds * 14)),
  });
  const words = (r.chunks as { text: string; timestamp: [number, number | null] }[]).map((c) => ({
    text: c.text.trim(),
    start: c.timestamp[0] ?? 0,
    end: c.timestamp[1] ?? c.timestamp[0] ?? 0,
  }));
  return { words, language };
}
/** The side of the square the model looks at. */
const SIDE = 1024;
/** The picture with everything but its subject cleared, at its full size. */
async function cutOut(picture: ImageBitmap): Promise<Blob> {
  const small = new OffscreenCanvas(SIDE, SIDE);
  const look = small.getContext('2d', { willReadFrequently: true })!;
  look.drawImage(picture, 0, 0, SIDE, SIDE);
  const seen = look.getImageData(0, 0, SIDE, SIDE);
  const count = SIDE * SIDE;
  const input = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) {
      input[i + c * count] = seen.data[i * 4 + c]! / 255 - 0.5;
    }
  }
  const [name] = subject.sessions.model.inputNames as [string];
  const result = await subject({ [name]: new Tensor('float32', input, [1, 3, SIDE, SIDE]) });
  const found = (Object.values(result)[0] as { data: Float32Array }).data;
  let [low, high] = [Infinity, -Infinity];
  for (const v of found) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  for (let i = 0; i < count; i++) {
    // What it is hardly sure of is a haze around the subject, not a part of it.
    const sure = (found[i]! - low) / Math.max(high - low, 1e-6);
    seen.data[i * 4 + 3] = 255 * Math.min(1, Math.max(0, (sure - 0.2) / 0.65));
  }
  look.putImageData(seen, 0, 0);
  const whole = new OffscreenCanvas(picture.width, picture.height);
  const out = whole.getContext('2d')!;
  out.imageSmoothingQuality = 'high';
  out.drawImage(small, 0, 0, picture.width, picture.height);
  out.globalCompositeOperation = 'source-in';
  out.drawImage(picture, 0, 0);
  picture.close();
  return whole.convertToBlob({ type: 'image/png' });
}
let queue: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Request>): void => {
  queue = queue.then(async () => {
    try {
      say({
        id: data.id,
        done:
          'load' in data
            ? await load(data.load)
            : 'picture' in data
              ? await cutOut(data.picture)
              : await hear(data.audio, data.language),
      });
    } catch (e) {
      say({ id: data.id, error: (e as Error).message || String(e) });
    }
  });
};
