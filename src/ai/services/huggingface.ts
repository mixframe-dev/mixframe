/**
 * Hugging Face, with one key: open models through its router, which hands each request to a company that runs the model,
 * and Spaces. Forms and requests are made from what the model says about itself wherever it runs, never written down here.
 */
import {
  chosen,
  type Cloud,
  type CloudModel,
  type Connection,
  dataURL,
  get,
  type Purpose,
  written,
} from './cloud-service';
import { type Field, formOf, sent, type Takes, takesOf, USUAL_OPEN } from '../registry/model-inputs';
import { fromMarkdown, fromOpenAPI } from '../registry/input-readers';
import { access, through } from './direct';
import { ProviderError } from '../../core/http';
import type { MediaKind, MediaRef } from '../../core/schema/fields';
import { fileOf } from './openai';
import type { Provider, Result, RunContext } from '../providers';
import { describeSpace, isSpace, runSpace } from './huggingface-spaces';

const HUB = 'https://huggingface.co';
const ROUTER = 'https://router.huggingface.co/v1';
const TAGS: Record<Purpose, string> = {
  chat: 'text-generation,image-text-to-text',
  transcription: 'automatic-speech-recognition',
  speech: 'text-to-speech',
  image: 'text-to-image',
  imageEdit: 'image-to-image',
  video: 'text-to-video',
  videoFromImage: 'image-to-video',
  music: 'text-to-audio',
};
/** The jobs a model is run for there, by the names Hugging Face gives them. */
const TASKS: Record<Purpose, string[]> = {
  chat: ['conversational'],
  transcription: ['automatic-speech-recognition'],
  speech: ['text-to-speech'],
  image: ['text-to-image'],
  imageEdit: ['image-to-image', 'image-text-to-image'],
  video: ['text-to-video', 'image-text-to-video'],
  videoFromImage: ['image-to-video', 'image-text-to-video'],
  music: ['text-to-audio'],
};
const SPACE_TAGS: Partial<Record<Purpose, true>> = {
  image: true,
  imageEdit: true,
  video: true,
  videoFromImage: true,
  speech: true,
  music: true,
};
interface Door {
  provider: string;
  providerId: string;
  task: string;
}
const doorsOf = async (id: string, s?: AbortSignal): Promise<Door[]> => {
  const d = await get(
    `${HUB}/api/models/${id.split(':')[0]}?expand[]=inferenceProviderMapping`,
    {} as Connection,
    s,
  );
  const m = d.inferenceProviderMapping ?? {};
  return (
    Array.isArray(m) ? m : Object.entries(m).map(([provider, x]) => ({ provider, ...(x as object) }))
  ).filter((x: any) => x.status === 'live');
};
/** Asks a company something through the router, with the one key. A page may do that, where the company's own site would refuse it. */
export type Through = (path: string) => Promise<any>;
/** What an address of a company takes. `through` asks the company by way of Hugging Face. */
export type InputReader = (at: string, through: Through, signal?: AbortSignal) => Promise<Field[]>;
const page = async (url: string, s?: AbortSignal): Promise<string> => {
  const r = await fetch(url, s ? { signal: s } : {});
  if (!r.ok) {
    throw new ProviderError(`Nothing is published at ${url}`);
  }
  return r.text();
};
const either = async (first: () => Promise<Field[]>, then: () => Promise<Field[]>): Promise<Field[]> => {
  try {
    const l = await first();
    if (l.length) {
      return l;
    }
  } catch {
    /* The other way, then. */
  }
  return then();
};
/** The whole list of a company comes at once, so it is asked for once. */
const lists = new Map<string, Promise<any[]>>();
const listOf = (key: string, ask: () => Promise<any[]>): Promise<any[]> => {
  let l = lists.get(key);
  if (!l) {
    lists.set(key, (l = ask()));
    l.catch(() => lists.delete(key));
  }
  return l;
};
/** Each company says what its models take in a way of its own. Add one for any other by its name on Hugging Face. Models of companies without one still run, with the settings such models usually have. */
export const inputReaders: Record<string, InputReader> = {
  'fal-ai': async (at, _, s) =>
    fromOpenAPI(
      (
        await get(
          `https://api.fal.ai/v1/models?endpoint_id=${encodeURIComponent(at)}&expand=openapi-3.0`,
          {} as Connection,
          s,
        )
      ).models?.[0]?.openapi,
    ),
  // Their public pages are for servers: they don't let other pages read them.
  wavespeed: (at, through, s) =>
    either(
      async () => {
        const m = (await listOf('wavespeed', async () => (await through('api/v3/models')).data)).find(
          (x) => x.model_id === at,
        );
        return fromOpenAPI({
          components: {
            schemas: { Input: m?.api_schema?.api_schemas?.map((x: any) => x.request_schema).find(Boolean) },
          },
        });
      },
      async () => fromMarkdown(await page(`https://wavespeed.ai/models/${at}/llms.txt`, s)),
    ),
  replicate: (at, through, s) =>
    either(
      async () =>
        fromOpenAPI((await through(`v1/models/${at.split(':')[0]}`)).latest_version?.openapi_schema),
      async () => fromMarkdown(await page(`https://replicate.com/${at.split(':')[0]}/llms.txt`, s)),
    ),
};
/** `owner/name`, with the company that should run it after a colon when that matters. */
const split = (id: string): { model: string; by?: string } => {
  const [model, by] = id.split(':') as [string, string?];
  return { model, ...(by ? { by } : {}) };
};
/** What a model takes, asked where it runs. */
export async function describeModel(
  id: string,
  purpose: Purpose,
  c: Connection,
  s?: AbortSignal,
): Promise<Takes | undefined> {
  const { by } = split(id);
  const known = Object.keys(inputReaders);
  const doors = (await doorsOf(id, s))
    .filter((d) => (!by || d.provider === by) && inputReaders[d.provider] && TASKS[purpose].includes(d.task))
    .sort((a, b) => known.indexOf(a.provider) - known.indexOf(b.provider));
  for (const d of doors) {
    const fields = await inputReaders[d.provider]!(
      d.providerId,
      (path) => get(`https://router.huggingface.co/${d.provider}/${path}`, c, s),
      s,
    ).catch(() => []);
    if (fields.length) {
      return { by: d.provider, at: d.providerId, task: d.task, fields };
    }
  }
  return undefined;
}
/** Their library knows the addresses, the waiting and the answers. What is asked comes from the description. A trained style is theirs to add. */
const asking = (body: Record<string, unknown>): typeof fetch => {
  let first = true;
  return (url, init) => {
    if (first && typeof init?.body === 'string') {
      first = false;
      const theirs = JSON.parse(init.body) as Record<string, any>;
      const style = (x: Record<string, unknown>): object =>
        Object.fromEntries(['loras', 'lora_weights'].filter((k) => x[k]).map((k) => [k, x[k]]));
      init = {
        ...init,
        body: JSON.stringify(
          theirs.input && typeof theirs.input === 'object'
            ? { ...theirs, input: { ...body, ...style(theirs.input) } }
            : { ...body, ...style(theirs) },
        ),
      };
    }
    return fetch(url, init);
  };
};
/** Company names as people know them. */
export const HOSTS: Record<string, string> = {
  'fal-ai': 'fal',
  wavespeed: 'WaveSpeed',
  replicate: 'Replicate',
  'hf-inference': 'Hugging Face',
  together: 'Together',
  deepinfra: 'DeepInfra',
  novita: 'Novita',
  nscale: 'Nscale',
  mistral: 'Mistral',
};
/** How a company wants files: as an address that holds the file, or only what is in it. */
const fileFor: Record<string, (m: MediaRef) => Promise<string>> = {
  wavespeed: async (m) => (await dataURL(m)).replace(/^data:[^,]*,/, ''),
};
const CALLS: Record<string, string> = {
  'text-to-image': 'textToImage',
  'image-to-image': 'imageToImage',
  'image-text-to-image': 'imageTextToImage',
  'text-to-video': 'textToVideo',
  'image-to-video': 'imageToVideo',
  'image-text-to-video': 'imageTextToVideo',
  'text-to-speech': 'textToSpeech',
  'text-to-audio': 'textToAudio',
};

