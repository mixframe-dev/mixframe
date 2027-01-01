/** Projects as files on the disk, for the editor's list of places. Footage is used where it lies. */
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { Connection, ExportTarget, Place } from '../src/index';

interface Info {
  id: string;
  name: string;
  updatedAt: string;
  kind: string;
  thumb?: string;
  shot?: number;
}
interface Loaded {
  id: string;
  name: string;
  scene: string;
  version: string;
  missing: string[];
}
/** A file the person chose. The page knows its address, never its path. */
export interface Chosen {
  uri: string;
  name: string;
  size: number;
  type: string;
}

/** Phones and tablets can't read other places again later, so what is chosen there is copied into the project. */
export const phone =
  /iPhone|iPad|Android/.test(navigator.userAgent) ||
  (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export async function ask<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    const p = e as { code?: string; message?: string };
    throw Object.assign(new Error(p.message ?? String(e)), p.code ? { code: p.code } : {});
  }
}

/** Which editor a project is for. */
export const kindOf = (id: string): Promise<string> => ask('kind', { id });

const PART = 4 * 1024 * 1024;
const put = async (key: string, data: Uint8Array | ArrayBuffer, at: number): Promise<void> => {
  await invoke('put', data as Uint8Array, { headers: { key, at: String(at) } });
};
/** An address the page can read. The name comes last in the path, as many parts of the editor go by its ending. */
const at = (path: string, stamp?: number): string =>
  `${convertFileSrc(path.split(/[\\/]/).pop()!, 'disk')}?path=${encodeURIComponent(path)}${stamp ? `&at=${stamp}` : ''}`;
/** `file:///Volumes/Card/A001.mov` as such an address. */
export const reading = (uri: string): string | undefined => {
  if (!uri.startsWith('file:///')) {
    return undefined;
  }
  const p = decodeURIComponent(new URL(uri).pathname);
  return at(/^\/[A-Za-z]:\//.test(p) ? p.slice(1).replaceAll('/', '\\') : p);
};

const chosen = new WeakMap<File, Chosen>();
/** Stands for a file that stays on the disk. The editor hands it to `link`, and nothing is read into memory. */
export const standIn = (c: Chosen): File => {
  const f = new File([], c.name, { type: c.type });
  Object.defineProperty(f, 'size', { value: c.size });
  // Those that need what is in it, such as Photoshop files, get it from the disk, a piece at a time.
  const read = async (): Promise<ArrayBuffer> => {
    const parts: ArrayBuffer[] = [];
    for (let i = 0; i < c.size; i += PART) {
      const range = `bytes=${i}-${Math.min(c.size, i + PART) - 1}`;
      const r = await fetch(reading(c.uri)!, { headers: { range } });
      if (!r.ok) {
        throw new Error('The file could not be read');
      }
      parts.push(await r.arrayBuffer());
    }
    return new Blob(parts).arrayBuffer();
  };
  Object.defineProperty(f, 'arrayBuffer', { value: read });
  Object.defineProperty(f, 'text', { value: async () => new TextDecoder().decode(await read()) });
  chosen.set(f, c);
  return f;
};

/** The projects of one editor. */
export function diskPlace(kind: string, on: { missing(uris: string[]): void }): Place {
  let base = '';
  return {
    id: 'disk',
    label: phone ? 'On this device' : 'This computer',
    about: phone
      ? 'You will find your projects in the Files app'
      : 'Projects are files on your disk. Footage stays where it is',
    icon: 'folder',
    removal: phone
      ? 'The project and the media kept with it are gone for good.'
      : 'The project moves to the trash, with what was recorded or generated for it. Your footage stays where it is.',
    available: () => true,
    async access() {
      base = await ask('base');
      return 'ready';
    },
    async connect(again) {
      if (again) {
        base = await ask('choose_base');
      }
    },
    where: () => (phone ? undefined : base.split(/[\\/]/).pop() || undefined),
    async list() {
      return (await ask<Info[]>('list'))
        .filter((p) => p.kind === kind)
        .map(({ thumb, shot, kind: _kind, ...p }) => ({
          ...p,
          ...(thumb ? { thumbUri: at(thumb, shot) } : {}),
        }));
    },
    async load(id) {
      const { missing, ...p } = await ask<Loaded>('load', { id });
      if (missing.length) {
        on.missing(missing);
      }
      return p;
    },
    async save({ thumb, ...p }) {
      return ask('save', {
        project: { ...p, kind, thumb: thumb ? [...new Uint8Array(await thumb.arrayBuffer())] : null },
      });
    },
    remove: (id) => ask('remove', { id }),
    reserve: (name) => ask('reserve', { name }),
    pick: () => ask('pick_project'),
    resolve: reading,
    async link(file, project) {
      const c = chosen.get(file);
      if (!c) {
        return null;
      }
      if (!phone) {
        return c.uri;
      }
      const dot = c.name.lastIndexOf('.');
      const name = `${c.name
        .slice(0, dot)
        .replace(/[^\p{L}\p{N}_-]+/gu, '-')
        .slice(0, 60)}-${crypto.randomUUID().slice(0, 6)}${c.name.slice(dot).toLowerCase()}`;
      await ask('adopt', { id: await project(), uri: c.uri, name });
      return `project:${name}`;
    },
    async put(id, file, data, { signal, progress }) {
      const key = await ask<string>('open_own', { id, name: file });
      try {
        for (let i = 0; i < data.size; i += PART) {
          signal.throwIfAborted();
          await put(key, await data.slice(i, i + PART).arrayBuffer(), i);
          progress(Math.min(1, (i + PART) / data.size));
        }
        await ask('close', { key });
      } catch (e) {
        await ask('discard', { key });
        throw e;
      }
    },
    async url(id, file) {
      const p = await ask<string | null>('own', { id, name: file });
      return p ? at(p) : null;
    },
  };
}
/** The system's own window for choosing media, instead of the page's: it says where a file is. */
export const pickMedia = async (kinds: string[], many: boolean): Promise<File[]> =>
  (await ask<Chosen[]>('pick_media', { kinds, many })).map(standIn);

/** Asks where an export goes, then writes it there while it is made. */
export async function exportTo(name: string): Promise<ExportTarget | null> {
  const to = await ask<[string, string] | null>('open_export', { name });
  if (!to) {
    return null;
  }
  const [key, file] = to;
  return {
    stream: new WritableStream<{ data: Uint8Array; position: number }>({
      write: ({ data, position }) => put(key, data, position),
      close: () => ask('close', { key }),
      abort: () => ask('discard', { key }),
    }),
    discard: () => ask('discard', { key }),
    ...(phone ? {} : { show: () => void ask('show', { file }) }),
  };
}
const SERVICES = ['huggingface', 'openai', 'anthropic', 'gemini', 'openrouter', 'litellm'];
/** Keys for AI services, in the system's own safe. */
export const safe = {
  load: async (): Promise<Connection[]> =>
    (await ask<string[]>('keys', { services: SERVICES })).map((s) => JSON.parse(s) as Connection),
  save: (list: Connection[]): Promise<void> =>
    ask('keep_keys', { services: SERVICES, list: list.map((c) => [c.service, JSON.stringify(c)]) }),
};
