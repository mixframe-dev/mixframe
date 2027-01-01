/**
 * Places that keep whole projects, media included: this browser, a folder on the computer, or a bucket. Each says for itself whether it
 * can be used here. A project names its media `project:<file>`, never by where it lies, so the same project can live in any of them.
 */
import { failure, type HeadersSource, headersOf } from '../core/http';
import type { ProjectFile, ProjectInfo, ProjectStore, Storage } from './storage';

/** `ask` means a person has to click before it opens, `none` that nothing has been chosen yet. */
export type Access = 'ready' | 'ask' | 'none';
export interface SavedProject {
  id: string;
  name: string;
  scene: string;
  version?: string;
  /** A small picture of it, when there is a new one. */
  thumb?: Blob | null;
}
export interface Place {
  id: string;
  label: string;
  /** One line for people. */
  about?: string;
  icon?: string;
  /** Whether it can work in this browser, on this page. Places that can't are never shown. */
  available(): boolean | Promise<boolean>;
  access?(): Promise<Access>;
  /** Called from a click: ask for permission, or let someone choose. With `again`, choose another one. */
  connect?(again?: boolean): Promise<void>;
  /** What was chosen, such as the name of a folder. */
  where?(): string | undefined;
  list(): Promise<ProjectInfo[]>;
  load(id: string): Promise<ProjectFile>;
  /** Create or replace. Throw `{ code: 'conflict' }` when `version` is no longer the latest. */
  save(
    project: SavedProject,
  ): Promise<{ version?: string; /** When saving moved it, such as after a new name. */ id?: string }>;
  remove(id: string): Promise<void>;
  /** An id for a new project. Nothing is kept yet. */
  reserve(name: string): Promise<string>;
  put(
    project: string,
    file: string,
    data: Blob,
    o: { signal: AbortSignal; progress(value: number): void },
  ): Promise<void>;
  /** An address the browser can open, for as long as the project is. Null when the file isn't there. */
  url(project: string, file: string): Promise<string | null>;
  /** For places on the same computer: the lasting address of a file that is already there, so it can be used where it lies. It may also bring the file in by itself, and answer `project:<file>`. Null means copy it in. */
  link?(file: File, project: () => Promise<string>): Promise<string | null>;
  /** Turns an address from `link` into one the page can open. */
  resolve?(uri: string): string | undefined;
  /** Let someone choose a project kept outside the list. Null when they don't. */
  pick?(): Promise<string | null>;
  /** What happens to a removed project, for the question before it. */
  removal?: string;
  /** Bytes in use and bytes there are. */
  room?(): Promise<{ used: number; total: number } | null>;
}

const conflict = (): Error =>
  Object.assign(new Error('A newer version was saved somewhere else'), { code: 'conflict' });
