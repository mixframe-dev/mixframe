/**
 * Hugging Face Spaces as models. A Space is an app someone runs on Hugging Face, often the first place a new model works,
 * and with everything the model can do. Each one describes its own functions, so there is nothing to write down here.
 */
import { type Connection, get, type Purpose } from './cloud-service';
import { sent, type Takes } from '../registry/model-inputs';
import { fromSpace } from '../registry/input-readers';
import { ProviderError } from '../../core/http';
import type { MediaKind } from '../../core/schema/fields';
import { fileOf } from './openai';
import type { Result, RunContext } from '../providers';

const HUB = 'https://huggingface.co';
const GIVES: Partial<Record<Purpose, MediaKind>> = {
  image: 'image',
  imageEdit: 'image',
  video: 'video',
  videoFromImage: 'video',
  speech: 'audio',
  music: 'audio',
};
/** `spaces/owner/name`, with a function's name after it when the Space has several. */
export const isSpace = (id: string): boolean => /^spaces\/[^/]+\/[^/]+/.test(id);
const parts = (id: string): { space: string; at?: string } => {
  const [, owner, name, ...rest] = id.split('/');
  return { space: `${owner}/${name}`, ...(rest.length ? { at: `/${rest.join('/')}` } : {}) };
};
interface About {
  host?: string;
  runtime?: { stage?: string };
}
const about = (space: string, c: Connection, s?: AbortSignal): Promise<About> =>
  get(`${HUB}/api/spaces/${space}`, c, s);
/**
 * The key never goes to a Space, which is someone else's program and could read it. Hugging Face hands out a pass
 * for one Space instead, which lets it in where the account may go.
 */
const pass = async (space: string, c: Connection, s?: AbortSignal): Promise<string | undefined> =>
  c.apiKey
    ? get(`${HUB}/api/spaces/${space}/jwt`, c, s).then(
        (d) => d.token as string | undefined,
        () => undefined,
      )
    : undefined;
const signed = (url: string | URL, host: string, sign?: string): string => {
  const u = new URL(url);
  if (sign && u.origin === new URL(host).origin) {
    u.searchParams.set('__sign', sign);
  }
  return u.toString();
};
const DEAD: Record<string, string> = {
  PAUSED: 'Its owner has paused this Space',
  RUNTIME_ERROR: 'This Space has stopped with an error',
  BUILD_ERROR: 'This Space could not be built',
  CONFIG_ERROR: 'This Space is not set up correctly',
  NO_APP_FILE: 'This Space has no app',
};
const wait = (ms: number, s?: AbortSignal): Promise<void> =>
  new Promise((ok, no) => {
    const t = setTimeout(ok, ms);
    s?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        no(s.reason);
      },
      { once: true },
    );
  });
