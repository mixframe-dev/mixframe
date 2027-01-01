/**
 * One place for every model an app uses: which services are connected, which model does what, what it asks for, and running it.
 * It knows no framework and runs in a page or on a server.
 */
import {
  type CloudId,
  CLOUDS,
  type CloudModel,
  cloudProviders,
  type Connection,
  described,
  offersOf,
  type Purpose,
  PURPOSES,
  purposesOf,
} from './services/cloud';
import { ProviderError } from '../core/http';
import { certainty } from './registry/model-inputs';
import { HOSTS } from './services/huggingface';
import type { Input, InputSchema } from '../core/schema/fields';
import { type ProviderHooks, Providers, type Result } from './providers';
import { mergeModels, type ModelRegistry } from './registry/registry';
import { isSpace } from './services/huggingface-spaces';

/** Where connections are kept, keys included. */
export type Keep =
  | 'browser'
  | 'session'
  | 'memory'
  | { load(): Promise<Connection[]> | Connection[]; save(list: Connection[]): Promise<void> | void };
export interface InferenceOptions {
  /** Services with a key of yours. */
  connections?: Connection | Connection[];
  /** Default: nowhere, so they last as long as this object. */
  keep?: Keep;
  /** Which services and purposes to offer. Default: all of them. */
  services?: CloudId[];
  purposes?: Purpose[];
  /** Your list of recommended models, over the one that comes with it. */
  models?: ModelRegistry | ((ours: ModelRegistry) => ModelRegistry);
  hooks?: ProviderHooks;
  /** Share one with other code. */
  providers?: Providers;
}
export interface InferenceState {
  list: Connection[];
  /** Models offered, by service and purpose. */
  offers: Record<string, CloudModel[]>;
  busy: Record<string, boolean>;
}
export interface Found extends CloudModel {
  service: CloudId;
}
const KEY = 'nle.connections';
const idOf = (m: string | CloudModel): string => (typeof m === 'string' ? m : m.id);

export class Inference {
  readonly providers: Providers;
  readonly registry: ModelRegistry;
  readonly state: InferenceState = { list: [], offers: {}, busy: {} };
  private off = new Map<CloudId, () => void>();
  private keep: Keep;
  private asked: { services?: CloudId[]; purposes?: Purpose[] };
  constructor(o: InferenceOptions = {}) {
    this.providers = o.providers ?? new Providers();
    this.registry = mergeModels(o.models);
    this.keep = o.keep ?? 'memory';
    this.asked = o;
    if (o.hooks) {
      Object.assign(this.providers.hooks, o.hooks);
    }
    for (const c of [o.connections ?? []].flat()) {
      this.use(c);
      this.ready = Promise.all([this.ready, this.learn(c.service)]).then(() => {});
    }
  }

  /** Resolves when the models in use have said what they take. Until then forms are plain. */
  ready: Promise<void> = Promise.resolve();

  // --- What there is ---
  get purposes(): typeof PURPOSES {
    return PURPOSES.filter((p) => !this.asked.purposes || this.asked.purposes.includes(p.id));
  }

  get services(): CloudId[] {
    return (this.asked.services ?? (Object.keys(CLOUDS) as CloudId[])).filter(
      (id) => this.purposesOf(id).length,
    );
  }

  /** What a service could be used for here. */
  purposesOf(id: CloudId): typeof PURPOSES {
    const l = purposesOf(id);
    return this.purposes.filter((p) => l.includes(p.id));
  }

  get(service: CloudId): Connection | undefined {
    return this.state.list.find((c) => c.service === service);
  }

  // --- Connecting ---
  async load(): Promise<void> {
    const k = this.keep;
    if (k === 'memory') {
      return;
    }
    let list: Connection[] = [];
    try {
      list =
        typeof k === 'object'
          ? await k.load()
          : (JSON.parse(
              (k === 'session' ? sessionStorage : localStorage).getItem(KEY) ?? '[]',
            ) as Connection[]);
    } catch {
      /* Nothing kept, or storage is off. */
    }
    for (const c of list) {
      if (c?.service in CLOUDS && this.services.includes(c.service)) {
        this.use(c);
        void this.learn(c.service);
      }
    }
  }

  private async save(): Promise<void> {
    const k = this.keep;
    if (k === 'memory') {
      return;
    }
    const list = JSON.parse(JSON.stringify(this.state.list)) as Connection[];
    try {
      if (typeof k === 'object') {
        await k.save(list);
      } else {
        (k === 'session' ? sessionStorage : localStorage).setItem(KEY, JSON.stringify(list));
      }
    } catch {
      /* It lasts until the page closes. */
    }
  }

  private use(c: Connection): void {
    this.off.get(c.service)?.();
    this.off.delete(c.service);
    const i = this.state.list.findIndex((x) => x.service === c.service);
    if (i < 0) {
      this.state.list.push(c);
    } else {
      this.state.list[i] = c;
    }
    try {
      this.off.set(
        c.service,
        this.providers.register(cloudProviders(JSON.parse(JSON.stringify(c)) as Connection, this.registry)),
      );
    } catch (e) {
      console.error(e);
    }
    for (const p of c.first ?? []) {
      const m = c.models?.[p]?.[0];
      if (m) {
        this.providers.prefer(PURPOSES.find((x) => x.id === p)!.type, `${c.service}:${idOf(m)}`);
      }
    }
  }

