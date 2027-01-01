/**
 * One small protocol for every endpoint, so a provider can be a URL.
 *
 * Request: POST JSON `{ type, provider, input }`. If the input holds files that only exist in this
 * browser, it is multipart instead: a `request` part with that JSON, and one part per file, which the
 * JSON refers to as `{ uri: "file:<part>" }`.
 *
 * Response, any of:
 * - 200 JSON: a result, `{ outputs?, text?, data?, cost?, model? }`
 * - 200 with media: that file is the result
 * - 202 JSON: `{ job: { statusUrl, status?, progress?, message? } }`, polled until `status` is `done` (with `result`) or `failed` (with `error`)
 * - an event stream: `progress` `{ value, message }`, `text` `{ delta }`, then `result` or `error`
 */
import { type Input, isMedia, type MediaRef } from '../core/schema/fields';
import { type Endpoint, events, headersOf, pause, ProviderError, request } from '../core/http';
import type { Result, RunContext } from './providers';

const local = (uri: string): boolean => /^(blob|data):/.test(uri);
/** JSON when it can be, multipart when there are bytes to carry. */
export async function encode(
  body: { input: Input } & Record<string, unknown>,
): Promise<{ body: BodyInit; headers: Record<string, string> }> {
  const files: [string, Blob, string][] = [];
  const pack = async (v: unknown): Promise<unknown> => {
    if (isMedia(v)) {
      const { blob, ...rest } = v as MediaRef;
      if (!blob && !local(v.uri)) {
        return rest;
      }
      const bytes = blob ?? (await (await fetch(v.uri)).blob());
      const part = `file${files.length}`;
      files.push([part, bytes, v.name ?? part]);
      return { ...rest, mimeType: v.mimeType ?? bytes.type, uri: `file:${part}` };
    }
    if (Array.isArray(v)) {
      return Promise.all(v.map(pack));
    }
    return v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype
      ? Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await pack(x)])))
      : v;
  };
  const json = JSON.stringify({ ...body, input: await pack(body.input) });
  if (!files.length) {
    return { body: json, headers: { 'content-type': 'application/json' } };
  }
  const form = new FormData();
  form.set('request', json);
  for (const [part, blob, name] of files) {
    form.set(part, blob, name);
  }
  return { body: form, headers: {} };
}
async function follow(statusUrl: string, base: string, at: Endpoint, ctx: RunContext): Promise<Result> {
  const url = new URL(statusUrl, new URL(base, globalThis.location?.href)).href;
  // The address may be another origin's, so your headers go only to your own endpoint's origin.
  const own = new URL(url).origin === new URL(base, globalThis.location?.href).origin;
  ctx.remember?.({ statusUrl: url });
  const cancel = (): void => {
    void (async () =>
      fetch(url, {
        method: 'DELETE',
        headers: own ? await headersOf(at.headers) : {},
        keepalive: true,
      }))().catch(() => {});
  };
  ctx.signal.addEventListener('abort', cancel, { once: true });
  try {
    for (let delay = 800, misses = 0; ; delay = Math.min(5000, delay * 1.25)) {
      await pause(delay, ctx.signal);
      let r: Response;
      try {
        r = await request(url, { headers: own ? await headersOf(at.headers) : {}, signal: ctx.signal });
        misses = 0;
      } catch (e) {
        if (e instanceof ProviderError && e.retryable && ++misses < 5) {
          continue;
        }
        throw e;
      }
      if (!r.headers.get('content-type')?.includes('json')) {
        return { outputs: [{ blob: await r.blob() }] };
      }
      const raw = await r.json();
      const job = raw.job ?? raw;
      if (job.progress !== undefined || job.message) {
        ctx.progress(job.progress, job.message);
      }
      if (job.status === 'done') {
        return job.result ?? {};
      }
      if (job.status === 'failed') {
        throw new ProviderError(job.error?.message ?? job.error ?? 'The service could not finish', {
          code: job.error?.code,
          retryable: !!job.error?.retryable,
        });
      }
      if (job.status === 'cancelled') {
        throw new DOMException('Cancelled by the service', 'AbortError');
      }
    }
  } finally {
    ctx.signal.removeEventListener('abort', cancel);
  }
}
export async function callEndpoint(
  at: Endpoint,
  body: { input: Input } & Record<string, unknown>,
  ctx: RunContext,
  resume?: { statusUrl: string },
): Promise<Result> {
  if (resume) {
    return follow(resume.statusUrl, at.endpoint, at, ctx);
  }
  const packed = await encode(body);
  const r = await request(at.endpoint, {
    method: 'POST',
    body: packed.body,
    signal: ctx.signal,
    headers: {
      accept: 'application/json, text/event-stream;q=0.9, */*;q=0.5',
      ...packed.headers,
      ...(await headersOf(at.headers)),
    },
  });
  const type = r.headers.get('content-type') ?? '';
  if (type.includes('text/event-stream') && r.body) {
    for await (const [event, data] of events(r.body)) {
      if (event === 'progress') {
        ctx.progress(data.value, data.message);
      } else if (event === 'text') {
        ctx.text?.(data.delta);
      } else if (event === 'result') {
        return data;
      } else if (event === 'error') {
        throw new ProviderError(data.message ?? 'The service could not finish', {
          code: data.code,
          retryable: !!data.retryable,
        });
      }
    }
    throw new ProviderError('The service stopped before it finished', { retryable: true });
  }
  if (!type.includes('json')) {
    return { outputs: [{ blob: await r.blob() }] };
  }
  const data = await r.json();
  if (r.status === 202 || data.job?.statusUrl) {
    if (!data.job?.statusUrl) {
      throw new ProviderError('The service started a job but gave no address to follow it');
    }
    return follow(data.job.statusUrl, at.endpoint, at, ctx);
  }
  return data;
}
