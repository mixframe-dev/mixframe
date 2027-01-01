import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { readFile, stat } from 'node:fs/promises';
import { createServer, request as ask, type Server } from 'node:http';
import { connect, isIP, type AddressInfo } from 'node:net';
import { resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isPrivate } from '../../node/network';
import type { WatermarkOptions } from '../../scene/watermark';
import { typeOfFile } from './file-types';
import type { RenderEngine, RendererOptions, RenderJob, RenderOptions } from './renderer';

/** All of Chrome's traffic goes through here, where the address that is checked is the one that is used. */
function gate(allowed: ReadonlySet<string>): Server {
  const find = async (host: string): Promise<string> => {
    const name = host.replace(/^\[|\]$/g, '');
    const ip = isIP(name) ? name : (await lookup(name)).address;
    if (isPrivate(ip) && !allowed.has(name)) {
      throw new Error('private');
    }
    return ip;
  };
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const u = new URL(req.url ?? '');
        const ip = await find(u.hostname);
        const out = ask(
          {
            host: ip,
            port: u.port || 80,
            method: req.method,
            path: u.pathname + u.search,
            headers: { ...req.headers, host: u.host },
          },
          (r) => {
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          },
        );
        out.on('error', () => res.destroy());
        req.pipe(out);
      } catch {
        res.writeHead(403).end();
      }
    })();
  });
  server.on('connect', (req, client, head) => {
    client.on('error', () => client.destroy());
    void (async () => {
      try {
        const m = /^(.*):(\d+)$/.exec(req.url ?? '')!;
        const ip = await find(m[1]!);
        const far = connect(Number(m[2]), ip, () => {
          client.write('HTTP/1.1 200 OK\r\n\r\n');
          if (head.length) {
            far.write(head);
          }
          far.pipe(client);
          client.pipe(far);
        });
        far.on('error', () => client.destroy());
        client.on('close', () => far.destroy());
      } catch {
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      }
    })();
  });
  return server;
}
const listen = (s: Server): Promise<number> =>
  new Promise((ok, no) => {
    s.once('error', no);
    s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port));
  });

