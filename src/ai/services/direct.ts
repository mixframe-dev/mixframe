/** OpenAI, Anthropic and Google, through the AI SDK. It doesn't list what a key may use, so that is asked here. */
import { aiAnswer, aiProvider, type AIModels, type AIOptions, type Lazy, quiet } from './vercel';
import {
  chosen,
  type Cloud,
  type CloudModel,
  type Connection,
  get,
  type Purpose,
  PURPOSES,
  without,
} from './cloud-service';
import { failure, ProviderError } from '../../core/http';
import { choicesOf, near, takesOf, USUAL } from '../registry/model-inputs';
import type { Provider } from '../providers';
import { fromCatalogue } from '../registry/catalogue';

const trim = (c: Connection, usual: string): string => (c.baseURL ?? usual).replace(/\/+$/, '');
/** Every model chosen for a purpose, as a provider. */
export const through = <T extends keyof AIModels>(
  c: Connection,
  purpose: Purpose,
  company: string,
  model: (m: CloudModel) => Lazy<AIModels[T]>,
  more: (m: CloudModel) => AIOptions = () => ({}),
): Provider[] => {
  const type = PURPOSES.find((p) => p.id === purpose)!.type as T;
  return chosen(c, purpose).map((m) =>
    aiProvider(type, model(m), {
      id: m.id,
      label: m.label,
      voices: m.voices,
      company,
      ...(USUAL[type] ? { takes: takesOf(type, m) } : {}),
      ...more(m),
    }),
  );
};
/** The services refuse an empty key before asking; behind a proxy of yours there is none. */
export const access = (c: Connection, usual: string) => ({
  apiKey: c.apiKey ?? 'none',
  baseURL: trim(c, usual),
  headers: c.headers,
  fetch: quiet,
});

// --- OpenAI ---
const OPENAI = 'https://api.openai.com/v1';
const openaiFor: Partial<Record<Purpose, RegExp>> = {
  chat: /^(gpt-\d|o\d)(?!.*(image|audio|tts|transcri|realtime|search|codex|instruct|cyber|live))/,
  transcription: /^(whisper|gpt-.*transcribe)(?!.*(live|diarize))/,
  speech: /^(tts-|gpt-.*-tts)/,
  image: /^gpt-image/,
  imageEdit: /^gpt-image/,
};
export const openai: Cloud = {
  id: 'openai',
  label: 'OpenAI',
  about: 'GPT, GPT Image and Whisper',
  keys: 'https://platform.openai.com/api-keys',
  keyLike: 'sk-…',
  purposes: ['chat', 'transcription', 'speech', 'image', 'imageEdit'],
  check: async (c, s) => {
    await get(`${trim(c, OPENAI)}/models`, c, s);
  },
  async list(c, p, s) {
    const r = openaiFor[p];
    if (!r) {
      return [];
    }
    return ((await get(`${trim(c, OPENAI)}/models`, c, s)).data as { id: string; created?: number }[])
      .filter((m) => r.test(m.id) && !/^gpt-(live|realtime)/.test(m.id))
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
      .map((m) => ({ id: m.id, label: m.id }));
  },
  describe: (_, m, purpose, s) => fromCatalogue(`openai/${m.id}`, purpose, ['quality', 'background'], s),
  connect(c) {
    const o = access(c, OPENAI);
    return {
      llm: through<'llm'>(
        c,
        'chat',
        'openai',
        (m) => (k) => k.createOpenAI(o)(m.id),
        () => ({ providerOptions: { openai: { store: false } } }),
      ),
      // Only Whisper says when each word is spoken. Short pieces keep the lines of the others in place.
      'speech-to-text': through<'speech-to-text'>(
        c,
        'transcription',
        'openai',
        (m) => (k) => k.createOpenAI(o).transcription(m.id),
        (m) =>
          /^whisper/.test(m.id)
            ? {
                providerOptions: { openai: { timestampGranularities: ['word'] } },
                spoken: (language) => ({ openai: { language } }),
              }
            : { piece: 20, spoken: (language) => ({ openai: { languages: [language] } }) },
      ),
      'text-to-speech': through<'text-to-speech'>(
        c,
        'speech',
        'openai',
        (m) => (k) => k.createOpenAI(o).speech(m.id),
        (m) => ({ voices: m.voices ?? ['alloy', 'ash', 'coral', 'echo', 'sage', 'shimmer'] }),
      ),
      'text-to-image': through<'text-to-image'>(
        c,
        'image',
        'openai',
        (m) => (k) => k.createOpenAI(o).image(m.id),
        () => ({ sizes: true }),
      ),
      'image-edit': through<'image-edit'>(
        c,
        'imageEdit',
        'openai',
        (m) => (k) => k.createOpenAI(o).image(m.id),
        () => ({ sizes: true }),
      ),
    };
  },
};

