/**
 * Optional glue for your backend, so model and storage keys stay off the page. The same provider,
 * storage and project interfaces run here; the browser connects with `connectBackend(url)`. Built on
 * the web's Request and Response, so it fits any runtime; `toNode` adapts it to `http.createServer`.
 */
import { ProviderError } from '../core/http';
import type { Input } from '../core/schema/fields';
import { defineModelType } from '../ai/model-types';
import {
  type Job,
  type Provider,
  type ProviderHooks,
  type ProviderMap,
  Providers,
  type Result,
} from '../ai/providers';
import type { ProjectStore, Storage, StoredFile } from '../storage/storage';

export interface Caller {
  /** Jobs and projects belong to this. */
  id: string;
  [detail: string]: unknown;
}
export interface JobRecord {
  id: string;
  owner: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
  progress?: number;
  message?: string;
  result?: Result;
  error?: { message: string; code?: string };
  updatedAt: number;
}
/** Where job states live. The default is this process's memory; use your own with more than one server. */
export interface JobStore {
  get(id: string): Promise<JobRecord | null>;
  put(job: JobRecord): Promise<void>;
}
export interface HandlerOptions {
  /** The path this is mounted at, such as `/api/editor`. */
  basePath?: string;
  /** Say who is calling, or return null to refuse. Required: these routes spend money and hold people's work. */
  authorize(request: Request): Promise<Caller | null> | Caller | null;
  providers?: ProviderMap;
  /** Exports, for the editor's Export button: `(await createRenderer()).run`, or your own. */
  render?: Provider['run'];
  /** Runs on the server. `import` is only offered if you define it: fetching addresses for callers is yours to police. */
  storage?: (caller: Caller) => Pick<Storage, 'upload' | 'import' | 'remove'>;
  projects?: (caller: Caller) => ProjectStore;
  /** Ask before spending: plans, credits, rate limits. */
  allow?: (
    caller: Caller,
    request: Parameters<NonNullable<ProviderHooks['allow']>>[0],
  ) => boolean | string | Promise<boolean | string>;
  record?: (caller: Caller, event: Parameters<NonNullable<ProviderHooks['record']>>[0]) => void;
  jobs?: JobStore;
  /** Wait this long for a quick answer before switching to a job, in ms. Default 1500. */
  patience?: number;
  /** Largest request in bytes. Default 200 MB. */
  maxBytes?: number;
}
export interface Manifest {
  /** It can export. */
  render?: boolean;
  providers: Record<
    string,
    {
      id: string;
      label?: string;
      description?: string;
      inputs?: unknown;
      limits?: unknown;
      estimates?: boolean;
    }[]
  >;
  storage: { import: boolean } | null;
  projects: { list: boolean; versions: boolean; remove: boolean } | null;
}

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
const fail = (status: number, message: string, code?: string): Response =>
  json({ error: { message, ...(code ? { code } : {}) } }, status);
const memory = (): JobStore => {
  const all = new Map<string, JobRecord>();
  return {
    async get(id) {
      return all.get(id) ?? null;
    },
    async put(j) {
      all.set(j.id, j);
      for (const [id, old] of all) {
        if (Date.now() - old.updatedAt > 36e5) {
          all.delete(id);
        }
      }
    },
  };
};

