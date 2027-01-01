/**
 * Models behind an API with the request shape OpenAI made common. Any address that answers it will do: a
 * company's, your own hardware's, or your proxy's (`openaiProxy` in `@mixframe/sdk/server`), which keeps the key off the page.
 *
 * Speech, transcription, images, video, chat, embeddings and moderation follow that API's published description.
 * It has nothing for music, sound effects or editing speech; those follow the same habits at a path you can change.
 */
import type { AgentMessage, AgentPart, AgentRequest } from '../messages';
import { soundPart } from '../../media/audio/samples';
import { failure, headersOf, type HeadersSource, pause, ProviderError } from '../../core/http';
import type { InputSchema, MediaRef } from '../../core/schema/fields';
import type { Output, Provider, ProviderMap, Result, RunContext, VoiceOption, Word } from '../providers';
import { modelType } from '../model-types';

export type Service =
  | 'chat'
  | 'speech'
  | 'speechEdit'
  | 'transcription'
  | 'image'
  | 'imageEdit'
  | 'video'
  | 'videoEdit'
  | 'videoExtend'
  | 'music'
  | 'musicEdit'
  | 'sound'
  | 'embedding'
  | 'moderation';
export interface ServiceModel {
  model: string;
  /** How it is listed. */
  label?: string;
  description?: string;
  /** After the base address, or a whole address. */
  path?: string;
  /** Sent along with every request. */
  params?: Record<string, unknown>;
  /** Extra questions, sent under their own names. */
  inputs?: InputSchema;
  /** Speech: what it can sound like. `list` asks `GET /audio/voices`, which many servers have. */
  voices?: (string | VoiceOption)[] | 'list';
  /** Speech: how it takes a recording to copy. Inside the request under this name, as base64, or as a saved voice through `POST /audio/voices`. */
  clone?: { field: string } | 'voices';
  /** Speech and music: the kind of file to ask for. Default `mp3`. Transcription: default `verbose_json`, which has the time of each word. */
  format?: string;
  /** Pictures and video: the size to ask for, by shape. */
  sizes?: Record<string, string>;
}
export type ServiceSetting = string | ServiceModel | (string | ServiceModel)[];
export interface OpenAIOptions {
  /** Such as `/api/ai` or `http://localhost:8000/v1`. */
  baseURL: string;
  /** Which model does what. Leave it out when the address says so itself, as `openaiProxy` does. */
  models?: Partial<Record<Service, ServiceSetting>>;
  /** Your session token, for example. */
  headers?: HeadersSource;
  /** Only for a key that may be seen by everyone who opens the page. */
  apiKey?: string;
  /** Something other than the network to ask. */
  fetch?: typeof fetch;
}

export const PATHS: Record<Service, string> = {
  chat: '/chat/completions',
  speech: '/audio/speech',
  speechEdit: '/audio/speech/edits',
  transcription: '/audio/transcriptions',
  image: '/images/generations',
  imageEdit: '/images/edits',
  video: '/videos',
  videoEdit: '/videos/edits',
  videoExtend: '/videos/extensions',
  music: '/audio/music',
  musicEdit: '/audio/music/edits',
  sound: '/audio/sounds',
  embedding: '/embeddings',
  moderation: '/moderations',
};
/** Where a job started at one of these is asked about. */
export const jobsAt = (path: string): string => path.replace(/\/(edits|extensions)$/, '');
export const listed = (s: ServiceSetting | undefined): ServiceModel[] =>
  s === undefined ? [] : [s].flat().map((m) => (typeof m === 'string' ? { model: m } : m));
export const addressOf = (base: string, path: string): string =>
  /^https?:/.test(path) ? path : base.replace(/\/$/, '') + path;

export const IMAGE_SIZES: Record<string, string> = {
  auto: 'auto',
  '16:9': '1536x1024',
  '9:16': '1024x1536',
  '1:1': '1024x1024',
  '4:5': '1024x1536',
};
export const VIDEO_SIZES: Record<string, string> = {
  auto: '1280x720',
  '16:9': '1280x720',
  '9:16': '720x1280',
};
const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
const DONE = /^(completed|succeeded|success|done|ready)$/i;
const LOST = /^(failed|error|cancelled|canceled|expired)$/i;