export const huggingface: Cloud = {
  id: 'huggingface',
  label: 'Hugging Face',
  about: 'Open models and Spaces',
  keys: `${HUB}/settings/tokens/new?ownUserPermissions=inference.serverless.write&tokenType=fineGrained`,
  keyLike: 'hf_…',
  check: async (c, s) => {
    await get(`${HUB}/api/whoami-v2`, c, s);
  },
  /** Anything with an address there can be used: a model, a Space, or the link to one. */
  named: (text) => {
    const m =
      /^(?:https?:\/\/(?:www\.)?huggingface\.co\/)?((?:spaces\/)?[\w.-]+\/[\w.-]+(?::[\w-]+)?)\/?(?:[?#].*)?$/.exec(
        text.trim(),
      );
    return m && !/^(datasets|docs|collections|papers|spaces|api|blog)\/[^/]+$/.test(m[1]!) ? m[1]! : null;
  },
  async list(c, purpose, s) {
    if (purpose === 'chat') {
      const d = await get(`${c.baseURL ?? ROUTER}/models`, c, s);
      return (d.data as any[])
        .filter(
          (m) =>
            !m.providers || m.providers.some((p: any) => p.supports_tools !== false && p.status !== 'error'),
        )
        .map((m) => ({ id: m.id, label: m.id.split('/').pop()! }));
    }
    const d = (await get(
      `${HUB}/api/models?inference_provider=all&pipeline_tag=${TAGS[purpose]}&sort=trendingScore&limit=60`,
      c,
      s,
    )) as { id: string }[];
    return d.map((m) => ({ id: m.id, label: m.id.split('/').pop()! }));
  },
  async search(c, purpose, text, s) {
    const q = encodeURIComponent(text);
    const kind = SPACE_TAGS[purpose];
    const models =
      purpose === 'chat'
        ? []
        : (get(
            `${HUB}/api/models?inference_provider=all&pipeline_tag=${TAGS[purpose]}&search=${q}&sort=likes&limit=30`,
            c,
            s,
          ) as Promise<{ id: string; likes?: number }[]>);
    const spaces = kind
      ? (get(
          `${HUB}/api/spaces?search=${q}&filter=gradio&sort=likes&limit=20&expand[]=runtime&expand[]=likes`,
          c,
          s,
        ) as Promise<{ id: string; likes?: number; runtime?: { stage?: string } }[]>)
      : [];
    const [a, b] = await Promise.all([
      Promise.resolve(models).catch(() => []),
      Promise.resolve(spaces).catch(() => []),
    ]);
    return [
      ...a.map((m) => ({ id: m.id, label: m.id.split('/').pop()!, note: m.id })),
      ...b
        .filter((x) => /^(RUNNING|SLEEPING)/.test(x.runtime?.stage ?? ''))
        .map((x) => ({
          id: `spaces/${x.id}`,
          label: x.id.split('/').pop()!,
          note: `Space by ${x.id.split('/')[0]}`,
        })),
    ];
  },
  serves: async (c, models, purpose, s) =>
    (
      await Promise.all(
        models.map(async (m) =>
          (
            isSpace(m.id)
              ? await get(`${HUB}/api/${m.id.split('/').slice(0, 3).join('/')}`, c, s).then(
                  (d) => /^(RUNNING|SLEEPING)/.test(d.runtime?.stage),
                  () => false,
                )
              : (await doorsOf(m.id, s).catch(() => [])).some((d) => TASKS[purpose].includes(d.task))
          )
            ? m
            : null,
        ),
      )
    ).filter((m) => m !== null),
  hosts: async (_, m, purpose, s) =>
    isSpace(m.id)
      ? []
      : (await doorsOf(m.id, s)).filter((d) => TASKS[purpose].includes(d.task)).map((d) => d.provider),
  describe: (c, m, purpose, s) =>
    purpose === 'chat' || purpose === 'transcription'
      ? Promise.resolve(undefined)
      : isSpace(m.id)
        ? describeSpace(m.id, purpose, c, s)
        : describeModel(m.id, purpose, c, s),
  connect(c) {
    const map: Record<string, Provider[]> = {
      llm: through<'llm'>(
        c,
        'chat',
        'huggingface',
        (m) => (k) => k.createOpenAICompatible({ ...access(c, ROUTER), name: 'huggingface' })(m.id),
      ),
    };
    const ask = async <T>(
      ctx: RunContext,
      f: (client: any, o: { signal: AbortSignal; fetch?: typeof fetch }) => Promise<T>,
    ): Promise<T> => {
      const { InferenceClient } = await import('@huggingface/inference');
      try {
        return await f(new InferenceClient(c.apiKey), { signal: ctx.signal });
      } catch (e) {
        if (ctx.signal.aborted) {
          throw e;
        }
        const x = e as Error & { httpResponse?: { status?: number } };
        const status = x.httpResponse?.status;
        throw new ProviderError(
          status === 401 || status === 403
            ? 'Hugging Face refused this key. It needs the permission to call Inference Providers'
            : x.message,
          { ...(status ? { status } : {}), retryable: status === 429 || status === 503 },
        );
      }
    };
    const file = (b: Blob, mimeType: string): Result => ({
      outputs: [
        {
          blob: /^(image|video|audio)\//.test(b.type) ? b : new Blob([b], { type: mimeType }),
          mimeType: b.type || mimeType,
        },
      ],
    });
    const size: Record<string, [number, number]> = {
      '16:9': [1344, 768],
      '9:16': [768, 1344],
      '1:1': [1024, 1024],
      '4:5': [896, 1120],
    };
    /** `plain` asks their library, which knows how each job is asked for. It is for models that don't describe themselves. */
    const add = (
      p: Purpose,
      type: string,
      kind: MediaKind,
      plain: (m: CloudModel, i: any, ctx: RunContext) => Promise<Result>,
    ): void => {
      const mime = { image: 'image/png', video: 'video/mp4', audio: 'audio/wav' }[kind];
      map[type] = chosen(c, p).map((m): Provider => {
        const takes = takesOf(type, m, USUAL_OPEN);
        const base: Provider = { id: m.id, label: m.label, takes, inputs: formOf(type, takes) };
        const job = CALLS[takes.task ?? ''];
        // What a Space takes may not be known yet: then it is asked before the first run.
        if (isSpace(m.id)) {
          return {
            ...base,
            description: `${m.label}, a Space on Hugging Face`,
            run: async (i: any, ctx) => {
              const now = m.takes ? takes : await describeSpace(m.id, p, c, ctx.signal);
              if (!now) {
                throw new ProviderError('This Space has no function for this');
              }
              return runSpace(m.id, type, kind, now, i, c, ctx);
            },
          };
        }
        if (!m.takes || !job) {
          return { ...base, run: (i, ctx) => plain(m, i, ctx) };
        }
        return {
          ...base,
          description: `${m.label}, through Hugging Face, run by ${HOSTS[takes.by] ?? takes.by}`,
          run: (i: any, ctx) =>
            ask(ctx, async (h, o) => {
              const body = await sent(type, takes, i, fileFor[takes.by] ?? dataURL);
              const words = String(i.prompt ?? i.text ?? '');
              return file(
                await h[job](
                  {
                    model: split(m.id).model,
                    provider: takes.by,
                    inputs: takes.task!.startsWith('image-')
                      ? new Blob([new Uint8Array(1)], { type: 'image/png' })
                      : words,
                    parameters: { prompt: words },
                  },
                  { ...o, outputType: 'blob', fetch: asking(body) },
                ),
                mime,
              );
            }),
        };
      });
    };
    // Only what someone filled in is sent.
    const COMMON = ['prompt', 'text', 'image', 'ratio'];
    const more = (i: any): object =>
      Object.fromEntries(
        Object.entries(i).filter(([k, v]) => !COMMON.includes(k) && v !== undefined && v !== ''),
      );
    const by = (m: CloudModel): object => {
      const { model, by } = split(m.id);
      return { model, ...(by ? { provider: by } : {}) };
    };
    const film = (m: CloudModel, i: any, ctx: RunContext): Promise<Result> =>
      ask(ctx, async (h, o) =>
        file(
          await (i.image
            ? h.imageToVideo(
                {
                  ...by(m),
                  inputs: await fileOf(i.image),
                  parameters: { prompt: i.prompt || 'Natural movement', ...more(i) },
                },
                o,
              )
            : h.textToVideo({ ...by(m), inputs: i.prompt, parameters: more(i) }, o)),
          'video/mp4',
        ),
      );
    add('image', 'text-to-image', 'image', (m, i, ctx) =>
      ask(ctx, async (h, o) =>
        file(
          await h.textToImage(
            {
              ...by(m),
              inputs: i.prompt,
              parameters: {
                ...(size[i.ratio] ? { width: size[i.ratio]![0], height: size[i.ratio]![1] } : {}),
                ...more(i),
              },
            },
            { ...o, outputType: 'blob' },
          ),
          'image/png',
        ),
      ),
    );
    add('imageEdit', 'image-edit', 'image', (m, i, ctx) =>
      ask(ctx, async (h, o) =>
        file(
          await h.imageToImage(
            { ...by(m), inputs: await fileOf(i.image), parameters: { prompt: i.prompt, ...more(i) } },
            o,
          ),
          'image/png',
        ),
      ),
    );
    add('video', 'text-to-video', 'video', film);
    add('videoFromImage', 'image-to-video', 'video', film);
    add('speech', 'text-to-speech', 'audio', (m, i, ctx) =>
      ask(ctx, async (h, o) =>
        file(
          await h.textToSpeech(
            { ...by(m), inputs: i.text, ...(Object.keys(more(i)).length ? { parameters: more(i) } : {}) },
            o,
          ),
          'audio/wav',
        ),
      ),
    );
    add('music', 'text-to-music', 'audio', (m, { instrumental, ...i }, ctx) =>
      ask(ctx, async (h, o) =>
        file(
          await h.textToAudio(
            {
              ...by(m),
              inputs: `${i.prompt}${instrumental ? '. Instrumental, no vocals.' : ''}`,
              ...(Object.keys(more(i)).length ? { parameters: more(i) } : {}),
            },
            o,
          ),
          'audio/wav',
        ),
      ),
    );
    map['text-to-speech'] = map['text-to-speech']!.map((p) => ({ ...p, voices: [] }));
    map['speech-to-text'] = chosen(c, 'transcription').map((m): Provider => ({
      id: m.id,
      label: m.label,
      run: (i: any, ctx) =>
        ask(ctx, async (h, o) =>
          written(i.audio, ctx, async (wav) =>
            h.automaticSpeechRecognition(
              { ...by(m), data: wav, parameters: { return_timestamps: 'word' } },
              o,
            ),
          ),
        ),
    }));
    return map;
  },
};