// --- Anthropic ---
const ANTHROPIC = 'https://api.anthropic.com/v1';
const forPages = { 'anthropic-dangerous-direct-browser-access': 'true' };
const anthropicAsk = (c: Connection): Connection => ({
  ...c,
  apiKey: undefined,
  headers: {
    'anthropic-version': '2023-06-01',
    ...forPages,
    ...(c.apiKey ? { 'x-api-key': c.apiKey } : {}),
    ...c.headers,
  },
});
export const anthropic: Cloud = {
  id: 'anthropic',
  label: 'Anthropic',
  about: 'Claude, for the assistant',
  keys: 'https://platform.claude.com/settings/keys',
  keyLike: 'sk-ant-…',
  purposes: ['chat'],
  check: async (c, s) => {
    await get(`${trim(c, ANTHROPIC)}/models`, anthropicAsk(c), s);
  },
  async list(c, p, s) {
    if (p !== 'chat') {
      return [];
    }
    return (
      (await get(`${trim(c, ANTHROPIC)}/models?limit=1000`, anthropicAsk(c), s)).data as {
        id: string;
        display_name?: string;
      }[]
    ).map((m) => ({ id: m.id, label: m.display_name ?? m.id }));
  },
  connect: (c) => {
    const o = access(c, ANTHROPIC);
    return {
      llm: through<'llm'>(
        c,
        'chat',
        'anthropic',
        (m) => (k) => k.createAnthropic({ ...o, headers: { ...forPages, ...c.headers } })(m.id),
      ),
    };
  },
};

// --- Google ---
const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta';
const googleHeaders = (c: Connection): Record<string, string> => ({
  ...(c.apiKey ? { 'x-goog-api-key': c.apiKey } : {}),
  ...c.headers,
});
const googleAsk = (c: Connection): Connection => ({ ...c, apiKey: undefined, headers: googleHeaders(c) });
const googleKind = (id: string): Purpose[] =>
  /transcribe/.test(id)
    ? /live/.test(id)
      ? []
      : ['transcription']
    : /tts/.test(id)
      ? ['speech']
      : /image|nano-banana/.test(id)
        ? ['image', 'imageEdit']
        : /^lyria/.test(id)
          ? /realtime/.test(id)
            ? []
            : ['music']
          : /omni|^veo/.test(id)
            ? ['video', 'videoFromImage']
            : /^gemini/.test(id) &&
                !/live|audio|embedding|robotics|computer|decision|translate|duplex/.test(id)
              ? ['chat']
              : [];
