/** Where files and projects are kept. Both are either callbacks or an address, so any backend will do. */
import { failure, headersOf, type HeadersSource } from '../core/http';

export interface StoredFile {
  uri: string;
  mimeType?: string;
  width?: number;
  height?: number;
  duration?: number;
  thumbUri?: string;
  [key: string]: unknown;
}
export interface Storage {
  /** Keep a file and say where it is. The address must keep working: projects store it. */
  upload(
    file: File,
    o: {
      signal: AbortSignal;
      progress(value: number): void;
      kind: string;
      /** The address of a file nothing uses any more. It may be written over. */
      over?: string;
    },
  ): Promise<StoredFile>;
  /** The address of a file that needs no copy, because the storage can already reach it. Null means upload it. */
  link?(file: File): Promise<string | null>;
  /** Copy a file from another address, such as a model's temporary link. Without it, the browser downloads and uploads. */
  import?(uri: string, o: { signal: AbortSignal }): Promise<StoredFile>;
  /** Turn a stored address into one the browser can open. */
  resolve?(uri: string): string;
  remove?(uri: string): Promise<void>;
}
export interface ProjectInfo {
  id: string;
  name: string;
  updatedAt?: string;
  thumbUri?: string;
}
export interface ProjectFile extends ProjectInfo {
  scene: string;
  /** Whatever your store uses to spot a stale save. */
  version?: string;
}
export interface ProjectStore {
  load(id: string): Promise<ProjectFile>;
  /** Create when there is no id. Throw `{ code: 'conflict' }` if `version` is no longer the latest. */
  save(project: {
    id?: string;
    name: string;
    scene: string;
    version?: string;
    /** A small picture of the film, when there is a new one. Only places ask for it. */
    thumb?: Blob | null;
  }): Promise<{ id: string; version?: string }>;
  list?(): Promise<ProjectInfo[]>;
  versions?(id: string): Promise<{ id: string; createdAt: string; label?: string }[]>;
  loadVersion?(id: string, version: string): Promise<{ scene: string }>;
  remove?(id: string): Promise<void>;
}
export type StorageSource =
  Storage | { endpoint: string; headers?: HeadersSource; resolve?: Storage['resolve'] };
export type ProjectSource = ProjectStore | { endpoint: string; headers?: HeadersSource };

type At = { endpoint: string; headers?: HeadersSource };
const isAt = (v: object): v is At => 'endpoint' in v;
const headers = async (at: At, auth?: HeadersSource): Promise<Record<string, string>> => ({
  ...(await headersOf(auth)),
  ...(await headersOf(at.headers)),
});

/** A storage address: `POST` multipart with a `file` part, answers `{ uri, … }`. `POST { import: uri }` copies a remote file. */
export function openStorage(s: StorageSource, auth?: HeadersSource): Storage {
  if (!isAt(s)) {
    return s;
  }
  return {
    resolve: s.resolve,
    async upload(file, { signal, progress, kind }) {
      const form = new FormData();
      const h = await headers(s, auth);
      form.set('kind', kind);
      form.set('file', file, file.name);
      // Outside a browser. There, fetch can't report progress, so XMLHttpRequest does it.
      if (typeof XMLHttpRequest === 'undefined') {
        const r = await fetch(s.endpoint, { method: 'POST', headers: h, body: form, signal });
        if (!r.ok) {
          throw await failure(r);
        }
        return r.json();
      }
      return new Promise((ok, no) => {
        const x = new XMLHttpRequest();
        x.open('POST', s.endpoint);
        for (const [k, v] of Object.entries(h)) {
          x.setRequestHeader(k, v);
        }
        x.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            progress(e.loaded / e.total);
          }
        };
        x.onload = () => {
          if (x.status >= 200 && x.status < 300) {
            try {
              const d = JSON.parse(x.responseText);
              if (!d.uri) {
                throw 0;
              }
              ok(d);
            } catch {
              no(new Error('The storage service did not say where the file is'));
            }
          } else {
            void failure(new Response(x.responseText, { status: x.status })).then(no);
          }
        };
        x.onerror = () => no(new Error('The upload could not reach the storage service'));
        x.onabort = () => no(signal.reason);
        if (signal.aborted) {
          no(signal.reason);
          return;
        }
        signal.addEventListener('abort', () => x.abort(), { once: true });
        x.send(form);
      });
    },
    async import(uri, { signal }) {
      const r = await fetch(s.endpoint, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...(await headers(s, auth)) },
        body: JSON.stringify({ import: uri }),
      });
      if (!r.ok) {
        throw await failure(r);
      }
      return r.json();
    },
    async remove(uri) {
      const r = await fetch(s.endpoint, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', ...(await headers(s, auth)) },
        body: JSON.stringify({ uri }),
      });
      if (!r.ok) {
        throw await failure(r);
      }
    },
  };
}
/** A projects address: `GET /`, `POST /`, `GET|PUT|DELETE /:id`, `GET /:id/versions`, `GET /:id/versions/:version`. */
export function openProjects(p: ProjectSource, auth?: HeadersSource): ProjectStore {
  if (!isAt(p)) {
    return p;
  }
  const root = p.endpoint.replace(/\/$/, '');
  const id = encodeURIComponent;
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const r = await fetch(root + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(await headers(p, auth)) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) {
      const e = await failure(r);
      throw r.status === 409 ? Object.assign(new Error(e.message), { code: 'conflict' }) : e;
    }
    return r.status === 204 ? undefined : r.json();
  };
  return {
    load: (i) => call('GET', `/${id(i)}`),
    save: (x) => (x.id ? call('PUT', `/${id(x.id)}`, x) : call('POST', '', x)),
    list: () => call('GET', ''),
    versions: (i) => call('GET', `/${id(i)}/versions`),
    loadVersion: (i, v) => call('GET', `/${id(i)}/versions/${id(v)}`),
    remove: (i) => call('DELETE', `/${id(i)}`),
  };
}