  /** Ask the chosen models what they take, and change their forms when that is news. */
  private async learn(service: CloudId): Promise<void> {
    const c = this.get(service);
    if (!c) {
      return;
    }
    const asking = `${service}/takes`;
    let got: Connection | null = null;
    this.state.busy[asking] = true;
    try {
      got = await described(
        JSON.parse(JSON.stringify(c)) as Connection,
        this.registry,
        AbortSignal.timeout(60000),
      ).catch(() => null);
    } finally {
      delete this.state.busy[asking];
    }
    const now = this.get(service);
    if (!got || !now) {
      return;
    }
    if (!now.models) {
      this.use({ ...now, models: got.models });
      return;
    }
    // Someone may have chosen something else meanwhile.
    const models = { ...now.models };
    for (const [p, l] of Object.entries(got.models!) as [Purpose, CloudModel[]][]) {
      if (models[p]) {
        models[p] = models[p]!.map((m) => {
          const x = l.find((y) => typeof y !== 'string' && y.id === idOf(m));
          return x && typeof x !== 'string' ? x : m;
        });
      }
    }
    this.use({ ...now, models });
    await this.save();
  }

  /** Check a key, then choose the first model for each purpose, so there is something to start with. */
  async connect(service: CloudId, apiKey = '', baseURL?: string): Promise<Connection> {
    const old = this.get(service);
    const c: Connection = {
      service,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(baseURL?.trim() ? { baseURL: baseURL.trim() } : {}),
      models: old?.models ?? {},
      ...(old?.first ? { first: old.first } : {}),
    };
    const models = c.models!;
    await CLOUDS[service].check(c, AbortSignal.timeout(20000));
    if (!old) {
      const got = await Promise.all(
        this.purposesOf(service).map(
          async (p) => [p.id, await this.offers(service, p.id, c).catch(() => [])] as const,
        ),
      );
      for (const [p, l] of got) {
        if (l[0]) {
          models[p] = [{ ...l[0] }];
        }
      }
    }
    this.use(c);
    await this.save();
    void this.learn(service);
    return c;
  }

  async disconnect(service: CloudId): Promise<void> {
    this.off.get(service)?.();
    this.off.delete(service);
    this.state.list = this.state.list.filter((c) => c.service !== service);
    for (const k of Object.keys(this.state.offers)) {
      if (k.startsWith(`${service}/`)) {
        delete this.state.offers[k];
      }
    }
    await this.save();
  }

  // --- Choosing ---
  /** What a service has for a purpose, the recommended ones first. */
  async offers(service: CloudId, purpose: Purpose, c = this.get(service)): Promise<CloudModel[]> {
    const key = `${service}/${purpose}`;
    if (!c) {
      return [];
    }
    if (this.state.offers[key]) {
      return this.state.offers[key]!;
    }
    this.state.busy[key] = true;
    try {
      return (this.state.offers[key] = await offersOf(c, purpose, this.registry, AbortSignal.timeout(20000)));
    } finally {
      delete this.state.busy[key];
    }
  }

  /** Find a model by any words of its name, in one service or in all that are connected. A link to a model works too. */
  async search(
    purpose: Purpose,
    text = '',
    o: { service?: CloudId; signal?: AbortSignal } = {},
  ): Promise<Found[]> {
    const words = text.trim().toLowerCase().split(/\s+/);
    const from = o.service ? [this.get(o.service)] : this.state.list;
    const all = await Promise.all(
      from.map(async (c): Promise<Found[]> => {
        if (!c || !this.purposesOf(c.service).some((p) => p.id === purpose)) {
          return [];
        }
        const cloud = CLOUDS[c.service];
        const id = cloud.named?.(text);
        const has = (await this.offers(c.service, purpose).catch(() => [])).filter((m) =>
          words.every((w) => `${m.label} ${m.id}`.toLowerCase().includes(w)),
        );
        const more =
          text.trim().length > 1 && !id?.includes('/') && cloud.search
            ? await cloud.search(c, purpose, text.trim(), o.signal).catch(() => [])
            : [];
        const l = [...has, ...more.filter((m) => !has.some((h) => h.id === m.id))];
        if (id && !l.some((m) => m.id === id)) {
          l.unshift({ id, label: id.split('/').pop()!, note: isSpace(id) ? 'A Space on Hugging Face' : id });
        }
        return l.map((m) => ({ ...m, service: c.service }));
      }),
    );
    return all.flat();
  }