/** Draws in a headless Chrome. Needs `playwright-core` and Chrome itself: Chromium builds without H.264 can only make WebM. */
export async function createChromeEngine(o: RendererOptions): Promise<RenderEngine> {
  const near = [
    './mixframe.standalone.js',
    '../mixframe.standalone.js',
    '../../../dist/mixframe.standalone.js',
  ].map((x) => fileURLToPath(new URL(x, import.meta.url)));
  const bundle = o.bundle ?? near.find((x) => existsSync(x)) ?? near[0]!;
  if (!existsSync(bundle)) {
    throw new Error(`The editor’s standalone file is not at ${bundle}. Pass its place as \`bundle\``);
  }
  // By a name in a variable, so bundlers leave it alone and it is only needed by those who render.
  const load = (name: string): Promise<{ chromium: { launch(o: unknown): Promise<any> } }> =>
    import(/* @vite-ignore */ name);
  const { chromium } = await load('playwright-core')
    .catch(() => load('playwright'))
    .catch(() => {
      throw new Error('Rendering needs Playwright: npm install playwright-core');
    });
  const folder = o.media ? resolve(o.media) : null;
  const waiting = new Map<string, { path: string; done(): void }>();
  const secret = randomUUID();
  const files = createServer((req, res) => {
    void (async () => {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      // Only this renderer's own page may read or write here.
      if (!path.startsWith(`/${secret}/`)) {
        res.writeHead(404).end();
        return;
      }
      const rest = path.slice(secret.length + 2);
      if (req.method === 'POST' && rest.startsWith('out/')) {
        const id = rest.slice(4);
        const job = waiting.get(id);
        if (!job) {
          res.writeHead(404).end();
          return;
        }
        await pipeline(req, createWriteStream(job.path));
        job.done();
        res.writeHead(204).end();
        return;
      }
      if (rest === '') {
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end('<!doctype html><meta charset="utf-8"><title>Render</title>');
        return;
      }
      if (rest === 'editor.js') {
        res.writeHead(200, { 'content-type': 'text/javascript' }).end(await readFile(bundle));
        return;
      }
      const file = folder && rest.startsWith('media/') ? resolve(folder, rest.slice(6)) : null;
      if (!file || !file.startsWith(folder! + sep)) {
        res.writeHead(404).end();
        return;
      }
      const { size } = await stat(file);
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      const start = Number(m?.[1] ?? 0);
      const end = Math.min(size - 1, m?.[2] ? Number(m[2]) : size - 1);
      res.writeHead(m ? 206 : 200, {
        'content-type': typeOfFile(file) ?? 'application/octet-stream',
        'accept-ranges': 'bytes',
        'content-length': Math.max(0, end - start + 1),
        ...(m ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        await pipeline(createReadStream(file, { start, end }), res);
      }
    })().catch(() => {
      if (!res.headersSent) {
        res.writeHead(404);
      }
      res.end();
    });
  });
  const proxy = gate(new Set(['127.0.0.1', ...(o.allowHosts ?? [])]));
  const [port, through] = await Promise.all([listen(files), listen(proxy)]);
  const base = `http://127.0.0.1:${port}/${secret}/`;
  const path = o.executablePath ?? process.env.CHROME_PATH;
  let browser: any = null;
  let opening: Promise<any> | null = null;
  const open = async (): Promise<any> => {
    if (browser?.isConnected()) {
      return browser;
    }
    opening ??= chromium
      .launch({
        ...(path ? { executablePath: path } : { channel: 'chrome' }),
        args: [
          '--disable-web-security',
          '--autoplay-policy=no-user-gesture-required',
          '--disable-dev-shm-usage',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          `--proxy-server=127.0.0.1:${through}`,
          '--proxy-bypass-list=<-loopback>',
          ...(o.gpu ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
          ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
          ...(o.args ?? []),
        ],
      })
      .then((b: any) => {
        browser = b;
        return b;
      })
      .finally(() => {
        opening = null;
      });
    return opening;
  };
  const render = async (job: RenderJob): Promise<string> => {
    const { signal, progress } = job;
    const id = randomUUID();
    let context: any = null;
    try {
      context = await (await open()).newContext({ viewport: { width: 640, height: 360 } });
      const page = await context.newPage();
      let kept = false;
      waiting.set(id, { path: job.output, done: () => (kept = true) });
      await page.exposeFunction('nleProgress', progress);
      await page.goto(base);
      const work_ = page.evaluate(
        async ([scene, options, values, base, id, watermark]: [
          string,
          RenderOptions,
          Record<string, unknown> | null,
          string,
          string,
          WatermarkOptions | null,
        ]) => {
          const { CreativeEngine } = (await import(/* @vite-ignore */ `${base}editor.js`)) as {
            CreativeEngine: any;
          };
          const engine = await CreativeEngine.init({ baseURL: `${base}media/`, watermark });
          const type = options.mimeType ?? 'video/mp4';
          const tell = (globalThis as any).nleProgress as (v: number) => void;
          await engine.scene.loadFromString(scene);
          if (values) {
            await engine.edits.templates.fill(values);
          }
          const p = engine.scene.getCurrentPage();
          const B = engine.block;
          let last = 0;
          const blob: Blob = type.startsWith('audio/')
            ? await B.exportAudio(p, options)
            : type.startsWith('image/') && type !== 'image/gif'
              ? await B.export(p, options)
              : await B.exportVideo(p, {
                  ...options,
                  mimeType: type,
                  onProgress: (_r: number, done: number, all: number) => {
                    if (performance.now() - last > 250 || done === all) {
                      last = performance.now();
                      tell(done / all);
                    }
                  },
                });
          const r = await fetch(`${base}out/${id}`, { method: 'POST', body: blob });
          if (!r.ok) {
            throw new Error('The finished file could not be kept');
          }
          return blob.type || type;
        },
        [job.scene, job.options, job.values, base, id, job.watermark],
      ) as Promise<string>;
      const halted = new Promise<never>((_, no) =>
        signal.addEventListener('abort', () => no(signal.reason), { once: true }),
      );
      const mimeType = await Promise.race([work_, halted]).catch((e: Error) => {
        work_.catch(() => {});
        throw new Error(e.message.replace(/^page\.evaluate: (\w*Error: )?/, '').split('\n')[0], { cause: e });
      });
      if (!kept) {
        throw new Error('The export finished without a file');
      }
      return mimeType;
    } finally {
      waiting.delete(id);
      await context?.close().catch(() => {});
    }
  };
  return {
    render,
    async close() {
      await browser?.close().catch(() => {});
      files.closeAllConnections();
      proxy.closeAllConnections();
      files.close();
      proxy.close();
    },
  };
}
