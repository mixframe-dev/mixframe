/** Models of the AI SDK (ai-sdk.dev) as providers. It knows how each company wants to be asked; this knows what the editor wants. */
import type { ImageModel, LanguageModel, ModelMessage, SpeechModel, TranscriptionModel } from 'ai';
import type { AgentMessage, AgentPart, AgentRequest } from '../messages';
import { without, written } from './cloud-service';
import { failure, ProviderError } from '../../core/http';
import { choicesOf, formOf, near, type Takes, takesOf } from '../registry/model-inputs';
import type { MediaRef } from '../../core/schema/fields';
import { fileOf, IMAGE_SIZES } from './openai';
import type { Provider, Result, RunContext, VoiceOption } from '../providers';
import { modelType } from '../model-types';

type Kit = typeof import('./vercel-packages');
export type VideoModel = Parameters<Kit['experimental_generateVideo']>[0]['model'];
let loading: Promise<Kit> | undefined;
export const kit = (): Promise<Kit> =>
  (loading ??= import('./vercel-packages').catch((e) => {
    loading = undefined;
    throw e;
  }));
/** A model, or how to make one when it is first needed. */
export type Lazy<M> = M | ((k: Kit) => M);
export interface AIModels {
  llm: LanguageModel;
  'speech-to-text': TranscriptionModel;
  'text-to-speech': SpeechModel;
  'text-to-image': ImageModel;
  'image-edit': ImageModel;
  'text-to-video': VideoModel;
  'image-to-video': VideoModel;
}
export interface AIOptions {
  id?: string;
  label?: string;
  description?: string;
  /** Sent along with every request, by company: `{ openai: { quality: 'high' } }`. */
  providerOptions?: Record<string, Record<string, any>>;
  /** Speech: what it can sound like. */
  voices?: (string | VoiceOption)[];
  /** Images: it wants a size instead of a shape, as OpenAI's do. */
  sizes?: boolean | Record<string, string>;
  /** Transcription: how many seconds to send at once. Shorter keeps lines in place for models that don't time words. */
  piece?: number;
  /** Transcription: how to say which language is spoken, as `providerOptions`. */
  spoken?: (language: string) => Record<string, Record<string, any>>;
  /** Pictures and video: what it takes. Default: what is usual. Settings only this model has go to `providerOptions`, under `company`. */
  takes?: Takes;
  company?: string;
  /** Where the company wants those settings, when that isn't next to each other. */
  place?: (own: Record<string, any>) => Record<string, any>;
  /** More for `providerOptions`, from what was asked. */
  extra?: (input: any) => Promise<Record<string, Record<string, any>>>;
  /** Video: headers for fetching the finished film, for services that want the key again. */
  fileHeaders?: (url: URL) => Record<string, string>;
}
const bytes = async (m: MediaRef): Promise<Uint8Array> =>
  new Uint8Array(await (await fileOf(m)).arrayBuffer());
const wrong = (e: unknown, ctx: RunContext, k: Kit): unknown => {
  if (ctx.signal.aborted || e instanceof ProviderError) {
    return e;
  }
  const x = e as Error & { statusCode?: number; isRetryable?: boolean; cause?: Error };
  if (k.APICallError.isInstance(x)) {
    return new ProviderError(
      x.statusCode
        ? x.message || `The service answered ${x.statusCode}`
        : 'The service could not be reached from this page',
      { ...(x.statusCode ? { status: x.statusCode } : {}), retryable: x.isRetryable },
    );
  }
  return new ProviderError(x?.message || 'The model stopped');
};
const merged = (a: Record<string, object> = {}, b: Record<string, object>): Record<string, any> => ({
  ...a,
  ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, { ...a[k], ...v }])),
});
const files = (l: readonly { uint8Array: Uint8Array; mediaType: string }[]): Result => ({
  outputs: l.map((f) => ({
    blob: new Blob([f.uint8Array as Uint8Array<ArrayBuffer>], { type: f.mediaType }),
    mimeType: f.mediaType,
  })),
});