  /** Use a model for something, before those of other services. Nothing with null. */
  async choose(service: CloudId, purpose: Purpose, model: string | CloudModel | null): Promise<void> {
    let c = this.get(service);
    if (!c) {
      return;
    }
    let next: CloudModel | undefined;
    if (model !== null) {
      const id = idOf(model);
      next =
        typeof model === 'object'
          ? { ...model }
          : {
              ...(this.state.offers[`${service}/${purpose}`]?.find((x) => x.id === id) ?? {
                id,
                label: id.split('/').pop()!,
              }),
            };
      if (isSpace(id) && !next.takes) {
        const takes = await CLOUDS[service].describe?.(c, next, purpose, AbortSignal.timeout(60000));
        if (!takes) {
          throw new ProviderError('This Space has no function for this that can be used from outside');
        }
        next.takes = takes;
      }
      delete (next as Partial<Found>).service;
    }
    c = this.get(service)!;
    const models = { ...c.models };
    if (next) {
      models[purpose] = [next];
    } else {
      delete models[purpose];
    }
    if (next) {
      for (const x of this.state.list) {
        if (x.service !== service && x.first?.includes(purpose)) {
          x.first = x.first.filter((p) => p !== purpose);
        }
      }
    }
    this.use({
      ...c,
      models,
      first: [...(c.first ?? []).filter((p) => p !== purpose), ...(next ? [purpose] : [])],
    });
    await this.save();
    if (next) {
      await this.learn(service);
    }
  }

  /** Who could run the chosen model, and who does, where a service passes it on. The same model can take other things at each. */
  async hosts(
    service: CloudId,
    purpose: Purpose,
  ): Promise<{ now: string | null; all: { id: string; label: string }[] }> {
    const c = this.get(service);
    const m = c?.models?.[purpose]?.[0];
    const all =
      m === undefined
        ? []
        : ((await CLOUDS[service]
            .hosts?.(c!, typeof m === 'string' ? { id: m, label: m } : m, purpose, AbortSignal.timeout(20000))
            .catch(() => [])) ?? []);
    return {
      now: m === undefined ? null : (idOf(m).split(':')[1] ?? null),
      all: all.map((id) => ({ id, label: HOSTS[id] ?? id })),
    };
  }

  /** Have the chosen model run by one of them, or by whichever is best described with null. */
  async host(service: CloudId, purpose: Purpose, by: string | null): Promise<void> {
    const m = this.get(service)?.models?.[purpose]?.[0];
    if (m === undefined) {
      return;
    }
    const { takes: _, ...rest } =
      typeof m === 'string'
        ? { id: m, label: m.split('/').pop()! }
        : (JSON.parse(JSON.stringify(m)) as CloudModel);
    await this.choose(service, purpose, { ...rest, id: `${rest.id.split(':')[0]}${by ? `:${by}` : ''}` });
  }

  /** The model that does something now. */
  using(purpose: Purpose): Found | undefined {
    const has = this.state.list.filter((c) => c.models?.[purpose]?.length);
    const c = has.find((x) => x.first?.includes(purpose)) ?? has[0];
    const m = c?.models![purpose]![0];
    return !m ? undefined : { ...(typeof m === 'string' ? { id: m, label: m } : m), service: c!.service };
  }

  // --- Using ---
  private typeOf(what: Purpose | (string & {})): string {
    return PURPOSES.find((p) => p.id === what)?.type ?? what;
  }

  /** What to ask people for, as plain fields: the chosen model's own questions, with its limits. */
  form(what: Purpose | (string & {}), provider?: string): InputSchema {
    return this.providers.inputs(this.typeOf(what), provider);
  }

  /** Where the questions in `form` come from, whether they can be relied on, and what the model takes that can't be set there. Null for jobs that are the same for every model. */
  about(
    what: Purpose | (string & {}),
    provider?: string,
  ): { from: string; sure: boolean; left: string[] } | null {
    const type = this.typeOf(what);
    const l = this.providers.list(type);
    const t = (provider ? l.find((p) => p.id === provider) : l[0])?.takes;
    return t
      ? {
          from:
            t.by === 'space'
              ? 'the Space'
              : t.by === 'openrouter'
                ? 'OpenRouter'
                : t.by === 'list'
                  ? 'our list'
                  : t.by === 'usual'
                    ? ''
                    : (HOSTS[t.by] ?? t.by),
          ...certainty(t),
        }
      : null;
  }

  /** Run the model for a purpose. Problems come as a `ProviderError`. */
  async run(
    what: Purpose | (string & {}),
    input: Input,
    o: {
      provider?: string;
      signal?: AbortSignal;
      onProgress?: (value?: number, message?: string) => void;
      onText?: (delta: string) => void;
    } = {},
  ): Promise<Result> {
    const job = this.providers.run(this.typeOf(what), input, {
      ...(o.provider ? { provider: o.provider } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
      ...(o.onText ? { onText: o.onText } : {}),
    });
    const off = o.onProgress
      ? this.providers.onChange(() => {
          if (job.status === 'running') {
            o.onProgress!(job.progress, job.message);
          }
        })
      : undefined;
    try {
      return await job.done;
    } finally {
      off?.();
    }
  }
}
export const createInference = (o?: InferenceOptions): Inference => new Inference(o);
