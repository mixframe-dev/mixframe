/** Talking to services over HTTP: failures that say whether to try again, headers, and event streams. */

/** A failure with enough detail to decide whether to try again. */
export class ProviderError extends Error {
  readonly retryable: boolean;
  readonly code?: string;
  readonly status?: number;
  readonly retryAfter?: number;
  constructor(
    message: string,
    o: { retryable?: boolean; code?: string; status?: number; retryAfter?: number } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.retryable = o.retryable ?? false;
    this.code = o.code;
    this.status = o.status;
    this.retryAfter = o.retryAfter;
  }
}
export type HeadersSource =
  Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
export interface Endpoint {
  endpoint: string;
  headers?: HeadersSource;
}
export const headersOf = async (h?: HeadersSource): Promise<Record<string, string>> =>
  typeof h === 'function' ? await h() : (h ?? {});
export const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((ok, no) => {
    const stop = (): void => {
      clearTimeout(t);
      no(signal.reason);
    };
    const t = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      ok();
    }, ms);
    if (signal.aborted) {
      stop();
    } else {
      signal.addEventListener('abort', stop, { once: true });
    }
  });

export async function failure(r: Response): Promise<ProviderError> {
  const text = await r.text().catch(() => '');
  const after = Number(r.headers.get('retry-after'));
  let message = '';
  let code: string | undefined;
  try {
    const d = JSON.parse(text);
    message = d.error?.message ?? (typeof d.error === 'string' ? d.error : d.message) ?? '';
    code = d.error?.code ?? d.code;
  } catch {
    /* not JSON */
  }
  return new ProviderError(message || `The service answered ${r.status}`, {
    status: r.status,
    code,
    retryable: r.status === 429 || r.status === 408 || r.status >= 500,
    ...(after > 0 ? { retryAfter: after * 1000 } : {}),
  });
}
export async function request(url: string, init: RequestInit): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(url, init);
  } catch (e) {
    if ((e as Error).name === 'AbortError' || init.signal?.aborted) {
      throw e;
    }
    throw new ProviderError('The service could not be reached', { retryable: true });
  }
  if (!r.ok) {
    throw await failure(r);
  }
  return r;
}
/** Server-sent events, as `[event, data]`. */
export async function* events(stream: ReadableStream<Uint8Array>): AsyncGenerator<[string, any]> {
  const reader = stream
    .pipeThrough(new TextDecoderStream() as never)
    .getReader() as ReadableStreamDefaultReader<string>;
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += value ?? '';
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = done ? '' : parts.pop()!;
      for (const part of parts) {
        const lines = part.split(/\r?\n/);
        const data = lines
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (data) {
          yield [
            lines
              .find((l) => l.startsWith('event:'))
              ?.slice(6)
              .trim() ?? 'message',
            JSON.parse(data),
          ];
        }
      }
      if (done) {
        return;
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