const short = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, '0');
export const PROJECT = 'project:';
const NAMES = /project:([\w.-]+)/g;
/** The files a saved scene names. */
export const filesIn = (scene: string): string[] => [
  ...new Set([...scene.matchAll(NAMES)].map((m) => m[1]!)),
];
/** A file name every system takes, and that can't be mistaken for another. */
export const fileName = (name: string): string => {
  const dot = name.lastIndexOf('.');
  const stem =
    (dot > 0 ? name.slice(0, dot) : name)
      .normalize('NFKD')
      .replace(/[^\w-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'file';
  const ext =
    dot > 0
      ? name
          .slice(dot + 1)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 8)
      : '';
  return `${stem}-${short()}${ext ? `.${ext}` : ''}`;
};

/** Where every file of the open project is. Names never repeat, so those of the last one can stay a moment for whatever is still reading them. */
const open = new Map<string, string>();
export const openAt = (uri: string): string => open.get(uri) ?? uri;
/** Connects a place to the editor: media goes where the project is, and its addresses are ready before the scene opens. */
export function placed(
  place: Place,
  project: () => Promise<string>,
): { storage: Storage; projects: ProjectStore; forget(): void } {
  const mine = new Map<string, string>();
  const know = (uri: string, url: string): void => {
    mine.set(uri, url);
    open.set(uri, url);
  };
  const forget = (): void => {
    const old = [...mine];
    mine.clear();
    if (old.length) {
      setTimeout(() => {
        for (const [k, u] of old) {
          if (open.get(k) === u) {
            open.delete(k);
          }
          if (u.startsWith('blob:')) {
            URL.revokeObjectURL(u);
          }
        }
      }, 30000);
    }
  };
  const ready = async (id: string, scene: string): Promise<void> => {
    await Promise.all(
      filesIn(scene).map(async (f) => {
        const u = await place.url(id, f).catch(() => null);
        if (u) {
          know(PROJECT + f, u);
        }
      }),
    );
  };
  return {
    forget,
    storage: {
      resolve: (uri) => open.get(uri) ?? place.resolve?.(uri) ?? uri,
      ...(place.link
        ? {
            link: async (file: File) => {
              const there = await place.link!(file, project);
              if (there?.startsWith(PROJECT)) {
                const url = await place.url(await project(), there.slice(PROJECT.length));
                if (url) {
                  know(there, url);
                }
              }
              return there;
            },
          }
        : {}),
      async upload(file, { signal, progress, over }) {
        const id = await project();
        const name = over?.startsWith(PROJECT) ? over.slice(PROJECT.length) : fileName(file.name);
        await place.put(id, name, file, { signal, progress });
        const url = (await place.url(id, name)) ?? URL.createObjectURL(file);
        know(PROJECT + name, url);
        return { uri: PROJECT + name, mimeType: file.type };
      },
    },
    projects: {
      list: () => place.list(),
      remove: (id) => place.remove(id),
      async load(id) {
        const p = await place.load(id);
        forget();
        await ready(id, p.scene);
        return p;
      },
      async save(p) {
        const id = p.id ?? (await project());
        return { id, ...(await place.save({ ...p, id })) };
      },
    },
  };
}

// --- this browser ---
/** A private window in Safari can't keep files as they are, only their bytes. */
type Kept = Blob | { data: ArrayBuffer; type: string };
let bytes = false;
const pack = async (b: Blob): Promise<Kept> => (bytes ? { data: await b.arrayBuffer(), type: b.type } : b);
const unpack = (k: Kept | undefined): Blob | null =>
  !k ? null : k instanceof Blob ? k : new Blob([k.data], { type: k.type });
interface Row {
  id: string;
  name: string;
  updatedAt: string;
  scene: string;
  version: number;
  thumb?: Kept;
}
const db = (): Promise<IDBDatabase> =>
  new Promise((ok, no) => {
    const r = indexedDB.open('nle-projects', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('projects', { keyPath: 'id' });
      r.result.createObjectStore('media');
      r.result.createObjectStore('folders');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error('Another tab holds the saved projects'));
  });
/** Runs in one transaction and finishes when it is safely written. */
async function keep<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (t: (name: string) => IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const d = await db();
  try {
    return await new Promise<T | undefined>((ok, no) => {
      const t = d.transaction(stores, mode);
      const bad = (): void =>
        no(
          t.error?.name === 'QuotaExceededError'
            ? new Error(
                'There is no room left in this browser. Remove a project, or keep this one somewhere else',
              )
            : (t.error ?? new Error('The browser could not save this')),
        );
      t.oncomplete = () => ok(r ? r.result : undefined);
      t.onerror = bad;
      t.onabort = bad;
      const r = work((n) => t.objectStore(n));
    });
  } finally {
    d.close();
  }
}
const pictures = new Map<string, string>();
const picture = (key: string, b: Blob | null | undefined): string | undefined => {
  if (!b) {
    return undefined;
  }
  const old = pictures.get(key);
  if (old) {
    URL.revokeObjectURL(old);
  }
  const u = URL.createObjectURL(b);
  pictures.set(key, u);
  return u;
};
const newest = (a: ProjectInfo, b: ProjectInfo): number =>
  (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
const between = (id: string): IDBKeyRange => IDBKeyRange.bound([id], [id, []]);
export function browserPlace(
  o: {
    label?: string;
    about?: string;
    /** Keeps the projects of one kind of editor apart from others on this site. */
    kind?: string;
  } = {},
): Place {
  const prefix = o.kind ? `${o.kind}~` : '';
  const ours = (id: string): boolean => (prefix ? id.startsWith(prefix) : !id.includes('~'));
  return {
    id: 'browser',
    label: o.label ?? 'This browser',
    about: o.about ?? 'Stays on this device. Clearing the browser’s data removes it',
    icon: 'device',
    async available() {
      const probe = async (): Promise<void> => {
        const v = await pack(new Blob(['ok']));
        await keep(['media'], 'readwrite', (t) => t('media').put(v, ['', 'probe']));
        await keep(['media'], 'readwrite', (t) => void t('media').delete(['', 'probe']));
      };
      try {
        if (typeof indexedDB === 'undefined') {
          return false;
        }
        await probe().catch(() => {
          bytes = true;
          return probe();
        });
        return true;
      } catch {
        return false;
      }
    },
    async list() {
      return ((await keep<Row[]>(['projects'], 'readonly', (t) => t('projects').getAll())) ?? [])
        .filter((r) => ours(r.id))
        .map((r) => ({
          id: r.id,
          name: r.name,
          updatedAt: r.updatedAt,
          thumbUri: picture(`b/${r.id}`, unpack(r.thumb)),
        }))
        .sort(newest);
    },
    async load(id) {
      const r = await keep<Row | undefined>(['projects'], 'readonly', (t) => t('projects').get(id));
      if (!r) {
        throw new Error('This project is no longer in the browser');
      }
      return { id, name: r.name, scene: r.scene, updatedAt: r.updatedAt, version: String(r.version) };
    },
    async save(p) {
      let clash = false;
      let version = 0;
      const fresh = p.thumb ? await pack(p.thumb) : null;
      try {
        await keep(['projects'], 'readwrite', (t) => {
          const s = t('projects');
          const r = s.get(p.id) as IDBRequest<Row | undefined>;
          r.onsuccess = () => {
            const old = r.result;
            if (old && p.version !== undefined && String(old.version) !== p.version) {
              clash = true;
              s.transaction.abort();
              return;
            }
            version = (old?.version ?? 0) + 1;
            const thumb = fresh ?? old?.thumb;
            s.put({
              id: p.id,
              name: p.name,
              scene: p.scene,
              updatedAt: new Date().toISOString(),
              version,
              ...(thumb ? { thumb } : {}),
            } satisfies Row);
          };
        });
      } catch (e) {
        throw clash ? conflict() : e;
      }
      void navigator.storage?.persist?.().catch(() => {});
      return { version: String(version) };
    },
    async remove(id) {
      await keep(['projects', 'media'], 'readwrite', (t) => {
        t('projects').delete(id);
        t('media').delete(between(id));
      });
    },
    async reserve() {
      return `${prefix}${Date.now().toString(36)}${short()}`;
    },
    async put(id, file, data) {
      const v = await pack(data);
      await keep(['media'], 'readwrite', (t) => t('media').put(v, [id, file]));
    },
    async url(id, file) {
      const b = unpack(
        await keep<Kept | undefined>(['media'], 'readonly', (t) => t('media').get([id, file])),
      );
      return b ? URL.createObjectURL(b) : null;
    },
    async room() {
      const e = await navigator.storage?.estimate?.().catch(() => null);
      return e?.quota ? { used: e.usage ?? 0, total: e.quota } : null;
    },
  };
}

// --- a folder on the computer ---
type Folder = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: string }): Promise<PermissionState>;
  requestPermission?(o: { mode: string }): Promise<PermissionState>;
  entries(): AsyncIterable<[string, FileSystemHandle]>;
};
const MEDIA = 'media';
const PICTURE = 'picture.jpg';
const write = async (dir: FileSystemDirectoryHandle, name: string, data: Blob | string): Promise<void> => {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  try {
    await w.write(data);
    await w.close();
  } catch (e) {
    await w.abort().catch(() => {});
    throw e;
  }
};
const read = async (dir: FileSystemDirectoryHandle, name: string): Promise<File | null> => {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch (e) {
    if ((e as Error).name === 'NotFoundError') {
      return null;
    }
    throw e;
  }
};
/** Each project is a folder of its own, with its media beside it, inside one folder that the person picks. */
export function folderPlace(
  o: {
    label?: string;
    about?: string;
    /** Use this folder instead of asking. */
    folder?: FileSystemDirectoryHandle;
    /** Keeps the projects of one kind of editor apart from others in the folder. */
    kind?: string;
  } = {},
): Place {
  const FILE = `${o.kind ?? 'project'}.json`;
  let root: Folder | null = (o.folder as Folder | undefined) ?? null;
  let looked = !!root;
  const recall = async (): Promise<Folder | null> => {
    if (!looked) {
      looked = true;
      root =
        (await keep<Folder | undefined>(['folders'], 'readonly', (t) => t('folders').get('root')).catch(
          () => undefined,
        )) ?? null;
    }
    return root;
  };
  const base = async (): Promise<Folder> => {
    const r = await recall();
    if (!r) {
      throw new Error('Choose a folder first');
    }
    return r;
  };
  const at = async (id: string, create = false): Promise<FileSystemDirectoryHandle> =>
    (await base()).getDirectoryHandle(id, { create });
  const state = async (r: Folder): Promise<Access> =>
    ((await r.queryPermission?.({ mode: 'readwrite' })) ?? 'granted') === 'granted' ? 'ready' : 'ask';
  return {
    id: 'folder',
    label: o.label ?? 'A folder on this computer',
    about: o.about ?? 'Projects and media are ordinary files you can back up and move',
    icon: 'folder',
    // Browsers without this have no way to write into a folder, and none allow it inside another site's page.
    available() {
      if (o.folder) {
        return true;
      }
      if (typeof window === 'undefined' || !('showDirectoryPicker' in window)) {
        return false;
      }
      try {
        return window.top === window.self || window.top!.location.origin === window.location.origin;
      } catch {
        return false;
      }
    },
    async access() {
      const r = await recall();
      return r ? state(r) : 'none';
    },
    async connect(again) {
      const r = again ? null : await recall();
      if (r) {
        if ((await r.requestPermission?.({ mode: 'readwrite' })) === 'denied') {
          throw new Error(`The browser may not write to “${r.name}”`);
        }
        return;
      }
      const picked = await (
        window as unknown as { showDirectoryPicker(o: object): Promise<Folder> }
      ).showDirectoryPicker({ id: 'nle-projects', mode: 'readwrite', startIn: 'documents' });
      root = picked;
      looked = true;
      await keep(['folders'], 'readwrite', (t) => t('folders').put(picked, 'root')).catch(() => {});
    },
    where: () => root?.name,
    async list() {
      const out: ProjectInfo[] = [];
      for await (const [id, h] of (await base()).entries()) {
        if (h.kind === 'directory') {
          try {
            const f = await read(h as FileSystemDirectoryHandle, FILE);
            if (!f) {
              continue;
            }
            const p = JSON.parse(await f.text()) as { name?: string; updatedAt?: string };
            const image = await read(h as FileSystemDirectoryHandle, PICTURE);
            out.push({
              id,
              name: p.name ?? id,
              updatedAt: p.updatedAt ?? new Date(f.lastModified).toISOString(),
              thumbUri: picture(`f/${id}`, image),
            });
          } catch {
            /* Not one of ours, or damaged: leave it alone. */
          }
        }
      }
      return out.sort(newest);
    },
    async load(id) {
      const f = await read(await at(id), FILE);
      if (!f) {
        throw new Error('This project is no longer in the folder');
      }
      const p = JSON.parse(await f.text()) as {
        name: string;
        updatedAt?: string;
        version?: number;
        scene: unknown;
      };
      return {
        id,
        name: p.name,
        updatedAt: p.updatedAt,
        version: String(p.version ?? 0),
        scene: typeof p.scene === 'string' ? p.scene : JSON.stringify(p.scene),
      };
    },
    async save(p) {
      const dir = await at(p.id, true);
      const old = await read(dir, FILE);
      const was = old ? Number((JSON.parse(await old.text()) as { version?: number }).version ?? 0) : null;
      if (was !== null && p.version !== undefined && String(was) !== p.version) {
        throw conflict();
      }
      const version = (was ?? 0) + 1;
      let scene: unknown = p.scene;
      try {
        scene = JSON.parse(p.scene);
      } catch {
        /* Not JSON: kept as text. */
      }
      await write(
        dir,
        FILE,
        JSON.stringify({ name: p.name, updatedAt: new Date().toISOString(), version, scene }),
      );
      if (p.thumb) {
        await write(dir, PICTURE, p.thumb).catch(() => {});
      }
      return { version: String(version) };
    },
    async remove(id) {
      await (await base()).removeEntry(id, { recursive: true });
    },
    async reserve(name) {
      const stem =
        name
          .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
          .replace(/^[. ]+|[. ]+$/g, '')
          .slice(0, 80) || 'Untitled';
      const r = await base();
      for (let n = 1; ; n++) {
        const id = n === 1 ? stem : `${stem} ${n}`;
        try {
          await r.getDirectoryHandle(id);
        } catch (e) {
          if ((e as Error).name === 'NotFoundError') {
            return id;
          }
          if ((e as Error).name !== 'TypeMismatchError') {
            throw e;
          }
        }
      }
    },
    async put(id, file, data) {
      await write(await (await at(id, true)).getDirectoryHandle(MEDIA, { create: true }), file, data);
    },
    async url(id, file) {
      try {
        const f = await read(await (await at(id)).getDirectoryHandle(MEDIA), file);
        return f ? URL.createObjectURL(f) : null;
      } catch {
        return null;
      }
    },
  };
}

