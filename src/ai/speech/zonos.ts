/** Speech made on the person's own computer: ZONOS3-Mini by Zyphra, on WebGPU. Text and recordings don't leave the page. */
import { openaiCompatible } from '../services/openai';
import type { ProviderMap, RunContext } from '../providers';
import { ProviderError } from '../../core/http';
import { VOICES } from '../voices/library';

export interface BrowserSpeechOptions {
  /** Where the model files are: the `web/` folder of Zyphra/ZONOS3-Mini. Better your own copy than the default, which is Zyphra's on Hugging Face. */
  models?: string;
  label?: string;
  /** `embedding` learns a voice from a small extra file. `reference` follows the recording more closely, and downloads about 2.8 GB more the first time. Default `embedding`. */
  copying?: 'embedding' | 'reference';
  /** Offer changing words in a recording, which downloads about 3.4 GB more the first time it is used. Default true. */
  editing?: boolean;
  /**
   * Get ready while people work, so the first line comes quickly: download, load onto the graphics processor, and run each part once.
   * `true` does it for everything on offer. A list does it for some: `['speaking', 'copying', 'editing']`. Both download what is missing without asking.
   * `'downloaded'` prepares only what this browser already has, and never starts a download. Default: nothing is prepared.
   */
  preload?: boolean | 'downloaded' | Part[];
  /** The engine itself, for tests. */
  engine?: () => Promise<Engine>;
}
export type Part = 'speaking' | 'copying' | 'editing';
export interface Engine {
  engine: {
    init(
      progress: (p: { loaded: number; total: number }) => void,
      o?: { base?: string; cache?: boolean },
    ): Promise<void>;
    onFatal(fn: (m: string) => void): void;
    onEncoderProgress(fn: (p: { loaded: number; total: number }) => void): void;
  };
  localFetch: typeof fetch;
}
export const MODELS = 'https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/main/web/';
export const CACHE = 'zonos3-web-models-v6';
export const READY = 'nle.speech';
const GB = 1e9;
const noted = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(READY) ?? '[]');
  } catch {
    return [];
  }
};
const note = (k: string): void => {
  try {
    localStorage.setItem(READY, JSON.stringify([...new Set([...noted(), k])]));
  } catch {
    /* Asked again next time. */
  }
};

/** Whether this computer can do it, and if not, why. */
export async function canSpeakHere(
  gpu: { requestAdapter(o?: object): Promise<any> } | undefined = (
    globalThis.navigator as { gpu?: any } | undefined
  )?.gpu,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
  if (!gpu || typeof Worker === 'undefined') {
    return no('This browser has no WebGPU');
  }
  const a = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!a) {
    return no('There is no graphics processor to use');
  }
  if (
    a.isFallbackAdapter ||
    a.info?.isFallbackAdapter ||
    /swiftshader|llvmpipe|basic render/i.test(
      `${a.info?.architecture} ${a.info?.description} ${a.info?.device}`,
    )
  ) {
    return no('The graphics processor is only imitated here');
  }
  // The largest single piece of the model, and of the sounds it listens to.
  if (a.limits.maxBufferSize < 256e6 || a.limits.maxStorageBufferBindingSize < 128e6) {
    return no('The graphics processor is too small');
  }
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  if (memory !== undefined && memory < 4) {
    return no('There is too little memory');
  }
  const room = await navigator.storage?.estimate?.().catch(() => null);
  if (room?.quota && room.quota - (room.usage ?? 0) < 1.3 * GB && !noted().length) {
    return no('There is too little space');
  }
  return { ok: true };
}

/** Whether the model files can be had: some pages may not fetch from elsewhere. */
export async function modelsWithinReach(o: BrowserSpeechOptions = {}): Promise<boolean> {
  const base = new URL(o.models ?? MODELS, globalThis.location?.href).href.replace(/\/?$/, '/');
  if (noted().includes(base)) {
    return true;
  }
  try {
    const r = await fetch(`${base}voices/voices.json`, { signal: AbortSignal.timeout(8000) });
    return r.ok && Array.isArray(await r.json());
  } catch {
    return false;
  }
}

