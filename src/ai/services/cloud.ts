/**
 * Every kind of model behind one key: OpenAI, Anthropic, Google Gemini, Hugging Face, OpenRouter, or a LiteLLM gateway of your own.
 * Someone gives a key, sees which models there are for what, and picks. Requests go from the page straight to the service.
 */
import {
  chosen,
  type Cloud,
  type CloudId,
  type CloudModel,
  type Connection,
  dataURL,
  get,
  modelOf,
  named,
  type Purpose,
  PURPOSES,
} from './cloud-service';
import { fromCatalogue } from '../registry/catalogue';
import { access, anthropic, gemini, openai, through } from './direct';
import { ProviderError } from '../../core/http';
import { takesOf, USUAL } from '../registry/model-inputs';
import { huggingface } from './huggingface';
import { openaiCompatible } from './openai';
import type { Provider, ProviderMap } from '../providers';
import { MODELS, type ModelRegistry, recommended } from '../registry/registry';

export { type Cloud, type CloudId, type CloudModel, type Connection, type Purpose, PURPOSES };

const OPENAI_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
];

// --- OpenRouter ---
const OR = 'https://openrouter.ai/api/v1';
const orBase = (c: Connection): string => (c.baseURL ?? OR).replace(/\/$/, '');
const openrouter: Cloud = {
  id: 'openrouter',
  label: 'OpenRouter',
  about: 'Hundreds of models from many companies, on one bill',
  keys: 'https://openrouter.ai/settings/keys',
  keyLike: 'sk-or-…',
  purposes: ['chat', 'transcription', 'speech', 'image', 'imageEdit', 'video', 'videoFromImage'],
  check: async (c, s) => {
    await get(`${orBase(c)}/key`, c, s);
  },
  async list(c, purpose, s) {
    if (purpose === 'music') {
      return [];
    }
    const out = {
      chat: 'text',
      transcription: 'transcription',
      speech: 'speech',
      image: 'image',
      imageEdit: 'image',
      video: 'video',
      videoFromImage: 'video',
    }[purpose];
    if (out === 'video') {
      const d = await get(`${orBase(c)}/videos/models`, c, s);
      return (d.data as any[])
        .filter((m) =>
          purpose === 'videoFromImage' ? m.supported_frame_images?.includes('first_frame') : true,
        )
        .map((m) => ({ id: m.id, label: m.name ?? m.id }));
    }
    const d = await get(`${orBase(c)}/models?output_modalities=${out}`, c, s);
    return (d.data as any[])
      .filter((m) =>
        purpose === 'chat'
          ? m.supported_parameters?.includes('tools')
          : purpose === 'imageEdit'
            ? m.architecture?.input_modalities?.includes('image')
            : true,
      )
      .map((m) => ({
        id: m.id,
        label: m.name ?? m.id,
        ...(m.supported_voices?.length ? { voices: m.supported_voices } : {}),
      }));
  },
  describe: (_, m, purpose, s) =>
    fromCatalogue(m.id, purpose, ['resolution', 'quality', 'background', 'ratio', 'last'], s),
  connect(c) {
    // Its part of the AI SDK has text, pictures and film. Sound goes by OpenAI's rules.
    const o = { ...access(c, OR), compatibility: 'strict' as const, appName: 'Video editor' };
    const sound = { baseURL: orBase(c), apiKey: c.apiKey, headers: c.headers };
    const map = openaiCompatible({
      ...sound,
      models: {
        transcription: chosen(c, 'transcription').map(named),
        speech: chosen(c, 'speech').map((m) => ({ ...named(m), voices: m.voices ?? [] })),
      },
    }) as Record<string, Provider[]>;
    // Not every model gives times; without them a plain answer is still worth having.
    map['speech-to-text'] = (map['speech-to-text'] ?? []).map((p) => ({
      ...p,
      run: async (i, ctx) => {
        try {
          return await p.run!(i, ctx);
        } catch (e) {
          if (!(e instanceof ProviderError) || e.status !== 400) {
            throw e;
          }
          const plain = openaiCompatible({
            ...sound,
            models: { transcription: { model: p.id, format: 'json' } },
          })['speech-to-text'] as Provider[];
          return plain[0]!.run!(i, ctx);
        }
      },
    }));
    const film = () => ({
      // It leaves out a last frame, so both go as the service itself wants them.
      extra: async (i: any): Promise<Record<string, Record<string, any>>> =>
        i.last
          ? {
              openrouter: {
                frame_images: await Promise.all(
                  (
                    [
                      [i.image, 'first_frame'],
                      [i.last, 'last_frame'],
                    ] as const
                  )
                    .filter(([f]) => f)
                    .map(async ([f, frame_type]) => ({
                      type: 'image_url',
                      image_url: { url: await dataURL(f) },
                      frame_type,
                    })),
                ),
              },
            }
          : {},
      fileHeaders: (url: URL): Record<string, string> =>
        url.href.startsWith(`${orBase(c)}/`) && c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {},
    });
    return {
      ...map,
      llm: through<'llm'>(c, 'chat', 'openrouter', (m) => (k) => k.createOpenRouter(o)(m.id)),
      'text-to-image': through<'text-to-image'>(
        c,
        'image',
        'openrouter',
        (m) => (k) => k.createOpenRouter(o).imageModel(m.id),
      ),
      'image-edit': through<'image-edit'>(
        c,
        'imageEdit',
        'openrouter',
        (m) => (k) => k.createOpenRouter(o).imageModel(m.id),
      ),
      'text-to-video': through<'text-to-video'>(
        c,
        'video',
        'openrouter',
        (m) => (k) => k.createOpenRouter(o).videoModel(m.id),
        film,
      ),
      'image-to-video': through<'image-to-video'>(
        c,
        'videoFromImage',
        'openrouter',
        (m) => (k) => k.createOpenRouter(o).videoModel(m.id),
        film,
      ),
    };
  },
};