export function createHandler(o: HandlerOptions): (request: Request) => Promise<Response> {
  if (typeof o.authorize !== 'function') {
    throw new TypeError('createHandler needs an authorize function');
  }
  const base = (o.basePath ?? '').replace(/\/$/, '');
  const jobs = o.jobs ?? memory();
  const running = new Map<string, Job>();
  const callers = new WeakMap<object, Caller>();
  const limit = o.maxBytes ?? 200e6;
  const providers = new Providers();
  if (o.providers) {
    providers.register(o.providers);
  }
  if (o.render) {
    defineModelType({
      id: 'render',
      label: 'Export',
      group: 'Services',
      output: 'data',
      inputs: {},
      panel: false,
    });
    providers.register('render', { id: 'render', run: o.render });
  }

  /** Files become addresses when there is storage, and text otherwise, so a result fits in JSON. */
  const pack = async (r: Result, caller: Caller): Promise<Result> => ({
    ...r,
    ...(r.outputs
      ? {
          outputs: await Promise.all(
            r.outputs.map(async ({ blob, ...x }) => {
              if (!blob) {
                return x;
              }
              const mimeType = x.mimeType ?? blob.type;
              if (o.storage) {
                const s = await o.storage(caller).upload(new File([blob], 'output', { type: mimeType }), {
                  signal: new AbortController().signal,
                  progress: () => {},
                  kind: mimeType.split('/')[0]!,
                });
                return { ...x, mimeType, uri: s.uri };
              }
              return { ...x, mimeType, base64: await base64(blob) };
            }),
          ),
        }
      : {}),
  });
  const problem = (e: unknown): { message: string; code?: string; status: number } => {
    const p = e as ProviderError;
    // Only messages meant for people leave the server. Anything else is logged here.
    if (e instanceof ProviderError || e instanceof TypeError) {
      return {
        message: p.message,
        ...(p.code ? { code: p.code } : {}),
        status: p.code === 'not_allowed' ? 403 : e instanceof TypeError ? 400 : 502,
      };
    }
    if ((e as { code?: string })?.code === 'conflict') {
      return { message: 'A newer version was saved', code: 'conflict', status: 409 };
    }
    if ((e as { code?: string })?.code === 'not_found') {
      return { message: 'Not found', code: 'not_found', status: 404 };
    }
    console.error(e);
    return { message: 'Something went wrong on the server', status: 500 };
  };

  async function run(request: Request, caller: Caller): Promise<Response> {
    const { type, provider, input } = await read(request);
    if (typeof type !== 'string' || typeof input !== 'object' || !input) {
      return fail(400, 'Send { type, provider, input }');
    }
    callers.set(input, caller);
    if (o.allow) {
      const ok = await o.allow(caller, {
        type,
        provider: provider ?? '',
        input,
        estimate: await providers.estimate(type, provider as never, input),
      });
      if (ok !== true) {
        return fail(403, typeof ok === 'string' ? ok : 'This is not available on your plan', 'not_allowed');
      }
    }
    const started = performance.now();
    const record = (job: Job): void => {
      try {
        o.record?.(caller, {
          type,
          provider: job.provider,
          status: job.status,
          cost: job.result?.cost,
          model: job.result?.model,
          seconds: (performance.now() - started) / 1000,
          ...(job.error ? { error: job.error.message } : {}),
        });
      } catch (e) {
        console.error(e);
      }
    };

    if (type === 'llm' || request.headers.get('accept') === 'text/event-stream') {
      const abort = new AbortController();
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (event: string, data: unknown): void => {
            try {
              controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
            } catch {
              /* The reader left. */
            }
          };
          let job: Job;
          try {
            job = providers.run(type, input, {
              provider,
              signal: abort.signal,
              quiet: true,
              onText: (delta) => send('text', { delta }),
            });
          } catch (e) {
            send('error', problem(e));
            controller.close();
            return;
          }
          const off = providers.onChange(() => {
            if (job.status === 'running' && job.progress !== undefined) {
              send('progress', { value: job.progress, message: job.message });
            }
          });
          job.done
            .then(async (r) => send('result', await pack(r, caller)))
            .catch((e) => send('error', problem(e)))
            .finally(() => {
              off();
              record(job);
              try {
                controller.close();
              } catch {
                /* Already closed. */
              }
            });
        },
        cancel() {
          abort.abort(new DOMException('Cancelled', 'AbortError'));
        },
      });
      return new Response(body, {
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        },
      });
    }

    const id = crypto.randomUUID();
    const job = providers.run(type, input, { provider, quiet: true });
    let saved: JobRecord = { id, owner: caller.id, status: 'running', updatedAt: Date.now() };
    let followed = false;
    let last = 0;
    running.set(id, job);
    const put = (change: Partial<JobRecord>): Promise<void> => {
      saved = { ...saved, ...change, updatedAt: Date.now() };
      return jobs.put(saved);
    };
    const off = providers.onChange(() => {
      if (followed && job.status === 'running' && Date.now() - last > 500) {
        last = Date.now();
        void put({ progress: job.progress, message: job.message });
      }
    });
    const done = job.done
      .then((r) => pack(r, caller))
      .then(
        (result) => ({ result }),
        (error) => ({ error }),
      )
      .finally(() => {
        off();
        running.delete(id);
        record(job);
      });
    const quick = await Promise.race([
      done,
      new Promise<null>((ok) => setTimeout(() => ok(null), o.patience ?? 1500)),
    ]);
    if (quick) {
      if ('result' in quick) {
        return json(quick.result);
      }
      const p = problem(quick.error);
      return fail(p.status, p.message, p.code);
    }
    followed = true;
    await put({ progress: job.progress, message: job.message });
    void done
      .then((d) =>
        put(
          'result' in d
            ? { status: 'done', progress: 1, result: d.result }
            : job.status === 'cancelled'
              ? { status: 'cancelled' }
              : { status: 'failed', error: problem(d.error) },
        ),
      )
      .catch((e) => console.error(e));
    return json(
      {
        job: {
          id,
          status: 'running',
          statusUrl: `${new URL(request.url).pathname.slice(0, -'/run'.length)}/jobs/${id}`,
        },
      },
      202,
    );
  }
  async function read(request: Request): Promise<{ type: string; provider?: string; input: Input }> {
    if (!request.headers.get('content-type')?.includes('multipart/form-data')) {
      return request.json();
    }
    const form = await request.formData();
    const body = JSON.parse(String(form.get('request')));
    const fill = (v: any): any => {
      if (Array.isArray(v)) {
        return v.map(fill);
      }
      if (!v || typeof v !== 'object') {
        return v;
      }
      const part = typeof v.uri === 'string' && v.uri.startsWith('file:') ? form.get(v.uri.slice(5)) : null;
      if (part && typeof part !== 'string') {
        return { ...v, blob: part, name: v.name ?? (part as File).name };
      }
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    };
    return { ...body, input: fill(body.input) };
  }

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
      if (Number(request.headers.get('content-length') ?? 0) > limit) {
        return fail(413, 'That file is too large');
      }
      const [area, id, extra, more] = pathname
        .slice(base.length + 1)
        .split('/')
        .map(decodeURIComponent);
      if (area === 'manifest' && method === 'GET') {
        const p = o.projects?.(caller);
        const manifest: Manifest = {
          ...(o.render ? { render: true } : {}),
          providers: Object.fromEntries(
            providers
              .types()
              .filter((t) => t.id !== 'render')
              .map((t) => [
                t.id,
                providers
                  .list(t.id)
                  .filter((x) => x.run || x.endpoint)
                  .map(({ id, label, description, inputs, limits, estimate }) => ({
                    id,
                    label,
                    description,
                    inputs,
                    limits,
                    estimates: !!estimate,
                  })),
              ]),
          ),
          storage: o.storage ? { import: !!o.storage(caller).import } : null,
          projects: p
            ? { list: !!p.list, versions: !!p.versions && !!p.loadVersion, remove: !!p.remove }
            : null,
        };
        return json(manifest);
      }
      if (area === 'run' && method === 'POST') {
        return await run(request, caller);
      }
      if (area === 'estimate' && method === 'POST') {
        const { type, provider, input } = await read(request);
        return json({ cost: await providers.estimate(type, provider!, input) });
      }
      if (area === 'jobs' && id) {
        const job = await jobs.get(id);
        if (!job || job.owner !== caller.id) {
          return fail(404, 'Not found');
        }
        if (method === 'DELETE') {
          running.get(id)?.cancel();
          return new Response(null, { status: 204 });
        }
        const { owner: _, ...rest } = job;
        return json({ job: rest });
      }
      if (area === 'storage' && o.storage) {
        const s = o.storage(caller);
        if (method === 'DELETE' && s.remove) {
          await s.remove((await request.json()).uri);
          return new Response(null, { status: 204 });
        }
        if (method === 'POST' && request.headers.get('content-type')?.includes('json')) {
          const { import: uri } = await request.json();
          if (!s.import || typeof uri !== 'string') {
            return fail(400, 'Importing by address is not available');
          }
          return json(await s.import(uri, { signal: request.signal }));
        }
        if (method === 'POST') {
          const form = await request.formData();
          const file = form.get('file');
          if (!file || typeof file === 'string') {
            return fail(400, 'Send a file');
          }
          return json(
            (await s.upload(file, {
              signal: request.signal,
              progress: () => {},
              kind: String(form.get('kind') ?? file.type.split('/')[0]),
            })) satisfies StoredFile,
          );
        }
      }
      if (area === 'projects' && o.projects) {
        const p = o.projects(caller);
        if (!id) {
          if (method === 'GET' && p.list) {
            return json(await p.list());
          }
          if (method === 'POST') {
            const { id: _, ...body } = await request.json();
            return json(await p.save(body), 201);
          }
        } else if (extra === 'versions') {
          if (more && p.loadVersion) {
            return json(await p.loadVersion(id, more));
          }
          if (!more && p.versions) {
            return json(await p.versions(id));
          }
        } else if (method === 'GET') {
          return json(await p.load(id));
        } else if (method === 'PUT') {
          return json(await p.save({ ...(await request.json()), id }));
        } else if (method === 'DELETE' && p.remove) {
          await p.remove(id);
          return new Response(null, { status: 204 });
        }
      }
      return fail(404, 'Not found');
    } catch (e) {
      const p = problem(e);
      return fail(p.status, p.message, p.code);
    }
  };
}
async function base64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) {
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  }
  return btoa(s);
}

