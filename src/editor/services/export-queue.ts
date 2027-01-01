/** Files being made while editing goes on. One at a time, each from the document as it was when it was asked for. */
import { markRaw, reactive, shallowReactive } from 'vue';
import type { ExportTarget } from '../api/types';

export interface ExportItem {
  readonly id: number;
  label: string;
  name: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  startedAt: number;
  error?: string;
  file?: Blob;
  /** Set when it was written where the host said. */
  to?: ExportTarget | null;
  cancel(): void;
  done: Promise<Blob>;
}
export class ExportQueue {
  readonly items = shallowReactive<ExportItem[]>([]);
  private last: Promise<unknown> = Promise.resolve();
  private n = 0;
  add(
    label: string,
    name: string,
    run: (c: { signal: AbortSignal; progress(v: number): void }) => Promise<Blob>,
    o: { alone?: boolean; to?: ExportTarget | null } = {},
  ): ExportItem {
    const abort = new AbortController();
    const item = reactive({
      id: ++this.n,
      label,
      name,
      status: 'waiting',
      progress: 0,
      startedAt: 0,
      to: o.to ? markRaw(o.to) : null,
      cancel: () => abort.abort(new DOMException('Cancelled', 'AbortError')),
    }) as unknown as ExportItem;
    const go = async (): Promise<Blob> => {
      abort.signal.throwIfAborted();
      item.status = 'running';
      item.startedAt = Date.now();
      const file = await run({
        signal: abort.signal,
        progress: (v) => {
          item.progress = v;
        },
      });
      abort.signal.throwIfAborted();
      item.file = file;
      item.progress = 1;
      item.status = 'done';
      return file;
    };
    // Work done elsewhere doesn't wait for work done here.
    const mine = o.alone ? go() : this.last.then(go, go);
    if (!o.alone) {
      this.last = mine.catch(() => {});
    }
    item.done = mine.catch((e: Error) => {
      item.status = abort.signal.aborted ? 'cancelled' : 'failed';
      if (!abort.signal.aborted) {
        item.error = e.message;
      }
      void Promise.resolve(o.to?.discard?.()).catch(() => {});
      throw e;
    });
    item.done.catch(() => {});
    this.items.unshift(item);
    return item;
  }

  get busy(): boolean {
    return this.items.some((i) => i.status === 'waiting' || i.status === 'running');
  }

  dismiss(id: number): void {
    const i = this.items.findIndex((x) => x.id === id);
    if (i >= 0) {
      if (this.items[i]!.status === 'waiting' || this.items[i]!.status === 'running') {
        this.items[i]!.cancel();
      }
      this.items.splice(i, 1);
    }
  }
}
/** "4 min left", once there is enough to go by. */
export function left(i: ExportItem): string {
  const spent = (Date.now() - i.startedAt) / 1000;
  if (i.status !== 'running' || spent < 3 || i.progress < 0.03) {
    return '';
  }
  const s = (spent / i.progress) * (1 - i.progress);
  return s > 90
    ? `${Math.round(s / 60)} min left`
    : s > 5
      ? `${Math.round(s / 5) * 5} s left`
      : 'Almost done';
}