// --- LiteLLM ---
const MODES: Record<string, Purpose[]> = {
  chat: ['chat'],
  responses: ['chat'],
  audio_transcription: ['transcription'],
  audio_speech: ['speech'],
  image_generation: ['image'],
  image_edit: ['imageEdit'],
  video_generation: ['video', 'videoFromImage'],
};
const liteBase = (c: Connection): string => {
  const b = (c.baseURL ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(b) && !b.startsWith('/')) {
    throw new ProviderError('Give the address of your LiteLLM, such as https://llm.example.com');
  }
  return b.replace(/\/v1$/, '');
};
const litellm: Cloud = {
  id: 'litellm',
  label: 'LiteLLM',
  about: 'Your own gateway to any company’s models',
  address: 'https://llm.example.com',
  keyLike: 'sk-…',
  purposes: ['chat', 'transcription', 'speech', 'image', 'imageEdit', 'video', 'videoFromImage'],
  check: async (c, s) => {
    await get(`${liteBase(c)}/v1/models`, c, s);
  },
  async list(c, purpose, s) {
    const info = (await get(`${liteBase(c)}/v1/model/info`, c, s).catch(() => null)) as {
      data?: {
        model_name: string;
        model_info?: { mode?: string | null; supports_function_calling?: boolean | null };
      }[];
    } | null;
    const seen = new Set<string>();
    // A key may not be allowed to ask what models are for. Then all of them are offered for everything.
    if (!info?.data?.length) {
      return ((await get(`${liteBase(c)}/v1/models`, c, s)).data as { id: string }[]).map((m) => ({
        id: m.id,
        label: m.id,
      }));
    }
    return info.data
      .filter(
        (m) =>
          (MODES[m.model_info?.mode ?? 'chat'] ?? []).includes(purpose) &&
          !seen.has(m.model_name) &&
          seen.add(m.model_name),
      )
      .map((m) => ({ id: m.model_name, label: m.model_name }));
  },
  connect: (c) => ({
    ...unsure(
      openaiOnly(
        openaiCompatible({
          baseURL: `${liteBase(c)}/v1`,
          apiKey: c.apiKey,
          headers: c.headers,
          models: {
            transcription: chosen(c, 'transcription').map(named),
            speech: chosen(c, 'speech').map((m) => ({ ...named(m), voices: m.voices ?? OPENAI_VOICES })),
            image: chosen(c, 'image').map(named),
            imageEdit: chosen(c, 'imageEdit').map(named),
            video: [
              ...chosen(c, 'video'),
              ...chosen(c, 'videoFromImage').filter((m) => !chosen(c, 'video').some((v) => v.id === m.id)),
            ].map(named),
          },
        }),
        c,
      ),
    ),
    llm: through<'llm'>(
      c,
      'chat',
      'litellm',
      (m) => (k) =>
        k.createOpenAICompatible({ ...access(c, ''), baseURL: `${liteBase(c)}/v1`, name: 'litellm' })(m.id),
    ),
  }),
};
/** A gateway passes on what OpenAI's rules allow, whether or not the model behind it knows what to do with it. */
const unsure = (map: ProviderMap): ProviderMap =>
  Object.fromEntries(
    Object.entries(map).map(([type, l]) => [
      type,
      USUAL[type] ? [l].flat().map((p) => ({ ...p, takes: takesOf(type, {}) })) : l,
    ]),
  );