export const base64 = async (b: Blob): Promise<string> => {
  const a = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < a.length; i += 32768) {
    s += String.fromCharCode(...a.subarray(i, i + 32768));
  }
  return btoa(s);
};
export const fileOf = async (m: MediaRef): Promise<File> => {
  const b = m.blob ?? (await (await fetch(m.uri)).blob());
  return new File([b], m.name ?? `file.${(b.type.split('/')[1] ?? 'bin').replace(/;.*/, '')}`, {
    type: b.type,
  });
};
/** White marks the part to change here; there, it is the part that is see-through. */
async function seeThrough(m: MediaRef): Promise<File> {
  const p = await createImageBitmap(await fileOf(m));
  const c = new OffscreenCanvas(p.width, p.height);
  const x = c.getContext('2d')!;
  x.drawImage(p, 0, 0);
  const d = x.getImageData(0, 0, p.width, p.height);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i + 3] =
      255 - Math.round(((d.data[i]! + d.data[i + 1]! + d.data[i + 2]!) / 3) * (d.data[i + 3]! / 255));
  }
  x.putImageData(d, 0, 0);
  return new File([await c.convertToBlob({ type: 'image/png' })], 'mask.png', { type: 'image/png' });
}

export class Api {
  private saved = new Map<string, Promise<string>>();
  constructor(readonly o: OpenAIOptions) {}
  async send(path: string, init: RequestInit = {}): Promise<Response> {
    const { o } = this;
    const headers = {
      ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}),
      ...(await headersOf(o.headers)),
    };
    let r: Response;
    try {
      r = await (o.fetch ?? fetch)(addressOf(o.baseURL, path), { ...init, headers });
    } catch (e) {
      if (e instanceof ProviderError || (e as Error).name === 'AbortError' || init.signal?.aborted) {
        throw e;
      }
      throw new ProviderError('The service could not be reached', { retryable: true });
    }
    if (!r.ok) {
      throw await failure(r);
    }
    return r;
  }

  /** JSON, or a form as soon as there is a file in it. */
  post(path: string, fields: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
    const given = Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '');
    if (!given.some(([, v]) => [v].flat().some((x) => x instanceof Blob))) {
      return this.send(path, { method: 'POST', signal, body: JSON.stringify(Object.fromEntries(given)) });
    }
    const form = new FormData();
    for (const [k, v] of given) {
      for (const one of Array.isArray(v) ? v : [v]) {
        form.append(
          Array.isArray(v) ? `${k}[]` : k,
          one instanceof Blob ? one : typeof one === 'object' ? JSON.stringify(one) : String(one),
        );
      }
    }
    return this.send(path, { method: 'POST', signal, body: form });
  }

  /** A file, files inside JSON, or a job to wait for. */
  async settle(r: Response, path: string, ctx: RunContext, mimeType?: string): Promise<Result> {
    if (!r.headers.get('content-type')?.includes('json')) {
      const b = await r.blob();
      return {
        outputs: [
          {
            blob: mimeType && !/^(audio|video|image)\//.test(b.type) ? new Blob([b], { type: mimeType }) : b,
            mimeType: /^(audio|video|image)\//.test(b.type) ? b.type : mimeType,
          },
        ],
      };
    }
    const d = await r.json();
    const out = outputs(d, mimeType);
    if (out.length) {
      return { outputs: out, ...(d.model ? { model: String(d.model) } : {}) };
    }
    if (d.id && d.status) {
      return this.follow(String(d.id), jobsAt(path), ctx, d, mimeType);
    }
    throw new ProviderError(d.error?.message ?? 'The service answered without a file');
  }

  async follow(id: string, path: string, ctx: RunContext, first?: any, mimeType?: string): Promise<Result> {
    ctx.remember?.({ id, path });
    const at = `${path}/${encodeURIComponent(id)}`;
    const cancel = (): void => void this.send(at, { method: 'DELETE' }).catch(() => {});
    ctx.signal.addEventListener('abort', cancel, { once: true });
    try {
      for (let d = first, wait = 1000, misses = 0; ; wait = Math.min(6000, wait * 1.2)) {
        if (d) {
          if (LOST.test(d.status)) {
            throw new ProviderError(
              d.error?.message ?? (typeof d.error === 'string' ? d.error : 'The service could not finish'),
              { code: d.error?.code },
            );
          }
          if (DONE.test(d.status)) {
            const out = outputs(d, mimeType);
            return {
              outputs: out.length
                ? out
                : [{ blob: await (await this.send(`${at}/content`, { signal: ctx.signal })).blob() }],
              ...(d.model ? { model: String(d.model) } : {}),
            };
          }
          if (typeof d.progress === 'number') {
            ctx.progress(d.progress > 1 ? d.progress / 100 : d.progress);
          }
        }
        await pause(wait, ctx.signal);
        try {
          d = await (await this.send(at, { signal: ctx.signal })).json();
          misses = 0;
        } catch (e) {
          if (e instanceof ProviderError && e.retryable && ++misses < 5) {
            d = undefined;
            continue;
          }
          throw e;
        }
      }
    } finally {
      ctx.signal.removeEventListener('abort', cancel);
    }
  }

  /** Saves a recording as a voice once, and uses it from then on. */
  voice(sample: Blob, name: string, extra: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const key = `${name}/${sample.size}`;
    const had = this.saved.get(key);
    if (had) {
      return had;
    }
    const made = this.post(
      '/audio/voices',
      { name, audio_sample: new File([sample], 'sample.wav', { type: sample.type }), ...extra },
      signal,
    )
      .then((r) => r.json())
      .then((d) => {
        if (!d.id) {
          throw new ProviderError('The service did not save the voice');
        }
        return String(d.id);
      });
    this.saved.set(key, made);
    made.catch(() => this.saved.delete(key));
    return made;
  }
}
/** What came back, wherever the service put it. */
function outputs(d: any, mimeType?: string): Output[] {
  const kind = mimeType ?? MIME[d.output_format];
  const one = (x: any): Output[] => {
    if (!x || typeof x !== 'object') {
      return [];
    }
    const b = x.b64_json ?? x.audio_base64 ?? (typeof x.audio === 'string' ? x.audio : undefined);
    const uri = x.url ?? x.audio?.url ?? x.video?.url;
    return b
      ? [{ base64: String(b).replace(/^data:[^,]*,/, ''), mimeType: kind ?? 'image/png' }]
      : typeof uri === 'string'
        ? [{ uri, ...(kind ? { mimeType: kind } : {}) }]
        : [];
  };
  return Array.isArray(d.data) ? d.data.flatMap(one) : Array.isArray(d.takes) ? d.takes.flatMap(one) : one(d);
}

