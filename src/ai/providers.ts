/** Providers the host plugged in, and the jobs they run. Nothing in here knows a vendor. */
import type { z } from 'zod';
import { callEndpoint } from './endpoint';
import { type HeadersSource, pause, ProviderError } from '../core/http';
import { checkInput, type Input, type InputSchema, mediaIn } from '../core/schema/fields';
import type { Takes } from './registry/model-inputs';
import { modelType, type ModelType } from './model-types';
import { type Converted, fromZod, isZod, type ZodInputs } from '../core/schema/zod';

type Unsubscribe = () => void;
export interface Cost {
  amount: number;
  /** `USD`, or your own unit such as `credits`. */
  unit: string;
}
export interface Output {
  /** One of these three. */
  uri?: string;
  blob?: Blob;
  base64?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  duration?: number;
  label?: string;
}
export interface Word {
  text: string;
  start: number;
  end: number;
  speaker?: string;
}
export interface Result {
  outputs?: Output[];
  text?: string;
  /** Anything else, such as `{ words: Word[], language }` from speech to text. */
  data?: any;
  toolCalls?: { id: string; name: string; input: Record<string, unknown> }[];
  cost?: Cost;
  /** What actually ran, for the record. */
  model?: string;
}
export interface RunContext {
  signal: AbortSignal;
  /** 0 to 1 when known, with an optional short message. */
  progress(value?: number, message?: string): void;
  /** Streamed text, for language models. */
  text?(delta: string): void;
  /** Keep something that lets the job be picked up again after a reload. It comes back as `resume`. */
  remember?(state: Record<string, unknown>): void;
  resume?: Record<string, unknown>;
  type: string;
  provider: string;
}
/** A voice a model can use. `preview` is a sound to play before choosing. */
export interface VoiceOption {
  id: string;
  name: string;
  about?: string;
  language?: string;
  gender?: string;
  preview?: string;
}
export interface Provider {
  id: string;
  label?: string;
  description?: string;
  /** What it asks for: plain fields or a Zod object. Leave out to use the type's usual questions. */
  inputs?: InputSchema | ZodInputs;
  /** What `inputs` was made from, and who said so. For showing how far the form can be relied on. */
  takes?: Takes;
  /** Your code. */
  run?(input: any, context: RunContext): Promise<Result> | Result;
  /** Or an address that speaks the endpoint protocol. */
  endpoint?: string;
  headers?: HeadersSource;
  /** Live conversation only: open a session. */
  connect?(o: RealtimeOptions): Promise<RealtimeSession>;
  /** Speech: the voices it has. */
  voices?: VoiceOption[] | (() => Promise<VoiceOption[]>);
  /** Speech: it can copy a voice from a recording, which arrives as `input.sample`. */
  clones?: boolean;
  /** Something to download before the first run. People are asked first; null when it is there. */
  setup?: () => Promise<{ bytes: number; about?: string } | null>;
  /** Get everything in place before the first run, such as a model that runs in the page. Called by `providers.warm`. */
  warm?(context: Pick<RunContext, 'signal' | 'progress'>): Promise<void>;
  /** Runs on the person's own computer. */
  local?: boolean;
  /** Costs whoever connected it money each time, so it is never used unasked. */
  metered?: boolean;
  estimate?(input: any): Cost | null | Promise<Cost | null>;
  /** Limits the editor respects before calling. */
  limits?: { maxDuration?: number; maxBytes?: number; mimeTypes?: string[] };
  /** Jobs at once (4), extra tries after a passing failure (2), and longest run in seconds. */
  concurrency?: number;
  retries?: number;
  timeout?: number;
}
/** A provider as the editor holds it: always plain fields, with Zod's own check alongside when there was one. */
export interface Connected extends Provider {
  inputs?: InputSchema;
  parse?: Converted['parse'];
}
export function connect(p: Provider): Connected {
  // The original stays the prototype, so methods and getters on it keep working.
  return isZod(p.inputs)
    ? Object.assign(Object.create(p) as Connected, fromZod(p.inputs, `The inputs of "${p.id}"`))
    : (p as Connected);
}
/** Ties `run` to a Zod schema, so its input is typed. */
export function defineProvider<S extends ZodInputs>(
  p: Omit<Provider, 'inputs' | 'run' | 'estimate'> & {
    inputs: S;
    run?(input: z.output<S>, context: RunContext): Promise<Result> | Result;
    /** Asked while the form is still being filled in. */
    estimate?(input: Partial<z.input<S>>): Cost | null | Promise<Cost | null>;
  },
): Provider {
  return p as Provider;
}
export interface RealtimeOptions {
  /** The person's microphone. */
  microphone: MediaStream;
  system: string;
  tools: { name: string; description: string; parameters: Record<string, unknown> }[];
  run(tool: string, input: Record<string, unknown>): Promise<string>;
  onText(role: 'user' | 'assistant', text: string, done: boolean): void;
  onState(state: 'listening' | 'thinking' | 'speaking'): void;
  onClose(error?: Error): void;
  signal: AbortSignal;
}
export interface RealtimeSession {
  close(): void;
}
export type ProviderMap = Record<string, Provider | Provider[]>;