// --- a bucket ---
export interface S3Request {
  /** `LIST` asks for the names under `key`. */
  method: 'GET' | 'PUT' | 'DELETE' | 'LIST';
  key: string;
  type?: string;
}
export interface S3Options {
  /** Your route, or a function, that turns each request into a signed address. `s3Signer` from `@mixframe/sdk/server` is one. Keys never reach the page. */
  sign: string | ((requests: S3Request[]) => Promise<string[]>);
  /** Sent to the route. */
  headers?: HeadersSource;
  label?: string;
  about?: string;
}
const xhr = (url: string, data: Blob, o: { signal: AbortSignal; progress(v: number): void }): Promise<void> =>
  new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    if (data.type) {
      x.setRequestHeader('content-type', data.type);
    }
    x.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        o.progress(e.loaded / e.total);
      }
    };
    x.onload = () =>
      x.status >= 200 && x.status < 300 ? ok() : no(new Error(`The bucket refused the file (${x.status})`));
    x.onerror = () => no(new Error('The bucket could not be reached. Check that it allows this page (CORS)'));
    x.onabort = () => no(o.signal.reason);
    if (o.signal.aborted) {
      no(o.signal.reason);
      return;
    }
    o.signal.addEventListener('abort', () => x.abort(), { once: true });
    x.send(data);
  });
