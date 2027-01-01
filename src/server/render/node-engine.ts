import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RenderEngine, RendererOptions } from './renderer';
import type { WorkerMessage, WorkerTask } from './node-worker';

const PACKAGES = ['gl', '@napi-rs/canvas', 'node-web-audio-api', '@mediabunny/server', 'node-av', 'linkedom'];
const { resolve: find } = createRequire(import.meta.url);
/** Whether everything that stands in for a browser is there. */
export const nodeEngineInstalled = (): boolean =>
  PACKAGES.every((name) => {
    try {
      find(name);
      return true;
    } catch {
      return false;
    }
  });

/** Draws in Node, without a browser. Each export has a process of its own, so one that fails or hangs harms no other. */
export async function createNodeEngine(o: RendererOptions): Promise<RenderEngine> {
  const places = ['./render-worker.js', '../render-worker.js'].map((x) =>
    fileURLToPath(new URL(x, import.meta.url)),
  );
  const worker = places.find((x) => existsSync(x)) ?? places[0]!;
  const media = o.media ? resolve(o.media) : null;
  // Whatever a scene is up to, it has no business with the server's password.
  const { RENDER_TOKEN: _, ...env } = process.env;
  return {
    render: ({ signal, progress, ...job }) =>
      new Promise((done, fail) => {
        signal.throwIfAborted();
        const child = fork(worker, { env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        let said = '';
        const stop = (): void => {
          child.kill('SIGKILL');
          fail(signal.reason);
        };
        signal.addEventListener('abort', stop, { once: true });
        child.stderr!.on('data', (text) => {
          said = (said + String(text)).slice(-2000);
        });
        child.on('message', (message: WorkerMessage) => {
          if ('progress' in message) {
            progress(message.progress);
          } else if ('error' in message) {
            fail(new Error(message.error));
          } else {
            done(message.mimeType);
          }
        });
        child.on('error', fail);
        child.on('exit', (code) => {
          signal.removeEventListener('abort', stop);
          // After a result this changes nothing.
          fail(new Error(`The export stopped unexpectedly (${code})`, { cause: said }));
        });
        const task: WorkerTask = { ...job, media, allowHosts: [...(o.allowHosts ?? [])] };
        child.send(task);
      }),
    close: async () => {},
  };
}