interface NodeRequest extends AsyncIterable<Uint8Array> {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: string, fn: () => void): unknown;
}
interface NodeResponse {
  writeHead(status: number, headers: Record<string, string>): unknown;
  write(chunk: Uint8Array): boolean;
  end(): unknown;
  once(event: string, fn: () => void): unknown;
  on(event: string, fn: () => void): unknown;
}
/** For `http.createServer(toNode(handler))`, Express and the like. */
export function toNode(
  handler: (request: Request) => Promise<Response>,
): (req: any, res: any) => Promise<void> {
  return async (req: NodeRequest, res: NodeResponse) => {
    const abort = new AbortController();
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) {
        headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      }
    }
    res.on('close', () => abort.abort(new DOMException('The caller left', 'AbortError')));
    const it = req[Symbol.asyncIterator]();
    const body = ['GET', 'HEAD'].includes(req.method ?? 'GET')
      ? undefined
      : new ReadableStream<Uint8Array>({
          async pull(c) {
            const { done, value } = await it.next();
            if (done) {
              c.close();
            } else {
              c.enqueue(new Uint8Array(value));
            }
          },
        });
    const r = await handler(
      new Request(
        new URL(
          (req as { originalUrl?: string }).originalUrl ?? req.url ?? '/',
          `http://${headers.get('host') ?? 'localhost'}`,
        ),
        {
          method: req.method,
          headers,
          body,
          signal: abort.signal,
          ...(body ? { duplex: 'half' } : {}),
        } as RequestInit,
      ),
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    if (r.body) {
      const reader = r.body.getReader();
      abort.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}));
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || abort.signal.aborted) {
            break;
          }
          if (!res.write(value)) {
            await new Promise<void>((ok) => {
              res.once('drain', ok);
              res.once('close', ok);
            });
          }
        }
      } catch {
        /* The caller left. */
      }
    }
    res.end();
  };
}