/** One video model can do both jobs, but only the ones asked for are offered. */
function openaiOnly(map: ProviderMap, c: Connection): ProviderMap {
  const m = { ...map } as Record<string, Provider[]>;
  const keep = (type: string, p: Purpose): void => {
    if (m[type]) {
      m[type] = m[type]!.filter((x) => chosen(c, p).some((y) => y.id === x.id));
    }
  };
  keep('text-to-video', 'video');
  keep('image-to-video', 'videoFromImage');
  return m;
}

export const CLOUDS: Record<CloudId, Cloud> = { openai, anthropic, gemini, huggingface, openrouter, litellm };
/** What a service can do. */
export const purposesOf = (id: CloudId): Purpose[] => CLOUDS[id].purposes ?? PURPOSES.map((p) => p.id);
/** What to offer: the registry's models that the service really has, then the rest of them. */
export async function offersOf(
  c: Connection,
  purpose: Purpose,
  registry: ModelRegistry = MODELS,
  signal?: AbortSignal,
): Promise<CloudModel[]> {
  const cloud = CLOUDS[c.service];
  if (!purposesOf(c.service).includes(purpose)) {
    return [];
  }
  const { only, models } = recommended(registry, c.service, purpose);
  let live: CloudModel[] = [];
  let failed: unknown;
  const first = cloud.serves && models.length ? cloud.serves(c, models, purpose, signal) : null;
  if (!only || !first) {
    try {
      live = await cloud.list(c, purpose, signal);
    } catch (e) {
      failed = e;
    }
  }
  const has = first
    ? await first
    : live.length
      ? models.filter((m) => live.some((l) => l.id === m.id))
      : failed
        ? models.filter((m) => !m.soon)
        : [];
  if (failed && !has.length) {
    throw failed;
  }
  const top = has.map(({ soon: _, ...m }: CloudModel & { soon?: boolean }) => ({
    ...live.find((l) => l.id === m.id),
    ...m,
  }));
  return only ? top : [...top, ...live.filter((l) => !top.some((m) => m.id === l.id))];
}
/** What each chosen model takes, for services where models say so themselves. Null when nothing was learned. */
export async function described(
  c: Connection,
  registry: ModelRegistry = MODELS,
  signal?: AbortSignal,
): Promise<Connection | null> {
  const ask = CLOUDS[c.service]?.describe;
  if (!ask) {
    return null;
  }
  let news = false;
  const models = { ...modelsOf(c, registry) } as NonNullable<Connection['models']>;
  await Promise.all(
    (Object.keys(models) as Purpose[]).map(async (p) => {
      models[p] = await Promise.all(
        models[p]!.map(async (x) => {
          const m = modelOf(x);
          const takes = await ask(c, m, p, signal).catch(() => undefined);
          if (!takes || JSON.stringify(takes) === JSON.stringify(m.takes)) {
            return x;
          }
          news = true;
          return { ...m, takes };
        }),
      );
    }),
  );
  return news ? { ...c, models } : null;
}
const modelsOf = (c: Connection, registry: ModelRegistry): NonNullable<Connection['models']> =>
  c.models ??
  Object.fromEntries(
    purposesOf(c.service)
      .map((p) => [p, recommended(registry, c.service, p).models.filter((m) => !m.soon)] as const)
      .filter(([, l]) => l.length),
  );
/** The providers of a connection. Their names start with the service, so two services can offer the same model. */
export function cloudProviders(c: Connection, registry: ModelRegistry = MODELS): ProviderMap {
  const cloud = CLOUDS[c.service];
  if (!cloud) {
    throw new TypeError(`There is no service called "${c.service}"`);
  }
  // Whatever was kept with the connection, corrections come from the list as it is now.
  const models = Object.fromEntries(
    (Object.entries(modelsOf(c, registry)) as [Purpose, (string | CloudModel)[]][]).map(([p, l]) => {
      const known = recommended(registry, c.service, p).models;
      return [
        p,
        l.map((x) => {
          const m = modelOf(x);
          const k = known.find((y) => y.id === m.id.split(':')[0]);
          return { ...m, ...(k?.fields ? { fields: k.fields } : {}), ...(k?.fix ? { fix: k.fix } : {}) };
        }),
      ];
    }),
  );
  return Object.fromEntries(
    Object.entries(cloud.connect({ ...c, models }))
      .filter(([, l]) => [l].flat().length)
      .map(([type, l]) => [
        type,
        ([l].flat() as Provider[]).map((p) => ({
          ...p,
          id: `${c.service}:${p.id}`,
          label: `${p.label ?? p.id}`,
          description: p.description ?? `${p.label ?? p.id}, through ${cloud.label}`,
          metered: true,
        })),
      ]),
  );
}