export type JobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
export interface Job {
  readonly id: string;
  readonly type: string;
  readonly provider: string;
  readonly label: string;
  readonly input: Input;
  readonly createdAt: number;
  status: JobStatus;
  progress?: number;
  message?: string;
  result?: Result;
  error?: Error;
  /** For picking up after a reload. */
  resume?: Record<string, unknown>;
  /** Resolves with the result, or rejects. */
  done: Promise<Result>;
  cancel(): void;
  /** Runs the same request again, as a new job. */
  retry(): Job;
}
export interface RunOptions {
  provider?: string;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  resume?: Record<string, unknown>;
  label?: string;
  /** Keep it out of the job list. */
  quiet?: boolean;
}
export interface UsageRequest {
  type: string;
  provider: string;
  input: Input;
  estimate: Cost | null;
}
export interface ProviderHooks {
  /** Last changes to a request, after it was checked and before it runs. */
  prepare?: (type: string, provider: Connected, input: any) => Promise<any>;
  /** Runs providers that have neither `run` nor `endpoint`: your own queue. */
  runner?: (
    request: { type: string; provider: string; input: Input },
    context: RunContext,
  ) => Promise<Result>;
  /** Asked before each job. Return false or a reason to refuse. */
  allow?: (request: UsageRequest) => boolean | string | Promise<boolean | string>;
  /** Told about each job as it ends. */
  record?: (event: {
    type: string;
    provider: string;
    status: JobStatus;
    cost?: Cost;
    model?: string;
    seconds: number;
    error?: string;
  }) => void;
  /** Added to every endpoint call, for example your session token. */
  headers?: HeadersSource;
}

export class Providers {
  readonly jobs: Job[] = [];
  private map = new Map<string, Connected[]>();
  private listeners = new Set<() => void>();
  private active = new Map<string, number>();
  private waiting: (() => void)[] = [];
  private serial = 0;
  hooks: ProviderHooks = {};

  /** Add providers at any time. The same type and id replaces the earlier one. Returns a function that removes them. */
  register(type: string | ProviderMap, provider?: Provider | Provider[]): Unsubscribe {
    if (typeof type !== 'string') {
      const off = Object.entries(type).map(([t, p]) => this.register(t, p));
      return () => off.forEach((f) => f());
    }
    const given = [provider!].flat();
    for (const p of given) {
      if (!p?.id || (p.run && p.endpoint)) {
        throw new TypeError(
          !p?.id ? `A ${type} provider needs an id` : `"${p.id}" has both run and endpoint; give one`,
        );
      }
    }
    const added = given.map(connect);
    this.map.set(type, [
      ...(this.map.get(type) ?? []).filter((p) => !added.some((a) => a.id === p.id)),
      ...added,
    ]);
    this.emit();
    return () => {
      this.map.set(
        type,
        (this.map.get(type) ?? []).filter((p) => !added.includes(p)),
      );
      this.emit();
    };
  }

  private first = new Map<string, string>();
  /** The one that is used when nobody says which. Null goes back to the order they were added in. */
  prefer(type: string, id: string | null): void {
    if (id === null) {
      this.first.delete(type);
    } else {
      this.first.set(type, id);
    }
    this.emit();
  }

  /** The preferred one first. */
  list(type: string): Connected[] {
    const l = this.map.get(type) ?? [];
    const id = this.first.get(type);
    const top = id === undefined ? undefined : l.find((p) => p.id === id);
    return top ? [top, ...l.filter((p) => p !== top)] : [...l];
  }

  has(type: string): boolean {
    return !!this.map.get(type)?.length;
  }

  /** Set by the host's `auth.can`. */
  allowed: (type: string) => boolean = () => true;
  /** Every type with at least one provider. */
  types(): ModelType[] {
    return [...this.map].filter(([, p]) => p.length).map(([t]) => modelType(t));
  }

  get(type: string, id?: string): Connected {
    const all = this.list(type);
    const p = id === undefined ? all[0] : all.find((x) => x.id === id);
    if (!p) {
      throw new TypeError(
        all.length
          ? `There is no ${type} provider called "${id}"`
          : `Nothing is connected for ${modelType(type).label.toLowerCase()}`,
      );
    }
    return p;
  }

