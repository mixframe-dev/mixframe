/** `mixframe render` and `mixframe render-server`. */
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseTable } from '../../scene/templates/templates';
import { readWatermark, type Watermark, type WatermarkOptions } from '../../scene/watermark';
import { createRenderer, type RenderOptions } from './renderer';
import { createHandler, toNode } from '../server';

const FORMATS: Record<string, RenderOptions['mimeType']> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
};
export const RENDER_HELP = `
  mixframe render <project.json> [-o film.mp4]   export a saved project; the ending picks the format
      --height 1080        size of the finished picture        --fps 30
      --values data.csv    one file for each line (.json too)  --media <folder>  where relative files are
      --watermark <text or picture>                     over everything; see also NLE_WATERMARK
      --watermark-position bottom-right  --watermark-size 0.18  --watermark-opacity 0.6
      --jobs 2             exports at the same time            --allow <host>    reach a private address
  mixframe render-server [--port 8787]            the editor’s Export button, on a server (set RENDER_TOKEN)`;
function read(args: string[]): {
  free: string[];
  get(name: string): string | undefined;
  all(name: string): string[];
} {
  const free: string[] = [];
  const named = new Map<string, string[]>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith('-')) {
      const k = a.replace(/^-+/, '').replace(/^o$/, 'out');
      named.set(k, [...(named.get(k) ?? []), args[++i] ?? '']);
    } else {
      free.push(a);
    }
  }
  return { free, get: (n) => named.get(n)?.at(-1), all: (n) => named.get(n) ?? [] };
}
/** From the command line, or else the environment. `NLE_WATERMARK` may hold JSON with all the settings. */
function markOf(a: ReturnType<typeof read>): Watermark | null {
  const given = a.get('watermark') ?? process.env.NLE_WATERMARK;
  if (!given?.trim()) {
    return null;
  }
  let o: WatermarkOptions;
  try {
    o = given.trim().startsWith('{') ? (JSON.parse(given) as WatermarkOptions) : readWatermark(given)!;
  } catch {
    throw new Error('The watermark’s settings are not valid JSON');
  }
  const num = (k: string): number | undefined => {
    const v = a.get(`watermark-${k}`) ?? process.env[`NLE_WATERMARK_${k.toUpperCase()}`];
    return v === undefined ? undefined : Number(v);
  };
  const position = a.get('watermark-position') ?? process.env.NLE_WATERMARK_POSITION;
  const size = num('size');
  const opacity = num('opacity');
  return readWatermark({
    ...o,
    ...(position ? { position: position as WatermarkOptions['position'] } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(opacity !== undefined ? { opacity } : {}),
  });
}
export async function renderCommand(args: string[]): Promise<number> {
  const a = read(args);
  const file = a.free[0];
  if (!file) {
    console.error(RENDER_HELP);
    return 1;
  }
  const out = resolve(a.get('out') ?? 'film.mp4');
  const end = extname(out).toLowerCase();
  const mimeType = FORMATS[end];
  if (!mimeType) {
    console.error(`${end || out} is not a format this makes. Use ${Object.keys(FORMATS).join(', ')}`);
    return 1;
  }
  const scene = await readFile(file, 'utf8');
  const table = a.get('values');
  const text = table ? await readFile(table, 'utf8') : null;
  const rows: (Record<string, unknown> | undefined)[] =
    text === null
      ? [undefined]
      : table!.endsWith('.json')
        ? [JSON.parse(text)].flat()
        : parseTable(text).map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '')));
  const jobs = Math.max(1, Number(a.get('jobs') ?? 1));
  const height = Number(a.get('height')) || undefined;
  const framerate = Number(a.get('fps')) || undefined;
  const renderer = await createRenderer({
    media: a.get('media') ?? dirname(resolve(file)),
    watermark: markOf(a),
    concurrency: jobs,
    allowHosts: a.all('allow'),
  });
  const stop = new AbortController();
  let failed = 0;
  let last = '';
  process.once('SIGINT', () => stop.abort(new Error('Stopped')));
  await mkdir(dirname(out), { recursive: true });
  try {
    const taken = new Set<string>();
    await Promise.all(
      rows.map(async (row, i) => {
        // A column that only names the file isn't part of the template.
        const { filename, ...values } = (row ?? {}) as Record<string, unknown>;
        const stem =
          String(filename ?? `${basename(out, end)}-${i + 1}`)
            .replace(/[^\w .-]+/g, '-')
            .replace(/^\.+/, '')
            .replace(/\.\w{2,4}$/, '') || String(i + 1);
        let name = stem;
        for (let n = 2; taken.has(name); n++) {
          name = `${stem}-${n}`;
        }
        taken.add(name);
        const to = rows.length === 1 && !filename ? out : join(dirname(out), `${name}${end}`);
        try {
          const f = await renderer.render(
            {
              scene,
              options: {
                mimeType,
                ...(height ? { targetHeight: height } : {}),
                ...(framerate ? { framerate } : {}),
              },
              ...(row ? { values } : {}),
            },
            {
              signal: stop.signal,
              progress: (v) => {
                const line = `${basename(to)}  ${Math.round(v * 100)}%`;
                if (process.stdout.isTTY && line !== last) {
                  last = line;
                  process.stdout.write(`\r${line}\x1b[K`);
                }
              },
            },
          );
          await copyFile(f.path, to);
          await f.remove();
          console.log(`${process.stdout.isTTY ? '\r' : ''}${to}  ${(f.size / 1e6).toFixed(1)} MB`);
        } catch (e) {
          failed++;
          console.error(`${process.stdout.isTTY ? '\r' : ''}${basename(to)}  ${(e as Error).message}`);
        }
      }),
    );
  } finally {
    await renderer.close();
  }
  return failed ? 1 : 0;
}
export async function renderServer(args: string[]): Promise<void> {
  const a = read(args);
  const port = Number(a.get('port') ?? process.env.PORT ?? 8787);
  const token = process.env.RENDER_TOKEN;
  const origin = process.env.RENDER_ORIGIN ?? '';
  const address = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
  const keep = join(tmpdir(), 'nle-rendered');
  if (!token || token.length < 16) {
    console.error(
      'Set RENDER_TOKEN to a secret of at least 16 characters. The editor sends it as "Authorization: Bearer …"',
    );
    process.exit(1);
  }
  await rm(keep, { recursive: true, force: true });
  await mkdir(keep, { recursive: true });
  const renderer = await createRenderer({
    concurrency: Number(process.env.RENDER_JOBS ?? 1),
    media: a.get('media'),
    watermark: markOf(a),
    allowHosts: a.all('allow'),
    gpu: process.env.RENDER_GPU === '1',
  });
  const same = (x: string): boolean => {
    const p = Buffer.from(x);
    const q = Buffer.from(`Bearer ${token}`);
    return p.length === q.length && timingSafeEqual(p, q);
  };
  const api = toNode(
    createHandler({
      authorize: (r) => (same(r.headers.get('authorization') ?? '') ? { id: 'editor' } : null),
      render: renderer.run,
      storage: () => ({
        upload: async (f) => {
          const name = `${randomUUID()}${Object.entries(FORMATS).find(([, t]) => t === f.type)?.[0] ?? ''}`;
          await writeFile(join(keep, name), Buffer.from(await f.arrayBuffer()));
          return { uri: `${address}/files/${name}` };
        },
      }),
    }),
  );
  const tidy = async (): Promise<void> => {
    for (const f of await readdir(keep)) {
      const s = await stat(join(keep, f)).catch(() => null);
      if (s && Date.now() - s.mtimeMs > 24 * 36e5) {
        await rm(join(keep, f), { force: true });
      }
    }
  };
  setInterval(() => void tidy().catch(() => {}), 36e5).unref();
  const server = createServer((req, res) => {
    if (origin) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-headers', 'authorization, content-type, range');
      res.setHeader('vary', 'origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200).end('ok');
      return;
    }
    // The name can't be guessed, and the file is gone after a day.
    const name = /^\/files\/([\w-]{36}\.\w{3,4})$/.exec(req.url ?? '')?.[1];
    if (name) {
      stat(join(keep, name)).then(
        (s) => {
          res.writeHead(200, {
            'content-type': FORMATS[extname(name)] ?? 'application/octet-stream',
            'content-length': s.size,
            'x-content-type-options': 'nosniff',
          });
          createReadStream(join(keep, name)).pipe(res);
        },
        () => res.writeHead(404).end(),
      );
      return;
    }
    void api(req, res);
  }).listen(port, () => console.log(`Rendering on ${address}`));
  for (const s of ['SIGINT', 'SIGTERM'] as const) {
    process.once(s, () => {
      server.close();
      void renderer.close().then(() => process.exit(0));
    });
  }
}