/** Unused Spaces fall asleep. A visit wakes them. */
async function awake(
  space: string,
  c: Connection,
  sign: string | undefined,
  s?: AbortSignal,
  tell?: (m: string) => void,
): Promise<string> {
  for (let i = 0; ; i++) {
    const d = await about(space, c, s);
    const stage = d.runtime?.stage ?? 'RUNNING';
    if (!d.host) {
      throw new ProviderError('This Space could not be found');
    }
    if (DEAD[stage]) {
      throw new ProviderError(DEAD[stage]!);
    }
    if (stage.startsWith('RUNNING')) {
      return d.host;
    }
    if (i > 120) {
      throw new ProviderError('This Space did not start', { retryable: true });
    }
    tell?.('Waking the Space');
    if (!i) {
      void fetch(signed(d.host, d.host, sign), { mode: 'no-cors' }).catch(() => {});
    }
    await wait(5000, s);
  }
}
/** What the function of a Space that does this job takes, or nothing when it has none. */
export async function describeSpace(
  id: string,
  purpose: Purpose,
  c: Connection,
  s?: AbortSignal,
): Promise<Takes | undefined> {
  const { space, at } = parts(id);
  const want = GIVES[purpose];
  if (!want) {
    return undefined;
  }
  const sign = await pass(space, c, s);
  const host = await awake(space, c, sign, s);
  const info = await get(signed(`${host}/gradio_api/info`, host, sign), { service: 'huggingface' }, s);
  const pictures = (x: { fields: Takes['fields'] }): boolean => x.fields.some((f) => f.kind === 'image');
  const able = fromSpace(info).filter(
    (x) =>
      (at ? x.at === at : x.gives.includes(want) && x.fields.some((f) => f.kind === 'text')) &&
      ((purpose !== 'imageEdit' && purpose !== 'videoFromImage') || pictures(x)),
  );
  // Apps also list their small steps. What makes something says so in its name, and gives that first. After that, the one that asks the most.
  const worth = (x: (typeof able)[number]): number =>
    (/generat|infer|predict|create|^\/run|synthes|tts|edit/i.test(x.at) ? 100 : 0) -
    (/example|lambda|update|load|validate|preset/i.test(x.at) ? 200 : 0) +
    (x.gives[0] === want ? 50 : 0) +
    Math.min(40, x.fields.length);
  const best = able.sort((a, b) => worth(b) - worth(a))[0];
  return best && { by: 'space', at: best.at, fields: best.fields };
}
/** The first file in what came back, however it is wrapped. */
function fileIn(x: any, want: MediaKind): string | undefined {
  if (!x || typeof x !== 'object') {
    return undefined;
  }
  if (typeof x.url === 'string' && (!x.mime_type || x.mime_type.startsWith(`${want}/`))) {
    return x.url;
  }
  for (const v of Array.isArray(x) ? x : Object.values(x)) {
    const u = fileIn(v, want);
    if (u) {
      return u;
    }
  }
  return undefined;
}
export async function runSpace(
  id: string,
  type: string,
  want: MediaKind,
  t: Takes,
  input: Record<string, any>,
  c: Connection,
  ctx: RunContext,
): Promise<Result> {
  const { space } = parts(id);
  const { signal } = ctx;
  const sign = await pass(space, c, signal);
  const host = await awake(space, c, sign, signal, (m) => ctx.progress(undefined, m));
  const { Client } = await import('@gradio/client');
  class Visitor extends Client {
    override fetch(url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      return fetch(url instanceof Request ? url : signed(url, host, sign), init);
    }

    override stream(url: URL, abort?: AbortController): any {
      return super.stream(new URL(signed(url, host, sign)), abort as never);
    }
  }
  const app = await Visitor.connect(host, { events: ['data', 'status'] });
  const data = await sent(type, t, input, (m) => fileOf(m), true);
  const job = app.submit(t.at!, data);
  const stop = (): void => {
    void job.cancel();
    app.close();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    let got: unknown;
    for await (const m of job as AsyncIterable<any>) {
      signal.throwIfAborted();
      if (m.type === 'data') {
        got = m.data;
      }
      if (m.type !== 'status') {
        continue;
      }
      if (m.stage === 'error') {
        const text = String(m.message ?? '')
          .replace(/<[^>]+>/g, '')
          .trim();
        const quota = /quota/i.test(text);
        throw new ProviderError(text || 'The Space stopped without saying why', {
          ...(quota ? { code: 'quota' } : {}),
          retryable: false,
        });
      }
      const p = m.progress_data?.[0];
      const part = p?.progress ?? (p?.length ? p.index / p.length : undefined);
      ctx.progress(
        part ?? undefined,
        m.position > 0 ? `In line, ${m.position} ahead` : (p?.desc ?? undefined),
      );
      if (m.stage === 'complete' && got !== undefined) {
        break;
      }
    }
    signal.throwIfAborted();
    const url = fileIn(got, want);
    if (!url) {
      throw new ProviderError('The Space gave no file back');
    }
    const r = await fetch(signed(url, host, sign), { signal });
    if (!r.ok) {
      throw new ProviderError(`The file could not be fetched from the Space (${r.status})`);
    }
    const b = await r.blob();
    return {
      outputs: [
        { blob: b, mimeType: b.type || { image: 'image/png', video: 'video/mp4', audio: 'audio/wav' }[want] },
      ],
    };
  } finally {
    signal.removeEventListener('abort', stop);
    app.close();
  }
}