  inputs(type: string, id?: string): InputSchema {
    return this.get(type, id).inputs ?? modelType(type).inputs;
  }

  async estimate(type: string, id: string, input: Input): Promise<Cost | null> {
    try {
      return (await this.get(type, id).estimate?.(input)) ?? null;
    } catch {
      return null;
    }
  }

  onChange(fn: () => void): Unsubscribe {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of [...this.listeners]) {
      fn();
    }
  }

  private warming = new Map<string, { progress?: number; message?: string }>();
  /** How far a provider is with getting ready, or null when it isn't busy with that. */
  warmth(type: string, id: string): { progress?: number; message?: string } | null {
    return this.warming.get(`${type}/${id}`) ?? null;
  }

  /** Gets providers ready before they are used. Resolves when they are; those that have nothing to prepare are skipped. */
  async warm(type: string, o: { provider?: string; signal?: AbortSignal } = {}): Promise<void> {
    if (!this.allowed(type)) {
      return;
    }
    const signal = o.signal ?? new AbortController().signal;
    for (const p of this.list(type).filter(
      (x) => x.warm && (o.provider === undefined || x.id === o.provider),
    )) {
      const key = `${type}/${p.id}`;
      let told = 0;
      if (this.warming.has(key)) {
        continue;
      }
      this.warming.set(key, {});
      this.emit();
      try {
        await p.warm!({
          signal,
          progress: (progress, message) => {
            this.warming.set(key, {
              ...(progress === undefined ? {} : { progress }),
              ...(message === undefined ? {} : { message }),
            });
            if (performance.now() - told > 250) {
              told = performance.now();
              this.emit();
            }
          },
        });
      } finally {
        this.warming.delete(key);
        this.emit();
      }
    }
  }

  /** Start a job. Problems with the request throw at once; everything later arrives through the job. */
  run(type: string, input: Input = {}, o: RunOptions = {}): Job {
    if (!this.allowed(type)) {
      throw new ProviderError(`You don’t have access to ${modelType(type).label.toLowerCase()}`, {
        code: 'not_allowed',
      });
    }
    const provider = this.get(type, o.provider);
    const checked = type === 'llm' ? input : checkInput(this.inputs(type, provider.id), input);
    const ready = provider.parse && type !== 'llm' ? provider.parse(checked) : checked;
    const abort = new AbortController();
    const outer = (): void => abort.abort(o.signal!.reason);
    if (o.signal?.aborted) {
      outer();
    } else {
      o.signal?.addEventListener('abort', outer, { once: true });
    }
    const job: Job = {
      id: `job-${++this.serial}`,
      type,
      provider: provider.id,
      label: o.label ?? modelType(type).label,
      input: checked,
      createdAt: Date.now(),
      status: 'waiting',
      done: undefined as never,
      ...(o.resume ? { resume: o.resume } : {}),
      cancel: () => abort.abort(new DOMException('Cancelled', 'AbortError')),
      retry: () => this.run(type, input, { ...o, signal: undefined, resume: undefined }),
    };
    if (!o.quiet) {
      this.jobs.unshift(job);
      while (this.jobs.length > 100) {
        this.jobs.pop();
      }
    }
    job.done = this.execute(job, provider, ready, abort, o).finally(() =>
      o.signal?.removeEventListener('abort', outer),
    );
    job.done.catch(() => {});
    this.emit();
    return job;
  }

  clear(): void {
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      if (!['waiting', 'running'].includes(this.jobs[i]!.status)) {
        this.jobs.splice(i, 1);
      }
    }
    this.emit();
  }

  private async slot(key: string, limit: number, signal: AbortSignal): Promise<() => void> {
    while ((this.active.get(key) ?? 0) >= limit) {
      await new Promise<void>((ok, no) => {
        const stop = (): void => no(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        this.waiting.push(() => {
          signal.removeEventListener('abort', stop);
          ok();
        });
      });
    }
    signal.throwIfAborted();
    this.active.set(key, (this.active.get(key) ?? 0) + 1);
    return () => {
      this.active.set(key, this.active.get(key)! - 1);
      const w = this.waiting;
      this.waiting = [];
      for (const f of w) {
        f();
      }
    };
  }

  private async execute(
    job: Job,
    p: Connected,
    input: Input,
    abort: AbortController,
    o: RunOptions,
  ): Promise<Result> {
    const { signal } = abort;
    const started = performance.now();
    let release: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await limits(p, job.input);
      if (this.hooks.allow && !o.resume) {
        const ok = await this.hooks.allow({
          type: job.type,
          provider: p.id,
          input: job.input,
          estimate: await this.estimate(job.type, p.id, job.input),
        });
        if (ok !== true) {
          throw new ProviderError(typeof ok === 'string' ? ok : 'This is not available on your plan', {
            code: 'not_allowed',
          });
        }
      }
      release = await this.slot(`${job.type}/${p.id}`, p.concurrency ?? 4, signal);
      if (p.timeout) {
        timer = setTimeout(
          () =>
            abort.abort(new ProviderError(`It took longer than ${p.timeout} seconds`, { code: 'timeout' })),
          p.timeout * 1000,
        );
      }
      job.status = 'running';
      this.emit();
      const context: RunContext = {
        signal,
        type: job.type,
        provider: p.id,
        ...(o.resume ? { resume: o.resume } : {}),
        text: o.onText,
        remember: (s) => {
          job.resume = s;
          this.emit();
        },
        progress: (value, message) => {
          if (job.status !== 'running') {
            return;
          }
          job.progress = value === undefined ? job.progress : Math.min(1, Math.max(0, value));
          if (message !== undefined) {
            job.message = message;
          }
          this.emit();
        },
      };
      const result = await this.attempt(
        p,
        job,
        this.hooks.prepare ? await this.hooks.prepare(job.type, p, input) : input,
        context,
        p.retries ?? 2,
      );
      signal.throwIfAborted();
      job.result = result;
      job.status = 'done';
      job.progress = 1;
      return result;
    } catch (e) {
      const error = signal.aborted ? (signal.reason as Error) : (e as Error);
      job.error = error;
      job.status = signal.aborted && error.name === 'AbortError' ? 'cancelled' : 'failed';
      throw error;
    } finally {
      clearTimeout(timer);
      release?.();
      try {
        this.hooks.record?.({
          type: job.type,
          provider: p.id,
          status: job.status,
          cost: job.result?.cost,
          model: job.result?.model,
          seconds: (performance.now() - started) / 1000,
          ...(job.error ? { error: job.error.message } : {}),
        });
      } catch (e) {
        console.error('The usage hook failed', e);
      }
      this.emit();
    }
  }

  private async attempt(
    p: Provider,
    job: Job,
    input: Input,
    context: RunContext,
    left: number,
  ): Promise<Result> {
    for (let n = 0; ; n++) {
      try {
        const work = p.run
          ? Promise.resolve(p.run(input, context))
          : p.endpoint
            ? callEndpoint(
                {
                  endpoint: p.endpoint,
                  headers: async () => ({
                    ...(typeof this.hooks.headers === 'function'
                      ? await this.hooks.headers()
                      : this.hooks.headers),
                    ...(typeof p.headers === 'function' ? await p.headers() : p.headers),
                  }),
                },
                { type: job.type, provider: p.id, input },
                context,
                context.resume as { statusUrl: string } | undefined,
              )
            : this.hooks.runner
              ? this.hooks.runner({ type: job.type, provider: p.id, input }, context)
              : Promise.reject(new ProviderError(`"${p.id}" has nothing to run: give it run or endpoint`));
        // Cancelling has to work even if the provider ignores the signal.
        const result = await Promise.race([
          work,
          new Promise<never>((_, no) =>
            context.signal.addEventListener('abort', () => no(context.signal.reason), { once: true }),
          ),
        ]);
        if (!result || typeof result !== 'object') {
          throw new ProviderError(`"${p.id}" returned nothing`);
        }
        return result;
      } catch (e) {
        if (context.signal.aborted || !(e as ProviderError).retryable || n >= left) {
          throw e;
        }
        context.progress(undefined, 'Trying again');
        await pause(
          (e as ProviderError).retryAfter ?? 1000 * 2 ** n * (0.75 + Math.random() / 2),
          context.signal,
        );
      }
    }
  }
}
async function limits(p: Provider, input: Input): Promise<void> {
  const l = p.limits;
  if (!l) {
    return;
  }
  for (const m of mediaIn(input)) {
    const length = m.end !== undefined ? m.end - (m.start ?? 0) : m.duration;
    if (l.maxDuration && length && length > l.maxDuration + 0.01) {
      throw new ProviderError(
        `This model takes up to ${l.maxDuration} seconds; the clip is ${Math.round(length * 10) / 10}`,
      );
    }
    if (l.mimeTypes && m.mimeType && !l.mimeTypes.includes(m.mimeType)) {
      throw new ProviderError(`This model doesn't take ${m.mimeType}`);
    }
    if (l.maxBytes) {
      const size = m.blob?.size ?? (/^blob:/.test(m.uri) ? (await (await fetch(m.uri)).blob()).size : 0);
      if (size > l.maxBytes) {
        throw new ProviderError(`This model takes files up to ${Math.round(l.maxBytes / 1e6)} MB`);
      }
    }
  }
}
