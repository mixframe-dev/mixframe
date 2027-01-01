/**
 * Example backend with no framework and no database: models as placeholders, files and projects on disk.
 * Run it with `node examples/server.ts` (Node 22.18 or later), then connect with
 * `Mixframe.create('#editor', { ...(await connectBackend('http://localhost:8787/api/editor')) })`.
 * Replace `authorize` before anyone else can reach it.
 */
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createHandler, ProviderError, toNode } from '@mixframe/sdk/server';

const root = join(process.cwd(), 'data');
const files = join(root, 'files');
const projects = join(root, 'projects');
const port = 8787;
await mkdir(files, { recursive: true });
await mkdir(projects, { recursive: true });
/** Names come from callers, so only plain ones reach the disk. */
const safe = (id: string): string => {
  if (!/^[\w-]{1,80}$/.test(id)) {
    throw new TypeError('That is not a valid id');
  }
  return id;
};

const handler = createHandler({
  basePath: '/api/editor',
  // Look up the session here. Returning a fixed person is only fine on your own computer.
  authorize: () => ({ id: 'local' }),
  providers: {
    'text-to-image': {
      id: 'mine',
      label: 'My image model',
      inputs: {
        prompt: { type: 'string', title: 'Prompt', required: true, multiline: true },
        size: { type: 'string', title: 'Size', enum: ['1024x1024', '1536x1024'], default: '1536x1024' },
      },
      run: async ({ prompt, size }, { signal }) => {
        if (!process.env.IMAGE_URL) {
          throw new ProviderError('Set IMAGE_URL to your image service');
        }
        const r = await fetch(process.env.IMAGE_URL, {
          method: 'POST',
          signal,
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${process.env.IMAGE_KEY ?? ''}`,
          },
          body: JSON.stringify({ prompt, size }),
        });
        if (!r.ok) {
          throw new ProviderError('The image service refused the request', {
            retryable: r.status >= 500 || r.status === 429,
          });
        }
        return {
          outputs: [{ blob: await r.blob(), mimeType: r.headers.get('content-type') ?? 'image/png' }],
        };
      },
    },
  },
  storage: () => ({
    upload: async (file) => {
      const id = randomUUID();
      await writeFile(join(files, id), Buffer.from(await file.arrayBuffer()));
      await writeFile(join(files, `${id}.type`), file.type);
      return { uri: `http://localhost:${port}/files/${id}` };
    },
  }),
  projects: () => {
    const read = async (id: string) =>
      JSON.parse(
        await readFile(join(projects, `${safe(id)}.json`), 'utf8').catch(() => {
          throw Object.assign(new Error(), { code: 'not_found' });
        }),
      );
    return {
      load: read,
      list: async () =>
        Promise.all(
          (await readdir(projects)).map(async (f) => {
            const { id, name, updatedAt } = await read(f.replace('.json', ''));
            return { id, name, updatedAt };
          }),
        ),
      save: async ({ id, name, scene, version }) => {
        if (id && (await read(id)).version !== version) {
          throw Object.assign(new Error(), { code: 'conflict' });
        }
        const next = {
          id: id ?? randomUUID(),
          name,
          scene,
          version: randomUUID(),
          updatedAt: new Date().toISOString(),
        };
        await writeFile(join(projects, `${safe(next.id)}.json`), JSON.stringify(next));
        return next;
      },
    };
  },
});
const api = toNode(handler);
createServer(async (req, res) => {
  res.setHeader('access-control-allow-origin', 'http://localhost:5173');
  res.setHeader('access-control-allow-headers', 'content-type, authorization, range');
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE');
  res.setHeader('access-control-expose-headers', 'content-range, accept-ranges');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const file = /^\/files\/([\w-]+)$/.exec(req.url ?? '')?.[1];
  if (!file) {
    await api(req, res);
    return;
  }
  try {
    const { size } = await stat(join(files, file));
    const type = await readFile(join(files, `${file}.type`), 'utf8');
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = Number(m?.[1] ?? 0);
    const end = Math.min(size - 1, m?.[2] ? Number(m[2]) : size - 1);
    res.writeHead(m ? 206 : 200, {
      'content-type': type,
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      'x-content-type-options': 'nosniff',
      ...(m ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    createReadStream(join(files, file), { start, end }).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/api/editor`));
