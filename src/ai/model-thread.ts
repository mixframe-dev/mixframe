/** A model on a thread of its own, on the person's computer. Whisper and the cut-out share it, and with it one copy of ONNX Runtime. */
import { ProviderError } from '../core/http';
import type { RunContext } from './providers';
import type { LoadRequest } from './speech/whisper/worker';

export interface ModelThreadOptions {
  load: Omit<LoadRequest, 'runtime' | 'threads'>;
  /** Where the files of ONNX Runtime lie. Default jsDelivr. */
  runtime?: string | undefined;
  /** What to call it when something goes wrong: "The speech model". */
  name: string;
  /** It is ready, so its files are in this browser from now on. */
  onReady?(): void;
  /** Don't let go of the memory after a while without work. */
  stays?: boolean;
  /** The thread itself, for tests. */
  worker?: (() => Worker) | undefined;
}
type Teller = Pick<RunContext, 'progress'>;

export class ModelThread {
  private worker: Worker | null = null;
  private loading: Promise<Worker> | null = null;
  private count = 0;
  private resting: ReturnType<typeof setTimeout> | undefined;
  private readonly watching = new Set<Teller>();
  private readonly asked = new Map<number, { ok(v: any): void; no(e: Error): void }>();
  constructor(private readonly options: ModelThreadOptions) {}

  /** Whether it is loaded, or being loaded. */
  get busy(): boolean {
    return this.loading !== null;
  }

  ask<T>(message: object, move: Transferable[] = []): Promise<T> {
    return new Promise((ok, no) => {
      const id = ++this.count;
      this.asked.set(id, { ok, no });
      this.worker!.postMessage({ id, ...message }, move);
    });
  }

  start(tell: Teller): Promise<unknown> {
    this.watching.add(tell);
    clearTimeout(this.resting);
    return (this.loading ??= this.open()).finally(() => this.watching.delete(tell));
  }

  /** The model takes up memory, so it goes when nobody has asked for anything in a while. */
  rest(): void {
    clearTimeout(this.resting);
    if (!this.options.stays) {
      this.resting = setTimeout(() => {
        if (!this.asked.size) {
          this.stop('');
        }
      }, 180000);
    }
  }

  private stop(why: string): void {
    this.worker?.terminate();
    this.worker = null;
    this.loading = null;
    for (const a of this.asked.values()) {
      a.no(new ProviderError(why, { retryable: true }));
    }
    this.asked.clear();
  }

  private async open(): Promise<Worker> {
    const { options: o } = this;
    try {
      const lib = o.worker ? null : await import('./speech/vendor/whisper.js');
      const w = (this.worker = (o.worker ?? lib!.start)());
      w.onmessage = ({ data }) => {
        if ('loaded' in data) {
          const mb = (n: number): number => Math.round(n / 1e6);
          for (const c of this.watching) {
            c.progress(
              data.loaded / data.total,
              data.loaded < data.total
                ? `Downloading, ${mb(data.loaded)} of ${mb(data.total)} MB`
                : 'Getting ready',
            );
          }
          return;
        }
        const a = this.asked.get(data.id);
        this.asked.delete(data.id);
        if (data.error) {
          a?.no(new Error(data.error));
        } else {
          a?.ok(data.done);
        }
      };
      w.onerror = (e) => {
        e.preventDefault?.();
        this.stop(e.message || `${o.name} stopped`);
      };
      const load: LoadRequest = {
        ...o.load,
        runtime: o.runtime
          ? new URL(o.runtime, globalThis.location?.href).href.replace(/\/?$/, '/')
          : (lib?.RUNTIME ?? ''),
        threads: globalThis.crossOriginIsolated
          ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
          : 1,
      };
      await this.ask({ load });
      o.onReady?.();
      return w;
    } catch (e) {
      this.stop(`${o.name} could not be started`);
      throw e instanceof ProviderError
        ? e
        : new ProviderError(
            /fetch|network|load|JSON|locate/i.test((e as Error).message)
              ? `${o.name} could not be downloaded`
              : (e as Error).message,
          );
    }
  }
}

const HUB = 'https://huggingface.co/';
/** Which models are in this browser already. */
export class Downloaded {
  constructor(private readonly name: string) {}
  list(): string[] {
    try {
      return JSON.parse(localStorage.getItem(this.name) ?? '[]') as string[];
    } catch {
      return [];
    }
  }

  has(key: string): boolean {
    return this.list().includes(key);
  }

  add(key: string): void {
    try {
      localStorage.setItem(this.name, JSON.stringify([...new Set([...this.list(), key])]));
    } catch {
      /* Asked again next time. */
    }
  }
}
/** The folder of the host's own copies, as a full address, or null for Hugging Face. */
export const folderOf = (models: string | undefined): string | null =>
  models ? new URL(models, globalThis.location?.href).href.replace(/\/?$/, '/') : null;
export const addressOf = (models: string | undefined, id: string): string =>
  `${folderOf(models) ?? HUB}${id}`;
/** Whether a model can be had from this page. */
export async function withinReach(
  models: string | undefined,
  id: string,
  kept: Downloaded,
): Promise<boolean> {
  const at = addressOf(models, id);
  if (kept.list().some((k) => k.startsWith(at))) {
    return true;
  }
  try {
    const where = `${at}${models ? '' : '/resolve/main'}/config.json`;
    return (await fetch(where, { signal: AbortSignal.timeout(8000) })).ok;
  } catch {
    return false;
  }
}
