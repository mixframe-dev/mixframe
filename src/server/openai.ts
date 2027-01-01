/** Your key stays here. The page talks to this in the same shape, and may only use the models you name. */
import { failure, ProviderError } from '../core/http';
import {
  addressOf,
  jobsAt,
  listed,
  type OpenAIOptions,
  PATHS,
  type Service,
  type ServiceModel,
} from '../ai/services/openai';
import type { Caller } from './server';

export interface Upstream {
  /** Such as `https://api.example.com/v1`. */
  baseURL: string;
  apiKey?: string;
  headers?: Record<string, string>;
  models: NonNullable<OpenAIOptions['models']>;
}
export interface ProxyOptions {
  /** The path this is mounted at, such as `/api/ai`. */
  basePath?: string;
  /** Say who is calling, or return null to refuse. Required: these routes spend your money. */
  authorize(request: Request): Promise<Caller | null> | Caller | null;
  /** One service, or several from different companies. */
  upstream: Upstream | Upstream[];
  /** Ask before spending: plans, credits, rate limits. */
  allow?: (
    caller: Caller,
    request: { service: Service; model: string },
  ) => boolean | string | Promise<boolean | string>;
  record?: (
    caller: Caller,
    event: { service: Service; model: string; status: number; seconds: number },
  ) => void;
  /** Largest request in bytes. Default 100 MB. */
  maxBytes?: number;
}
interface Offer extends ServiceModel {
  service: Service;
  at: number;
  route: string;
}

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
const fail = (status: number, message: string, code?: string): Response =>
  json({ error: { message, ...(code ? { code } : {}) } }, status);