/** A last frame, and whatever the film should go by. */
async function filesFor(i: any): Promise<object> {
  const l = [i.references, i.videos, i.sounds].flatMap((x) => (x ?? []) as MediaRef[]);
  return {
    ...(i.last
      ? {
          frameImages: [
            ...(i.image ? [{ image: await bytes(i.image), frameType: 'first_frame' as const }] : []),
            { image: await bytes(i.last), frameType: 'last_frame' as const },
          ],
        }
      : {}),
    ...(l.length
      ? {
          inputReferences: await Promise.all(
            l.map(async (r) => ({ data: await bytes(r), mediaType: (await fileOf(r)).type || undefined })),
          ),
        }
      : {}),
  };
}
/** What a model said besides words and tools goes back with the next request, or it loses its train of thought. */
const kept = new Map<string, ModelMessage[]>();
const parts = (l: AgentPart[]) =>
  l.map((p) =>
    p.type === 'text'
      ? { type: 'text' as const, text: p.text }
      : { type: 'file' as const, data: { type: 'data' as const, data: p.data }, mediaType: p.mimeType },
  );
function said(messages: AgentMessage[]): ModelMessage[] {
  const names = new Map<string, string>();
  return messages.flatMap((m): ModelMessage[] => {
    if (m.role === 'user') {
      return [{ role: 'user', content: parts(m.content) }];
    }
    if (m.role === 'assistant') {
      for (const c of m.toolCalls) {
        names.set(c.id, c.name);
      }
      return (
        kept.get(m.toolCalls[0]?.id ?? '') ??
        (m.text || m.toolCalls.length
          ? [
              {
                role: 'assistant',
                content: [
                  ...(m.text ? [{ type: 'text' as const, text: m.text }] : []),
                  ...m.toolCalls.map((c) => ({
                    type: 'tool-call' as const,
                    toolCallId: c.id,
                    toolName: c.name,
                    input: c.input,
                  })),
                ],
              },
            ]
          : [])
      );
    }
    return [
      {
        role: 'tool',
        content: m.results.map((r) => ({
          type: 'tool-result' as const,
          toolCallId: r.id,
          toolName: names.get(r.id) ?? 'tool',
          output: r.isError
            ? {
                type: 'error-text' as const,
                value: r.content.map((p) => (p.type === 'text' ? p.text : '')).join('\n'),
              }
            : { type: 'content' as const, value: parts(r.content) },
        })),
      },
    ];
  });
}
async function chat(
  k: Kit,
  model: LanguageModel,
  { system, messages, tools }: AgentRequest,
  ctx: RunContext,
  o: AIOptions,
): Promise<Result> {
  let failed: unknown;
  const r = k.streamText({
    // Where the service can, it remembers the long part at the start, which is the same each time.
    model,
    instructions: {
      role: 'system',
      content: system,
      providerOptions: {
        anthropic: { cacheControl: { type: 'ephemeral' } },
        openrouter: { cacheControl: { type: 'ephemeral' } },
      },
    },
    messages: said(messages),
    abortSignal: ctx.signal,
    maxRetries: 0,
    providerOptions: o.providerOptions,
    onError: () => {},
    tools: Object.fromEntries(
      tools.map((t) => [
        t.name,
        {
          description: t.description,
          inputSchema: k.jsonSchema<Record<string, unknown>>(t.parameters as never),
        },
      ]),
    ),
  });
  for await (const p of r.stream) {
    if (p.type === 'text-delta') {
      ctx.text?.(p.text);
    } else if (p.type === 'error') {
      failed ??= p.error;
    } else if (p.type === 'abort') {
      ctx.signal.throwIfAborted();
    }
  }
  if (failed) {
    throw failed;
  }
  const calls = await r.toolCalls;
  if (calls.some((c) => (c as { invalid?: boolean }).invalid)) {
    throw new ProviderError('The model asked for a tool in a way that can’t be read', { retryable: true });
  }
  if (calls.length) {
    kept.set(calls[0]!.toolCallId, (await r.response).messages as ModelMessage[]);
    if (kept.size > 400) {
      kept.delete(kept.keys().next().value!);
    }
  }
  return {
    text: await r.text,
    toolCalls: calls.map((c) => ({
      id: c.toolCallId,
      name: c.toolName,
      input: (c.input ?? {}) as Record<string, unknown>,
    })),
  };
}

