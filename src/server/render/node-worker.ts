/** The process that makes one export in Node, then ends. */
import { open, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { StreamTargetChunk } from 'mediabunny';
import { CreativeEngine } from '../../engine/creative-engine';
import { installNode } from '../../node';
import type { RenderJob } from './renderer';

export interface WorkerTask extends Omit<RenderJob, 'signal' | 'progress'> {
  media: string | null;
  allowHosts: string[];
}
export type WorkerMessage = { progress: number } | { error: string } | { mimeType: string };

const tell = (message: WorkerMessage): Promise<void> =>
  new Promise((done) => process.send!(message, () => done()));

/** Films go to the disk while they are made, so their length doesn't matter. */
async function fileStream(path: string): Promise<WritableStream<StreamTargetChunk>> {
  const file = await open(path, 'w');
  return new WritableStream({
    async write({ data, position }) {
      await file.write(data, 0, data.byteLength, position);
    },
    close: () => file.close(),
    abort: () => file.close(),
  });
}

async function run({
  scene,
  options,
  values,
  watermark,
  output,
  media,
  allowHosts,
}: WorkerTask): Promise<string> {
  installNode({ document: true, files: media ?? false, publicOnly: { except: allowHosts } });
  const baseURL = pathToFileURL(`${media ?? '/nowhere'}/`).href;
  const engine = await CreativeEngine.init({ baseURL, watermark });
  await engine.scene.loadFromString(scene);
  if (values) {
    await engine.edits.templates.fill(values as never);
  }
  const page = engine.scene.getCurrentPage()!;
  const { mimeType = 'video/mp4', ...rest } = options;
  let last = 0;
  const onProgress = (_drawn: number, done: number, all: number): void => {
    if (performance.now() - last > 250 || done === all) {
      last = performance.now();
      void tell({ progress: done / all });
    }
  };
  if (mimeType === 'video/mp4' || mimeType === 'video/webm') {
    const to = await fileStream(output);
    await engine.block.exportVideo(page, { ...rest, mimeType, to, onProgress });
    return mimeType;
  }
  let blob: Blob;
  if (mimeType === 'image/gif') {
    blob = await engine.block.exportVideo(page, { ...rest, mimeType, onProgress });
  } else if (mimeType.startsWith('audio/')) {
    blob = await engine.block.exportAudio(page, { ...rest, mimeType: mimeType as 'audio/wav' });
  } else {
    blob = await engine.block.export(page, { ...rest, mimeType: mimeType as 'image/png' });
  }
  await writeFile(output, blob.stream());
  return blob.type || mimeType;
}

process.once('message', (task: WorkerTask) => {
  void run(task)
    .then((mimeType) => tell({ mimeType }))
    .catch((error: Error) => tell({ error: error.message }))
    .then(() => process.exit(0));
});
