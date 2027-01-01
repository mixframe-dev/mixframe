/** Removing the background of a picture on the person's own computer, with IS-Net. The picture doesn't leave the page. */
import { ProviderError } from '../../core/http';
import type { MediaRef } from '../../core/schema/fields';
import { addressOf, Downloaded, folderOf, ModelThread, withinReach } from '../model-thread';
import type { ProviderMap } from '../providers';

export interface BrowserCutoutOptions {
  /** A model on Hugging Face that finds the subject of a picture 1024 pixels square. Default: IS-Net for general use, Apache 2.0. */
  model?: string;
  /** Where the model lies: a folder with one folder for each model. Better your own copy than the default, Hugging Face. */
  models?: string;
  /** Where the files of ONNX Runtime lie. Default jsDelivr. */
  runtime?: string;
  /** Default `wasm`, which works everywhere. `webgpu` is quicker, with a model made for it. */
  device?: 'webgpu' | 'wasm';
  label?: string;
  /** The thread itself, for tests. */
  worker?: () => Worker;
}
const MODEL = 'Ko033/isnet-general-use-onnx';
const kept = new Downloaded('nle.cutout');

export const cutoutWithinReach = (o: BrowserCutoutOptions = {}): Promise<boolean> =>
  typeof Worker === 'undefined' || typeof WebAssembly === 'undefined'
    ? Promise.resolve(false)
    : withinReach(o.models, o.model ?? MODEL, kept);

export function browserCutout(o: BrowserCutoutOptions = {}): ProviderMap {
  const model = o.model ?? MODEL;
  const device = o.device ?? 'wasm';
  const key = `${addressOf(o.models, model)}#${device}`;
  const thread = new ModelThread({
    name: 'The model for cutting out',
    load: {
      task: 'cutout',
      model,
      device,
      from: folderOf(o.models),
      dtype: device === 'webgpu' ? 'fp16' : 'q8',
    },
    runtime: o.runtime,
    worker: o.worker,
    onReady: () => kept.add(key),
  });
  return {
    'background-removal': {
      id: 'isnet',
      label: o.label ?? 'On this computer',
      description: 'Runs on this computer. The picture doesn’t leave the page.',
      local: true,
      concurrency: 1,
      retries: 0,
      timeout: 600,
      setup: async () =>
        kept.has(key) || thread.busy
          ? null
          : {
              bytes: device === 'webgpu' ? 88e6 : 44e6,
              about: 'The model that finds the subject is kept for next time.',
            },
      run: async ({ image }: { image: MediaRef }, ctx) => {
        try {
          const blob = image.blob ?? (await (await fetch(image.uri, { signal: ctx.signal })).blob());
          const picture = await createImageBitmap(blob).catch(() => {
            throw new ProviderError('The picture could not be read here');
          });
          await thread.start(ctx);
          ctx.signal.throwIfAborted();
          ctx.progress(undefined, 'Finding the subject');
          const file = await thread.ask<Blob>({ picture }, [picture]);
          ctx.signal.throwIfAborted();
          return { outputs: [{ blob: file, mimeType: 'image/png' }], model };
        } finally {
          thread.rest();
        }
      },
    },
  };
}