const parts = (c: AgentPart[]): unknown[] =>
  c.map((p) =>
    p.type === 'text' ? p : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.data}` } },
  );
function said(m: AgentMessage): unknown[] {
  if (m.role === 'user') {
    return [
      {
        role: 'user',
        content: m.content.every((p) => p.type === 'text')
          ? m.content.map((p) => (p as { text: string }).text).join('\n')
          : parts(m.content),
      },
    ];
  }
  if (m.role === 'assistant') {
    return [
      {
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.input) },
              })),
            }
          : {}),
      },
    ];
  }
  // Tool messages carry text only in this format, so pictures follow in a user message.
  const pictures = m.results.flatMap((x) => x.content.filter((p) => p.type === 'image'));
  return [
    ...m.results.map((x) => ({
      role: 'tool',
      tool_call_id: x.id,
      content: x.content.map((p) => (p.type === 'text' ? p.text : 'See the picture below.')).join('\n'),
    })),
    ...(pictures.length ? [{ role: 'user', content: parts(pictures) }] : []),
  ];
}
async function chat(
  api: Api,
  path: string,
  m: ServiceModel,
  { system, messages, tools }: AgentRequest,
  ctx: RunContext,
): Promise<Result> {
  const r = await api.post(
    path,
    {
      model: m.model,
      stream: true,
      ...m.params,
      messages: [{ role: 'system', content: system }, ...messages.flatMap(said)],
      ...(tools.length
        ? {
            tools: tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
          }
        : {}),
    },
    ctx.signal,
  );
  const read = (s: string): Record<string, unknown> => {
    try {
      return JSON.parse(s || '{}');
    } catch {
      throw new ProviderError('The model asked for a tool in a way that can’t be read', { retryable: true });
    }
  };
  if (!r.headers.get('content-type')?.includes('event-stream')) {
    const x = (await r.json()).choices[0].message;
    return {
      text: x.content ?? '',
      toolCalls: (x.tool_calls ?? []).map((c: any) => ({
        id: c.id,
        name: c.function.name,
        input: read(c.function.arguments),
      })),
    };
  }
  let text = '';
  let left = '';
  const calls: { id: string; name: string; json: string }[] = [];
  const reader = r.body!.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    left += value ? decoder.decode(value, { stream: true }) : '';
    const lines = left.split(/\r?\n/);
    left = done ? '' : lines.pop()!;
    for (const l of lines) {
      if (!l.startsWith('data:')) {
        continue;
      }
      const body = l.slice(5).trim();
      if (!body || body === '[DONE]') {
        continue;
      }
      const d = JSON.parse(body);
      if (d.error) {
        throw new ProviderError(d.error.message ?? 'The model stopped');
      }
      const x = d.choices?.[0]?.delta;
      if (!x) {
        continue;
      }
      if (x.content) {
        text += x.content;
        ctx.text?.(x.content);
      }
      for (const c of x.tool_calls ?? []) {
        const at = (calls[c.index ?? 0] ??= { id: '', name: '', json: '' });
        if (c.id) {
          at.id = c.id;
        }
        if (c.function?.name) {
          at.name += c.function.name;
        }
        if (c.function?.arguments) {
          at.json += c.function.arguments;
        }
      }
    }
    if (done) {
      break;
    }
  }
  return {
    text,
    toolCalls: calls
      .filter(Boolean)
      .map((c, i) => ({ id: c.id || `call-${i}`, name: c.name, input: read(c.json) })),
  };
}
/** Ten minutes at a time, so long films stay under the size these services take. */
async function transcribe(
  api: Api,
  path: string,
  m: ServiceModel,
  i: { audio: MediaRef; language?: string },
  ctx: RunContext,
): Promise<Result> {
  const from = i.audio.start ?? 0;
  const until = i.audio.end ?? i.audio.duration ?? Infinity;
  const words: Word[] = [];
  const segments: { text: string; start: number; end: number }[] = [];
  let text = '';
  let language = i.language;
  for (let at = from; at < until - 0.05; at += 600) {
    const end = Math.min(until, at + 600);
    const part = await soundPart({ ...i.audio, start: at, end }, { rate: 16000 });
    const format = m.format ?? 'verbose_json';
    const r = await api.post(
      path,
      {
        model: m.model,
        file: new File([part.wav], 'speech.wav', { type: 'audio/wav' }),
        response_format: format,
        ...(format === 'verbose_json' ? { timestamp_granularities: ['word', 'segment'] } : {}),
        language: i.language,
        ...m.params,
      },
      ctx.signal,
    );
    const d = await r.json();
    const move = at - from;
    language ??= d.language;
    text += `${text ? ' ' : ''}${d.text ?? ''}`;
    for (const w of d.words ?? []) {
      words.push({
        text: w.word ?? w.text,
        start: w.start + move,
        end: w.end + move,
        ...(w.speaker ? { speaker: String(w.speaker) } : {}),
      });
    }
    for (const s of d.segments ?? []) {
      segments.push({ text: String(s.text).trim(), start: s.start + move, end: s.end + move });
    }
    // Some models give the words but not when: shared out evenly is better than nothing.
    if (!d.words?.length && !d.segments?.length && d.text) {
      segments.push({ text: d.text, start: move, end: move + part.duration });
    }
    if (part.duration < end - at - 1) {
      break;
    }
    if (Number.isFinite(until)) {
      ctx.progress((end - from) / (until - from));
    }
  }
  return { text, data: { ...(words.length ? { words } : { segments }), ...(language ? { language } : {}) } };
}

/** Connects every service in `models` as a provider. */
export function openaiCompatible(
  o: OpenAIOptions & { models: NonNullable<OpenAIOptions['models']> },
): ProviderMap {
  const api = new Api(o);
  const map: Record<string, Provider[]> = {};
  const add = (
    service: Service,
    types: string[],
    make: (m: ServiceModel, path: string, type: string) => Partial<Provider>,
  ): void => {
    for (const m of listed(o.models[service])) {
      for (const type of types) {
        const path = m.path ?? PATHS[service];
        const more = make(m, path, type);
        (map[type] ??= []).push({
          id: m.model,
          label: m.label ?? m.model,
          ...(m.description ? { description: m.description } : {}),
          ...more,
          ...(m.inputs
            ? { inputs: { ...((more.inputs ?? modelType(type).inputs) as InputSchema), ...m.inputs } }
            : {}),
        });
      }
    }
  };
  const extra = (m: ServiceModel, i: Record<string, unknown>): Record<string, unknown> => ({
    ...m.params,
    ...Object.fromEntries(Object.keys(m.inputs ?? {}).map((k) => [k, i[k]])),
  });
  const without = (type: string, ...keys: string[]): InputSchema =>
    Object.fromEntries(Object.entries(modelType(type).inputs).filter(([k]) => !keys.includes(k)));
  const job =
    (path: string, run: (i: any, ctx: RunContext) => Promise<Response>, mimeType?: string) =>
    async (i: any, ctx: RunContext): Promise<Result> =>
      ctx.resume?.id
        ? api.follow(String(ctx.resume.id), String(ctx.resume.path), ctx, undefined, mimeType)
        : api.settle(await run(i, ctx), path, ctx, mimeType);

  add('chat', ['llm'], (m, path) => ({ run: (i, ctx) => chat(api, path, m, i as AgentRequest, ctx) }));
  add('speech', ['text-to-speech'], (m, path) => {
    const format = m.format ?? 'mp3';
    let known: Promise<VoiceOption[]> | undefined;
    const voices = (): Promise<VoiceOption[]> =>
      (known ??=
        m.voices !== 'list'
          ? Promise.resolve((m.voices ?? []).map(asVoice))
          : api
              .send('/audio/voices')
              .then((r) => r.json())
              .then((d) => ((d.voices ?? d.data ?? d) as (string | VoiceOption)[]).map(asVoice))
              .catch(() => {
                known = undefined;
                return [];
              }));
    return {
      voices,
      clones: !!m.clone,
      inputs: without('text-to-speech', 'language'),
      async run(i, ctx) {
        let voice: unknown = i.voice || undefined;
        let copy: Record<string, unknown> = {};
        if (i.sample) {
          const { wav } = await soundPart(i.sample, { max: 30, tidy: true });
          if (m.clone === 'voices') {
            voice = { id: await api.voice(wav, i.sample.name ?? 'Voice', {}, ctx.signal) };
          } else if (m.clone) {
            voice = undefined;
            copy = { [m.clone.field]: await base64(wav) };
          }
        } else {
          voice ??= (await voices())[0]?.id;
        }
        return api.settle(
          await api.post(
            path,
            {
              model: m.model,
              input: i.text,
              voice,
              response_format: format,
              ...(i.speed && i.speed !== 1 ? { speed: i.speed } : {}),
              ...(i.directions ? { instructions: i.directions } : {}),
              ...copy,
              ...extra(m, i),
            },
            ctx.signal,
          ),
          path,
          ctx,
          MIME[format],
        );
      },
    };
  });
  add('speechEdit', ['speech-edit'], (m, path) => ({
    async run(i, ctx) {
      const { wav } = await soundPart(i.audio, {});
      return api.settle(
        await api.post(
          path,
          {
            ...(m.model ? { model: m.model } : {}),
            audio_base64: await base64(wav),
            original_text: i.original,
            target_text: i.text,
            ...(i.language ? { language: i.language } : {}),
            ...extra(m, i),
          },
          ctx.signal,
        ),
        path,
        ctx,
        'audio/wav',
      );
    },
  }));
  add('transcription', ['speech-to-text'], (m, path) => ({
    run: (i, ctx) => transcribe(api, path, m, i as never, ctx),
  }));
  add('image', ['text-to-image'], (m, path) => ({
    inputs: without('text-to-image', 'seed'),
    run: async (i, ctx) =>
      api.settle(
        await api.post(
          path,
          {
            model: m.model,
            prompt: i.prompt,
            size: { ...IMAGE_SIZES, ...m.sizes }[i.ratio as string],
            ...extra(m, i),
          },
          ctx.signal,
        ),
        path,
        ctx,
      ),
  }));
  add('imageEdit', ['image-edit', 'image-inpaint'], (m, path, type) => ({
    inputs: without(type, 'seed'),
    run: async (i, ctx) =>
      api.settle(
        await api.post(
          path,
          {
            model: m.model,
            prompt: i.prompt,
            image: i.reference ? [await fileOf(i.image), await fileOf(i.reference)] : await fileOf(i.image),
            ...(i.mask ? { mask: await seeThrough(i.mask) } : {}),
            ...extra(m, i),
          },
          ctx.signal,
        ),
        path,
        ctx,
      ),
  }));
  add('video', ['text-to-video', 'image-to-video'], (m, path, type) => ({
    inputs: without(type, 'seed', 'audio', 'last'),
    run: job(
      path,
      async (i, ctx) =>
        api.post(
          path,
          {
            model: m.model,
            prompt: i.prompt || 'Natural movement',
            seconds: String(Math.round(i.duration)),
            size: { ...VIDEO_SIZES, ...m.sizes }[(i.ratio as string) ?? 'auto'],
            ...(i.image ? { input_reference: await fileOf(i.image) } : {}),
            ...extra(m, i),
          },
          ctx.signal,
        ),
      'video/mp4',
    ),
  }));
  add('videoEdit', ['video-edit'], (m, path) => ({
    inputs: without('video-edit', 'seed', 'reference'),
    run: job(
      path,
      async (i, ctx) =>
        api.post(
          path,
          { model: m.model, prompt: i.prompt, video: await fileOf(i.video), ...extra(m, i) },
          ctx.signal,
        ),
      'video/mp4',
    ),
  }));
  add('videoExtend', ['video-extend'], (m, path) => ({
    inputs: without('video-extend', 'where'),
    run: job(
      path,
      async (i, ctx) =>
        api.post(
          path,
          {
            model: m.model,
            prompt: i.prompt || 'Carry on',
            seconds: String(Math.round(i.duration)),
            video: await fileOf(i.video),
            ...extra(m, i),
          },
          ctx.signal,
        ),
      'video/mp4',
    ),
  }));
  for (const [service, type] of [
    ['music', 'text-to-music'],
    ['sound', 'text-to-sound'],
  ] as const) {
    add(service, [type], (m, path) => ({
      inputs: without(type, 'seed'),
      run: job(
        path,
        (i, ctx) =>
          api.post(
            path,
            {
              model: m.model,
              prompt: i.prompt,
              duration: i.duration,
              ...(i.instrumental !== undefined ? { instrumental: i.instrumental } : {}),
              response_format: m.format ?? 'mp3',
              ...extra(m, i),
            },
            ctx.signal,
          ),
        MIME[m.format ?? 'mp3'],
      ),
    }));
  }
  add('musicEdit', ['music-edit'], (m, path) => ({
    run: job(
      path,
      async (i, ctx) => {
        const { wav } = await soundPart(i.audio, { stereo: true });
        return api.post(
          path,
          {
            model: m.model,
            prompt: i.prompt,
            audio: new File([wav], 'music.wav', { type: 'audio/wav' }),
            response_format: m.format ?? 'mp3',
            ...extra(m, i),
          },
          ctx.signal,
        );
      },
      MIME[m.format ?? 'mp3'],
    ),
  }));
  add('embedding', ['embedding'], (m, path) => ({
    run: async (i, ctx) => ({
      data: (await (await api.post(path, { model: m.model, input: i.text, ...m.params }, ctx.signal)).json())
        .data?.[0]?.embedding,
    }),
  }));
  add('moderation', ['moderation'], (m, path) => ({
    run: async (i, ctx) => ({
      data: (await (await api.post(path, { model: m.model, input: i.text, ...m.params }, ctx.signal)).json())
        .results?.[0],
    }),
  }));
  return map;
}
const asVoice = (v: any): VoiceOption =>
  typeof v === 'string'
    ? { id: v, name: v.replace(/[_-]/g, ' ').replace(/^./, (c: string) => c.toUpperCase()) }
    : { ...v, id: String(v.id ?? v.voice_id ?? v.name), name: String(v.name ?? v.label ?? v.id) };

/** Asks the address what it offers when nobody said. Only servers that name a `service` with each model can answer that. */
export async function discover(o: OpenAIOptions): Promise<ProviderMap> {
  if (o.models) {
    return openaiCompatible(o as never);
  }
  const d = await (await new Api(o).send('/models')).json();
  const models: Partial<Record<Service, ServiceModel[]>> = {};
  for (const x of d.data ?? []) {
    if (x.service in PATHS) {
      const { id, service, object: _, created: _c, owned_by: _o, ...rest } = x;
      (models[service as Service] ??= []).push({ model: id, ...rest });
    }
  }
  if (!Object.keys(models).length) {
    throw new ProviderError(
      `${o.baseURL} doesn’t say what its models are for. Name them in \`openai.models\`.`,
    );
  }
  return openaiCompatible({ ...o, models });
}