/** S3 and everything that speaks it: R2, B2, MinIO, Spaces, Wasabi. */
export function s3Place(o: S3Options): Place {
  const sign = async (...requests: S3Request[]): Promise<string[]> => {
    if (typeof o.sign === 'function') {
      return o.sign(requests);
    }
    const r = await fetch(o.sign, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await headersOf(o.headers)) },
      body: JSON.stringify({ requests }),
    });
    if (!r.ok) {
      throw await failure(r);
    }
    return ((await r.json()) as { urls: string[] }).urls;
  };
  const one = async (method: S3Request['method'], key: string, type?: string): Promise<string> =>
    (await sign({ method, key, ...(type ? { type } : {}) }))[0]!;
  const get = async (key: string): Promise<Response | null> => {
    const r = await fetch(await one('GET', key), { cache: 'no-store' });
    if (r.status === 404 || r.status === 403) {
      return null;
    }
    if (!r.ok) {
      throw new Error(`The bucket answered ${r.status}`);
    }
    return r;
  };
  const put = async (key: string, data: Blob): Promise<void> => {
    const r = await fetch(await one('PUT', key, data.type), {
      method: 'PUT',
      body: data,
      headers: { 'content-type': data.type },
    });
    if (!r.ok) {
      throw new Error(`The bucket refused the save (${r.status})`);
    }
  };
  const names = async (prefix: string): Promise<string[]> => {
    const r = await fetch(await one('LIST', prefix), { cache: 'no-store' });
    if (!r.ok) {
      throw new Error(`The bucket answered ${r.status}`);
    }
    return [
      ...new DOMParser().parseFromString(await r.text(), 'text/xml').querySelectorAll('Contents > Key'),
    ].map((k) => k.textContent!);
  };
  const json = (v: unknown): Blob => new Blob([JSON.stringify(v)], { type: 'application/json' });
  interface Info {
    name: string;
    updatedAt: string;
    version: number;
    thumb?: boolean;
  }
  const FILE = 'project.json';
  return {
    id: 's3',
    label: o.label ?? 'Cloud',
    about: o.about ?? 'Open your projects from any computer',
    icon: 'cloud',
    available: () => !!o.sign,
    async list() {
      const ids = (await names('index/'))
        .map((k) => /index\/([^/]+)\.json$/.exec(k)?.[1])
        .filter((x): x is string => !!x);
      const infos = await Promise.all(
        ids.map(async (id): Promise<ProjectInfo | null> => {
          try {
            const i = (await (await get(`index/${id}.json`))?.json()) as Info | undefined;
            return i
              ? {
                  id,
                  name: i.name,
                  updatedAt: i.updatedAt,
                  ...(i.thumb ? { thumbUri: await one('GET', `projects/${id}/${PICTURE}`) } : {}),
                }
              : null;
          } catch {
            return null;
          }
        }),
      );
      return infos.filter((i): i is ProjectInfo => !!i).sort(newest);
    },
    async load(id) {
      const r = await get(`projects/${id}/${FILE}`);
      if (!r) {
        throw new Error('This project is no longer in the cloud');
      }
      const p = (await r.json()) as Info & { scene: string };
      return { id, name: p.name, scene: p.scene, updatedAt: p.updatedAt, version: String(p.version) };
    },
    async save(p) {
      const old =
        p.version === undefined
          ? undefined
          : ((await (await get(`index/${p.id}.json`))?.json()) as Info | undefined);
      if (old && String(old.version) !== p.version) {
        throw conflict();
      }
      if (p.thumb) {
        await put(`projects/${p.id}/${PICTURE}`, p.thumb).catch(() => {});
      }
      const info: Info = {
        name: p.name,
        updatedAt: new Date().toISOString(),
        version: (old?.version ?? 0) + 1,
        ...(p.thumb || old?.thumb ? { thumb: true } : {}),
      };
      await put(`projects/${p.id}/${FILE}`, json({ ...info, scene: p.scene }));
      await put(`index/${p.id}.json`, json(info));
      return { version: String(info.version) };
    },
    async remove(id) {
      const keys = await names(`projects/${id}/`);
      const prefix = `projects/${id}/`;
      const urls = await sign(
        { method: 'DELETE', key: `index/${id}.json` },
        ...keys.map((k): S3Request => ({ method: 'DELETE', key: k.slice(k.indexOf(prefix)) })),
      );
      await Promise.all(urls.map((u) => fetch(u, { method: 'DELETE' })));
    },
    async reserve() {
      return `${Date.now().toString(36)}${short()}`;
    },
    async put(id, file, data, how) {
      const url = await one('PUT', `projects/${id}/${MEDIA}/${file}`, data.type);
      await xhr(url, data, how);
    },
    url: (id, file) => one('GET', `projects/${id}/${MEDIA}/${file}`),
  };
}