export const gemini: Cloud = {
  id: 'gemini',
  label: 'Google Gemini',
  about: 'Gemini, Nano Banana, Omni and Lyria',
  keys: 'https://aistudio.google.com/apikey',
  keyLike: 'AIza…',
  check: async (c, s) => {
    try {
      await get(`${trim(c, GOOGLE)}/models?pageSize=1`, googleAsk(c), s);
    } catch (e) {
      throw /\(400\)/.test((e as Error).message)
        ? new ProviderError('The service refused this key', { code: 'key' })
        : e;
    }
  },
  async list(c, p, s) {
    return (
      (await get(`${trim(c, GOOGLE)}/models?pageSize=1000`, googleAsk(c), s)).models as {
        name: string;
        displayName?: string;
      }[]
    )
      .map((m) => ({
        id: m.name.replace(/^models\//, ''),
        label: m.displayName ?? m.name.replace(/^models\//, ''),
      }))
      .filter((m) => googleKind(m.id).includes(p))
      .reverse();
  },
  describe: (_, m, purpose, s) =>
    fromCatalogue(`google/${m.id}`, purpose, ['resolution', 'background', 'ratio'], s),
  connect(c) {
    // Google keeps what is about the picture in a place of its own.
    const o = access(c, GOOGLE);
    const picture = () => ({
      place: ({ resolution, background, ...rest }: Record<string, any>) => ({
        ...rest,
        ...(resolution || background
          ? {
              imageConfig: {
                ...(resolution ? { imageSize: resolution } : {}),
                ...(background ? { background: String(background).toUpperCase() } : {}),
              },
            }
          : {}),
      }),
    });
    // Veo is a video model. Omni is a language model that answers with film.
    const film = (p: 'video' | 'videoFromImage'): Provider[] =>
      chosen(c, p).map((m) => {
        const type = p === 'video' ? 'text-to-video' : 'image-to-video';
        const it = { id: m.id, label: m.label, company: 'google', takes: takesOf(type, m) };
        if (/^veo/.test(m.id)) {
          return aiProvider(type, (k) => k.createGoogle(o).video(m.id as never), it);
        }
        return aiAnswer(
          type,
          (k) => k.createGoogle(o).interactions(m.id as never),
          (i) => ({
            text: i.prompt || 'Natural movement',
            providerOptions: {
              google: {
                store: false,
                responseFormat: [
                  {
                    type: 'video',
                    duration: `${near(Number(i.duration ?? 5), choicesOf(it.takes, 'duration').map(Number))}s`,
                    ...(['16:9', '9:16'].includes(i.ratio) ? { aspectRatio: i.ratio } : {}),
                    ...(i.resolution ? { resolution: String(i.resolution).toLowerCase() } : {}),
                  },
                ],
              },
            },
          }),
          it,
        );
      });
    return {
      llm: through<'llm'>(c, 'chat', 'google', (m) => (k) => k.createGoogle(o)(m.id)),
      'speech-to-text': through<'speech-to-text'>(
        c,
        'transcription',
        'google',
        (m) => (k) => k.createGoogle(o).transcription(m.id as never),
        () => ({ providerOptions: { google: { wordTimestamp: true } } }),
      ),
      'text-to-speech': through<'text-to-speech'>(
        c,
        'speech',
        'google',
        (m) => (k) => k.createGoogle(o).speech(m.id as never),
        (m) => ({ voices: m.voices ?? ['Kore', 'Puck'] }),
      ),
      'text-to-image': through<'text-to-image'>(
        c,
        'image',
        'google',
        (m) => (k) => k.createGoogle(o).image(m.id as never),
        picture,
      ),
      'image-edit': through<'image-edit'>(
        c,
        'imageEdit',
        'google',
        (m) => (k) => k.createGoogle(o).image(m.id as never),
        picture,
      ),
      'text-to-video': film('video'),
      'image-to-video': film('videoFromImage'),
      // Lyria answers with sound, which the AI SDK (7.1) leaves out of what it returns.
      'text-to-music': chosen(c, 'music').map((m) => ({
        id: m.id,
        label: m.label,
        inputs: without('text-to-music', 'seed'),
        run: async (i: any, { signal }) => {
          const text = `${i.prompt}${i.instrumental ? '\nInstrumental only, no vocals.' : ''}${i.duration ? `\nAbout ${Math.round(i.duration)} seconds long.` : ''}`;
          const r = await fetch(`${trim(c, GOOGLE)}/interactions`, {
            method: 'POST',
            signal,
            headers: { 'content-type': 'application/json', ...googleHeaders(c) },
            body: JSON.stringify({ model: m.id, input: text, store: false }),
          });
          if (!r.ok) {
            throw await failure(r);
          }
          const said = (((await r.json()).steps as any[]) ?? [])
            .filter((x) => x.type === 'model_output')
            .flatMap((x) => x.content ?? []);
          const song = said.filter((x) => x.type === 'audio' && x.data).pop();
          if (!song) {
            throw new ProviderError(
              said
                .map((x) => x.text)
                .filter(Boolean)
                .join(' ') || 'The service answered without a file',
            );
          }
          return {
            outputs: [{ base64: song.data, mimeType: String(song.mime_type ?? 'audio/mpeg').split(';')[0]! }],
          };
        },
      })),
    };
  },
};