export function openaiProxy(o: ProxyOptions): (request: Request) => Promise<Response> {
  if (typeof o.authorize !== 'function') {
    throw new TypeError('openaiProxy needs an authorize function');
  }
  const base = (o.basePath ?? '').replace(/\/$/, '');
  const ups = [o.upstream].flat();
  const limit = o.maxBytes ?? 100e6;
  const offers: Offer[] = ups.flatMap((u, at) =>
    (Object.keys(u.models) as Service[]).flatMap((service) =>
      listed(u.models[service]).map((m) => ({ ...m, service, at, route: PATHS[service] })),
    ),
  );
  const headersTo = (u: Upstream): Record<string, string> => ({
    ...(u.apiKey ? { authorization: `Bearer ${u.apiKey}` } : {}),
    ...u.headers,
  });
  // A job's name says whose it is, so nobody can follow another person's.
  let secret: Promise<CryptoKey> | undefined;
  const key = (): Promise<CryptoKey> =>
    (secret ??= crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(`nle:${ups.map((u) => u.apiKey ?? u.baseURL).join()}`),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    ));
  const stamp = async (id: string, caller: Caller): Promise<string> =>
    [
      ...new Uint8Array(
        await crypto.subtle.sign('HMAC', await key(), new TextEncoder().encode(`${caller.id}\n${id}`)),
      ),
    ]
      .slice(0, 16)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  const ours = async (offer: number, id: string, caller: Caller): Promise<string> => {
    const name = `${offer}.${id}`;
    return `${name}.${await stamp(name, caller)}`;
  };
  const theirs = async (name: string, caller: Caller): Promise<{ offer: Offer; id: string } | null> => {
    const m = /^((\d+)\.(.+))\.([0-9a-f]{32})$/.exec(name);
    if (!m || (await stamp(m[1]!, caller)) !== m[4]) {
      return null;
    }
    const offer = offers[Number(m[2])];
    return offer ? { offer, id: m[3]! } : null;
  };
  /** Only what describes the answer comes through. */
  const pass = async (r: Response, rename?: (d: any) => Promise<any>): Promise<Response> => {
    if (!r.ok) {
      const e = await failure(r);
      return fail(
        r.status === 401 || r.status === 403 ? 502 : r.status,
        r.status === 401 || r.status === 403 ? 'The service refused the server’s key' : e.message,
        e.code,
      );
    }
    const type = r.headers.get('content-type') ?? 'application/octet-stream';
    const headers = {
      'content-type': type,
      'cache-control': 'no-store',
      ...(type.includes('event-stream') ? { 'x-accel-buffering': 'no' } : {}),
    };
    if (rename && type.includes('json')) {
      return json(await rename(await r.json()), r.status);
    }
    return new Response(r.body, { status: r.status, headers });
  };

  return async (request) => {
    try {
      const { pathname } = new URL(request.url);
      const { method } = request;
      if (!pathname.startsWith(`${base}/`)) {
        return fail(404, 'Not found');
      }
      const caller = await o.authorize(request);
      if (!caller) {
        return fail(401, 'Sign in first');
      }
      const path = pathname.slice(base.length);
      if (path === '/models' && method === 'GET') {
        return json({
          object: 'list',
          data: offers.map(({ model, at: _, route: _r, path: _p, params: _q, voices, ...rest }) => ({
            id: model,
            object: 'model',
            ...rest,
            ...(voices && voices !== 'list' ? { voices } : voices ? { voices } : {}),
          })),
        });
      }
      if (path === '/audio/voices') {
        const at = offers.find(
          (x) => x.service === 'speech' && (method === 'GET' ? x.voices === 'list' : x.clone === 'voices'),
        );
        if (!at || !['GET', 'POST'].includes(method)) {
          return fail(404, 'Not found');
        }
        const u = ups[at.at]!;
        return pass(
          await fetch(addressOf(u.baseURL, path), {
            method,
            headers: headersTo(u),
            signal: request.signal,
            ...(method === 'POST' ? { body: await sized(request, limit).then((r) => r.formData()) } : {}),
          }),
        );
      }
      if (method === 'POST') {
        const here = offers.filter((x) => x.route === path);
        if (!here.length) {
          return fail(404, 'Not found');
        }
        const got = await sized(request, limit);
        const form = request.headers.get('content-type')?.includes('multipart/form-data')
          ? await got.formData()
          : null;
        const body = form ? null : ((await got.json()) as Record<string, unknown>);
        const model = String((form ? form.get('model') : body!.model) ?? here[0]!.model);
        const offer = here.find((x) => x.model === model);
        if (!offer) {
          return fail(403, `“${model}” isn’t available`, 'not_allowed');
        }
        const ok = (await o.allow?.(caller, { service: offer.service, model })) ?? true;
        if (ok !== true) {
          return fail(403, typeof ok === 'string' ? ok : 'This is not available on your plan', 'not_allowed');
        }
        for (const [k, v] of Object.entries(offer.params ?? {})) {
          if (form) {
            form.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
          } else {
            body![k] = v;
          }
        }
        const u = ups[offer.at]!;
        const started = performance.now();
        const r = await fetch(addressOf(u.baseURL, offer.path ?? offer.route), {
          method,
          signal: request.signal,
          headers: { ...headersTo(u), ...(form ? {} : { 'content-type': 'application/json' }) },
          body: form ?? JSON.stringify(body),
        });
        try {
          o.record?.(caller, {
            service: offer.service,
            model,
            status: r.status,
            seconds: (performance.now() - started) / 1000,
          });
        } catch (e) {
          console.error(e);
        }
        return await pass(r, async (d) =>
          d?.id && d.status && /^(video|music|sound)/.test(offer.service)
            ? { ...d, id: await ours(offers.indexOf(offer), String(d.id), caller) }
            : d,
        );
      }
      const content = path.endsWith('/content') ? '/content' : '';
      const m = /^(\/.+)\/([^/]+)$/.exec(path.slice(0, path.length - content.length));
      if (m && (method === 'GET' || (method === 'DELETE' && !content))) {
        const job = await theirs(decodeURIComponent(m[2]!), caller);
        if (!job || jobsAt(job.offer.route) !== m[1]) {
          return fail(404, 'Not found');
        }
        const u = ups[job.offer.at]!;
        return await pass(
          await fetch(
            `${addressOf(u.baseURL, jobsAt(job.offer.path ?? job.offer.route))}/${encodeURIComponent(job.id)}${content}`,
            { method, headers: headersTo(u), signal: request.signal },
          ),
          async (d) => (d?.id ? { ...d, id: decodeURIComponent(m[2]!) } : d),
        );
      }
      return fail(404, 'Not found');
    } catch (e) {
      if (e instanceof ProviderError) {
        return fail(e.status ?? 502, e.message, e.code);
      }
      if (e instanceof SyntaxError || (e instanceof TypeError && /form|JSON/i.test(e.message))) {
        return fail(400, 'The request can’t be read');
      }
      console.error(e);
      return fail(502, 'The service could not be reached');
    }
  };
}
/** Reads no further than allowed, whatever the headers claim. */
async function sized(request: Request, limit: number): Promise<Response> {
  const parts: Uint8Array[] = [];
  const reader = request.body?.getReader();
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if ((size += value.length) > limit) {
        void reader.cancel();
        throw new ProviderError('That file is too large', { status: 413 });
      }
      parts.push(value);
    }
  }
  return new Response(new Blob(parts as BlobPart[]), {
    headers: { 'content-type': request.headers.get('content-type') ?? 'application/json' },
  });
}