export function browserSpeech(o: BrowserSpeechOptions = {}): ProviderMap {
  const base = new URL(o.models ?? MODELS, globalThis.location?.href).href.replace(/\/?$/, '/');
  const mode = o.copying ?? 'embedding';
  let loading: Promise<Engine> | null = null;
  let watching: RunContext | null = null;
  let broken = '';
  const start = (ctx: RunContext): Promise<Engine> => {
    if (broken) {
      throw new ProviderError(broken);
    }
    const show =
      (what: string) =>
      ({ loaded, total }: { loaded: number; total: number }): void =>
        watching?.progress(
          total ? loaded / total : undefined,
          total && loaded < total
            ? `${what}, ${(loaded / GB).toFixed(2)} of ${(total / GB).toFixed(2)} GB`
            : 'Getting ready',
        );
    watching = ctx;
    return (loading ??= (async () => {
      const e = await (o.engine ?? ((): Promise<Engine> => import('./vendor/zonos.js') as never))();
      e.engine.onFatal((m) => {
        broken = /lost/i.test(m) ? 'The graphics processor stopped. Reload the page to use speech again' : m;
      });
      e.engine.onEncoderProgress(show('Loading what this needs'));
      await e.engine.init(show('Loading the voice model'), { base });
      note(base);
      // The voices keep their names from one release to the next, but not necessarily their numbers.
      const list = await e
        .localFetch('/v2/speakers')
        .then((r) => r.json())
        .catch(() => null);
      for (const x of list?.speakers ?? []) {
        for (const v of VOICES) {
          if (`${x.label} ${x.original_name}`.toLowerCase().includes(v.id)) {
            names.set(v.id, x.id);
          }
        }
      }
      return e;
    })().catch((e) => {
      loading = null;
      throw e instanceof ProviderError
        ? e
        : new ProviderError(
            /fetch|network|load|JSON/i.test((e as Error).message)
              ? 'The voice model could not be downloaded'
              : (e as Error).message,
          );
    }));
  };
  const names = new Map(VOICES.map((v): [string, string] => [v.id, v.zonos]));
  const session = Math.random().toString(36).slice(2);
  /** One at a time: it is one graphics processor. */
  let queue: Promise<unknown> = Promise.resolve();
  const talk =
    (ctx: RunContext): typeof fetch =>
    async (url, init) => {
      const go = async (): Promise<Response> => {
        const e = await start(ctx);
        ctx.signal.throwIfAborted();
        ctx.progress(undefined, 'Speaking');
        const path = new URL(String(url)).pathname;
        const body = JSON.parse(String(init?.body));
        if (body.voice) {
          body.voice = names.get(body.voice) ?? body.voice;
        }
        return e.localFetch(path, {
          ...init,
          headers: { 'content-type': 'application/json', 'x-tts-session-id': session },
          body: JSON.stringify(body),
        });
      };
      const next = queue
        .then(go, go)
        .then(async (r) => new Response(await r.blob(), { status: r.status, headers: r.headers }));
      queue = next.catch(() => {});
      return next;
    };
  // --- getting ready ---
  const FILES: Record<Part, string[]> = {
    speaking: ['backbone', 'zac'],
    copying: mode === 'reference' ? ['encoder', 'teacher'] : ['spk'],
    editing: ['spk', 'encoder', 'teacher', 'edit', 'aligner'],
  };
  const parts = (['speaking', 'copying', 'editing'] as Part[]).filter(
    (p) => p !== 'editing' || o.editing !== false,
  );
  const wanted = new Set<Part>(
    o.preload === true || o.preload === 'downloaded'
      ? parts
      : Array.isArray(o.preload)
        ? parts.filter((p) => (o.preload as Part[]).includes(p) || p === 'speaking')
        : [],
  );
  const under = new Map<Part, Promise<void>>();
  const KEYS: Record<Part, string> = { speaking: base, copying: `${base}#copy`, editing: `${base}#edit` };
  type Told = Pick<RunContext, 'signal' | 'progress'>;
  /** Puts a part's files where the engine looks for them. False when some are missing and downloading isn't wanted. */
  const fetchFiles = async (part: Part, tell: Told): Promise<boolean> => {
    if (typeof caches === 'undefined') {
      return o.preload !== 'downloaded';
    }
    const kept = await caches.open(CACHE);
    const missing: string[] = [];
    let total = 0;
    let got = 0;
    const sizes = new Map<string, number>();
    for (const m of FILES[part]) {
      const at = `${base}${m}/`;
      const r = await fetch(`${at}manifest.json`, { signal: tell.signal });
      if (!r.ok) {
        throw new Error(`failed to fetch ${m}`);
      }
      const man = (await r.json()) as {
        shards: string[];
        tensors: Record<string, { shard: number; nbytes: number; scales_nbytes?: number }>;
      };
      man.shards.forEach((s) => sizes.set(at + s, 0));
      for (const t of Object.values(man.tensors)) {
        const u = at + man.shards[t.shard]!;
        sizes.set(u, sizes.get(u)! + t.nbytes + (t.scales_nbytes ?? 0));
      }
    }
    for (const [u, n] of sizes) {
      if (!(await kept.match(u))) {
        missing.push(u);
        total += n;
      }
    }
    if (!missing.length) {
      return true;
    }
    if (
      o.preload === 'downloaded' ||
      (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
    ) {
      return false;
    }
    const next = async (): Promise<void> => {
      for (let u = missing.shift(); u; u = missing.shift()) {
        const r = await fetch(u, { signal: tell.signal });
        if (!r.ok || !r.body) {
          throw new Error(`failed to fetch ${u}`);
        }
        const reader = r.body.getReader();
        const pieces: Uint8Array[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          pieces.push(value);
          got += value.length;
          show(
            tell,
            Math.min(1, got / total),
            `Downloading, ${(got / GB).toFixed(2)} of ${(total / GB).toFixed(2)} GB`,
          );
        }
        await kept.put(
          u,
          new Response(new Blob(pieces as BlobPart[]), {
            headers: { 'content-type': 'application/octet-stream' },
          }),
        );
      }
    };
    await Promise.all([next(), next(), next()]);
    return true;
  };
  const show = (tell: Told, progress: number | undefined, message: string): void => {
    tell.progress(progress, message);
    if (watching && (watching as Told) !== tell) {
      watching.progress(progress, message);
    }
  };
  /** Runs a part once for real: that loads what it needs and builds its programs for this graphics processor. */
  const practice = async (part: Part, tell: Told): Promise<void> => {
    const ctx: RunContext = {
      signal: tell.signal,
      type: '',
      provider: '',
      progress: (v, m) => tell.progress(v, m === 'Speaking' ? 'Getting ready' : m),
    };
    const ask = async (path: string, body: object): Promise<Response> => {
      const r = await talk(ctx)(`http://here${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        signal: tell.signal,
      });
      if (!r.ok) {
        throw new Error(`practice failed: ${r.status}`);
      }
      return r;
    };
    const line = (more: object): Promise<Response> =>
      ask('/v1/audio/speech', {
        model: 'zonos3-mini',
        input: 'The boat leaves tomorrow morning.',
        response_format: 'wav',
        language: 'en_us',
        ...more,
      });
    if (part === 'speaking') {
      await line({ voice: 'wyatt' });
      return;
    }
    const said = await base64(await (await line({ voice: 'wyatt' })).blob());
    if (part === 'copying') {
      await line({ speaker_audio_base64: said, speaker_mode: mode });
    } else {
      await ask('/v2/edit', {
        audio_base64: said,
        original_text: 'The boat leaves tomorrow morning.',
        target_text: 'The boat leaves tomorrow evening.',
        language: 'en_us',
      });
    }
  };
  const ready = (part: Part, tell: Told): Promise<void> => {
    let p = under.get(part);
    if (p) {
      return p;
    }
    p = (async () => {
      if (part !== 'speaking' && !under.has('speaking')) {
        await ready('speaking', tell);
      } else if (part !== 'speaking') {
        await under.get('speaking');
      }
      if (!(await fetchFiles(part, tell))) {
        throw new Error('not downloaded');
      }
      tell.signal.throwIfAborted();
      show(tell, undefined, 'Getting ready');
      await practice(part, tell);
      note(KEYS[part]);
    })();
    under.set(part, p);
    p.catch(() => under.delete(part));
    return p;
  };
  /** Work that is asked for while its part is getting ready waits for that, instead of downloading the same again. */
  const after = async (part: Part, ctx: RunContext): Promise<void> => {
    const p = under.get(part) ?? (part === 'speaking' ? undefined : under.get('speaking'));
    if (!p) {
      return;
    }
    watching = ctx;
    const stop = new Promise<never>((_, no) =>
      ctx.signal.addEventListener('abort', () => no(ctx.signal.reason), { once: true }),
    );
    await Promise.race([p.catch(() => {}), stop]);
  };
  const warm =
    (...list: Part[]) =>
    async (tell: Told): Promise<void> => {
      for (const part of list) {
        if (!o.preload || wanted.has(part)) {
          tell.signal.throwIfAborted();
          try {
            await ready(part, tell);
          } catch (e) {
            if ((e as Error).message !== 'not downloaded') {
              throw e;
            }
          }
        }
      }
    };

  const make = (ctx: RunContext): ProviderMap =>
    openaiCompatible({
      baseURL: 'http://here/v1',
      fetch: talk(ctx),
      models: {
        speech: {
          model: 'zonos3-mini',
          format: 'wav',
          clone: { field: 'speaker_audio_base64' },
          voices: VOICES,
          inputs: { language: { type: 'string' }, speaker_mode: { type: 'string' } },
        },
        speechEdit: { model: '', path: 'http://here/v2/edit' },
      },
    });
  const about = 'Runs on this computer. Nothing you write or play to it leaves the page.';
  const label = o.label ?? 'On this computer';
  const setup =
    (key: string, bytes: number, more: string, part: Part) =>
    async (): Promise<{ bytes: number; about: string } | null> => {
      if (under.has(part) || (wanted.has(part) && o.preload !== 'downloaded')) {
        return null;
      }
      const kept = typeof caches === 'undefined' || (await caches.has(CACHE).catch(() => false));
      return kept && noted().includes(key)
        ? null
        : { bytes: bytes + (kept && noted().includes(base) ? 0 : GB), about: more };
    };
  const run = (type: string, key?: string) => async (i: any, ctx: RunContext) => {
    const p = make(ctx)[type] as { run(i: any, c: RunContext): Promise<any> }[];
    const r = await p[0]!.run({ ...i, language: tongue(i) }, ctx);
    if (key) {
      note(key);
    }
    return r;
  };
  return {
    'text-to-speech': {
      id: 'zonos3-mini',
      label,
      local: true,
      description: about,
      clones: true,
      concurrency: 1,
      retries: 0,
      voices: VOICES.map(({ zonos: _, ...v }) => v),
      setup: setup(base, 0, 'The voice model is kept for next time.', 'speaking'),
      warm: warm('speaking', 'copying'),
      inputs: {
        text: {
          type: 'string',
          title: 'Script',
          required: true,
          multiline: true,
          placeholder: 'What should be said?',
        },
        voice: { type: 'string', title: 'Voice', format: 'voice', default: 'wyatt' },
        sample: { type: 'media', title: 'Voice to copy', accept: ['audio', 'video'], hidden: true },
        language: {
          type: 'string',
          title: 'Language',
          enum: [{ id: '', label: 'The voice’s own' }, ...LANGUAGES],
          default: '',
          advanced: true,
        },
      },
      run: async (i, ctx) => {
        await after(i.sample ? 'copying' : 'speaking', ctx);
        return run('text-to-speech')({ ...i, ...(i.sample ? { speaker_mode: mode } : {}) }, ctx);
      },
    },
    ...(o.editing === false
      ? {}
      : {
          'speech-edit': {
            id: 'zonos3-mini',
            label,
            description: about,
            concurrency: 1,
            retries: 0,
            limits: { maxDuration: 30 },
            setup: setup(
              `${base}#edit`,
              3.4 * GB,
              'Changing words needs more than speaking does. It is kept for next time.',
              'editing',
            ),
            warm: warm('editing'),
            run: async (i, ctx) => {
              await after('editing', ctx);
              return run('speech-edit', KEYS.editing)(i, ctx);
            },
          },
        }),
  };
}
const base64 = async (b: Blob): Promise<string> => {
  const a = new Uint8Array(await b.arrayBuffer());
  let t = '';
  for (let i = 0; i < a.length; i += 32768) {
    t += String.fromCharCode(...a.subarray(i, i + 32768));
  }
  return btoa(t);
};
/** What it speaks, by the engine's own names. */
export const LANGUAGES: { id: string; label: string }[] = [
  { id: 'en_us', label: 'US English' },
  { id: 'en_gb', label: 'UK English' },
  { id: 'fr_fr', label: 'French' },
  { id: 'de', label: 'German' },
  { id: 'es', label: 'Spanish' },
  { id: 'it', label: 'Italian' },
  { id: 'pt_br', label: 'Portuguese' },
  { id: 'ja', label: 'Japanese' },
  { id: 'cmn', label: 'Mandarin' },
  { id: 'ko', label: 'Korean' },
  { id: 'ar', label: 'Arabic' },
  { id: 'bn', label: 'Bengali' },
  { id: 'bg', label: 'Bulgarian' },
  { id: 'cs', label: 'Czech' },
  { id: 'da', label: 'Danish' },
  { id: 'nl', label: 'Dutch' },
  { id: 'fi', label: 'Finnish' },
  { id: 'ka', label: 'Georgian' },
  { id: 'el', label: 'Greek' },
  { id: 'gu', label: 'Gujarati' },
  { id: 'he', label: 'Hebrew' },
  { id: 'hi', label: 'Hindi' },
  { id: 'hu', label: 'Hungarian' },
  { id: 'id', label: 'Indonesian' },
  { id: 'kn', label: 'Kannada' },
  { id: 'ms', label: 'Malay' },
  { id: 'ml', label: 'Malayalam' },
  { id: 'mr', label: 'Marathi' },
  { id: 'no', label: 'Norwegian' },
  { id: 'or', label: 'Odia' },
  { id: 'pl', label: 'Polish' },
  { id: 'pa', label: 'Punjabi' },
  { id: 'ro', label: 'Romanian' },
  { id: 'ru', label: 'Russian' },
  { id: 'sk', label: 'Slovak' },
  { id: 'sv', label: 'Swedish' },
  { id: 'tl', label: 'Tagalog' },
  { id: 'ta', label: 'Tamil' },
  { id: 'te', label: 'Telugu' },
  { id: 'th', label: 'Thai' },
  { id: 'tr', label: 'Turkish' },
  { id: 'uk', label: 'Ukrainian' },
  { id: 'ur', label: 'Urdu' },
  { id: 'vi', label: 'Vietnamese' },
];
const SHORT: Record<string, string> = { en: 'en_us', fr: 'fr_fr', pt: 'pt_br', zh: 'cmn', nb: 'no' };
/** The language of a request: the one asked for, or the voice's. */
function tongue(i: { language?: string; voice?: string }): string {
  const v = VOICES.find((x) => x.id === i.voice);
  const l = i.language || (v?.about === 'British' || v?.about === 'Irish' ? 'en_gb' : v?.language) || 'en';
  return SHORT[l] ?? l;
}