/** What the AI SDK asks every model. Anything else a model takes is its own, and goes where the SDK expects what only one company has. */
const COMMON = new Set(['prompt', 'image', 'last', 'references', 'videos', 'sounds', 'duration', 'ratio']);
const ownOf = (o: AIOptions, i: any): Record<string, Record<string, any>> => {
  const l = Object.entries(i).filter(([k, v]) => !COMMON.has(k) && v !== undefined && v !== '');
  return o.company && o.takes && l.length
    ? { [o.company]: (o.place ?? ((x) => x))(Object.fromEntries(l)) }
    : {};
};
/** Any model of the AI SDK as a provider: `aiProvider('llm', anthropic('claude-opus-5-6'))`. */
export function aiProvider<T extends keyof AIModels>(
  type: T,
  model: Lazy<AIModels[T]>,
  o: AIOptions = {},
): Provider {
  const name =
    typeof model === 'string'
      ? model
      : typeof model === 'object'
        ? (model as { modelId: string }).modelId
        : type;
  const id = o.id ?? name;
  const run =
    (f: (k: Kit, m: any, i: any, ctx: RunContext) => Promise<Result>): Provider['run'] =>
    async (i, ctx) => {
      const k = await kit();
      try {
        return await f(k, typeof model === 'function' ? (model as (k: Kit) => unknown)(k) : model, i, ctx);
      } catch (e) {
        throw wrong(e, ctx, k);
      }
    };
  const base = { id, label: o.label ?? id, ...(o.description ? { description: o.description } : {}) };
  const common = (ctx: RunContext, more: Record<string, object> = {}) => {
    const all = merged(o.providerOptions, more);
    return {
      abortSignal: ctx.signal,
      maxRetries: 0,
      ...(Object.keys(all).length ? { providerOptions: all } : {}),
    };
  };
  const takes = o.takes ?? takesOf(type, {});
  const form = () => ({ takes, inputs: formOf(type, takes) });
  switch (type as keyof AIModels) {
    case 'llm':
      return { ...base, run: run((k, m, i, ctx) => chat(k, m, i, ctx, o)) };
    case 'speech-to-text':
      return {
        ...base,
        run: run((k, m, i, ctx) =>
          written(
            i.audio,
            ctx,
            async (sound) => {
              const r = await k.transcribe({
                model: m,
                audio: new Uint8Array(await sound.arrayBuffer()),
                ...common(ctx, i.language && o.spoken ? o.spoken(i.language) : {}),
              });
              const l = r.words?.length ? r.words : r.segments;
              return {
                text: r.text,
                chunks: l.map((w) => ({
                  text: w.text,
                  timestamp: [w.startSecond, w.endSecond] as [number, number],
                })),
              };
            },
            o.piece,
          ),
        ),
      };
    case 'text-to-speech': {
      const voices = (o.voices ?? []).map((v) =>
        typeof v === 'string' ? { id: v, name: v.replace(/^./, (c) => c.toUpperCase()) } : v,
      );
      return {
        ...base,
        voices,
        inputs: without('text-to-speech', 'language', 'sample'),
        run: run(async (k, m, i, ctx) =>
          files([
            (
              await k.generateSpeech({
                model: m,
                text: i.text,
                voice: i.voice || voices[0]?.id,
                ...(i.directions ? { instructions: i.directions } : {}),
                ...(i.speed && i.speed !== 1 ? { speed: i.speed } : {}),
                ...common(ctx),
              })
            ).audio,
          ]),
        ),
      };
    }
    case 'text-to-image':
    case 'image-edit':
      return {
        ...base,
        ...form(),
        run: run(async (k, m, i, ctx) => {
          const from = [i.image, ...(i.references ?? [])].filter(Boolean) as MediaRef[];
          const ratio = i.ratio && i.ratio !== 'auto' ? i.ratio : undefined;
          const size = o.sizes
            ? { ...IMAGE_SIZES, ...(o.sizes === true ? {} : o.sizes) }[ratio as string]
            : undefined;
          return files(
            (
              await k.generateImage({
                model: m,
                prompt: from.length
                  ? { text: i.prompt, images: await Promise.all(from.map(bytes)) }
                  : i.prompt,
                ...(o.sizes
                  ? size && size !== 'auto'
                    ? { size: size as `${number}x${number}` }
                    : {}
                  : ratio
                    ? { aspectRatio: ratio }
                    : {}),
                ...common(ctx, ownOf(o, i)),
              })
            ).images,
          );
        }),
      };
    default: {
      return {
        ...base,
        ...form(),
        run: run(async (k, m, i, ctx) =>
          files(
            (
              await k.experimental_generateVideo({
                model: m,
                prompt: i.image
                  ? { image: await bytes(i.image), text: i.prompt || 'Natural movement' }
                  : i.prompt,
                ...(await filesFor(i)),
                duration: near(Number(i.duration ?? 5), choicesOf(takes, 'duration').map(Number)),
                ...(i.ratio && i.ratio !== 'auto' ? { aspectRatio: i.ratio } : {}),
                ...common(ctx, merged(ownOf(o, i), (await o.extra?.(i)) ?? {})),
                download: async ({ url, abortSignal }) => {
                  const r = await fetch(url, { headers: o.fileHeaders?.(url), signal: abortSignal });
                  if (!r.ok) {
                    throw await failure(r);
                  }
                  const b = await r.blob();
                  return { data: new Uint8Array(await b.arrayBuffer()), mediaType: b.type || undefined };
                },
              })
            ).videos,
          ),
        ),
      };
    }
  }
}
/** A language model that answers with a file, as some do for film and music. `ask` puts the form into words and options. */
export function aiAnswer(
  type: string,
  model: Lazy<LanguageModel>,
  ask: (input: any) => { text: string; providerOptions?: Record<string, Record<string, any>> },
  o: AIOptions = {},
): Provider {
  const id = o.id ?? type;
  const kind = modelType(type).output;
  return {
    id,
    label: o.label ?? id,
    ...(o.takes ? { takes: o.takes, inputs: formOf(type, o.takes) } : {}),
    run: async (i: any, ctx) => {
      const k = await kit();
      const { text, providerOptions } = ask(i);
      try {
        const given = [i.image, i.references, i.videos, i.sounds].flat().filter(Boolean) as MediaRef[];
        const picture = await Promise.all(
          given.map(async (g) => ({
            type: 'file' as const,
            data: { type: 'data' as const, data: await bytes(g) },
            mediaType: (await fileOf(g)).type || 'image/png',
          })),
        );
        const r = await k.generateText({
          model: typeof model === 'function' ? (model as (k: Kit) => LanguageModel)(k) : model,
          messages: [{ role: 'user', content: [...picture, { type: 'text', text }] }],
          abortSignal: ctx.signal,
          maxRetries: 0,
          providerOptions,
        });
        const l = r.files.filter((x) => x.mediaType.startsWith(`${kind}/`));
        if (!l.length) {
          throw new ProviderError(r.text || 'The service answered without a file');
        }
        return files(l.slice(-1));
      } catch (e) {
        throw wrong(e, ctx, k);
      }
    },
  };
}
/** Browsers don't agree on whether a page may name itself, and services that don't expect it refuse the request. */
export const quiet: typeof fetch = (url, init) => {
  const headers = new Headers(init?.headers);
  headers.delete('user-agent');
  return fetch(url, { ...init, headers });
};
