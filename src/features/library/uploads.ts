import { EngineError } from '../../core/errors';
import { report } from '../../editor/components/builder';
import type { DropPoint, FileOpener } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import { isLottie } from '../../media/lottie';
import type { AssetDefinition } from '../../scene/api/asset';

export async function upload(sdk: Mixframe, sourceId: string, file: File): Promise<AssetDefinition> {
  const note = sdk.ui.showNotification({ type: 'loading', message: `Adding ${file.name}` });
  try {
    const definition = await sdk.actions.run<AssetDefinition>(
      'uploadFile',
      file,
      (p: number) =>
        sdk.ui.updateNotification(note, {
          message: `Uploading ${file.name}  ${Math.round(p * (p > 1 ? 1 : 100))}%`,
        }),
      { sourceId },
    );
    sdk.engine.asset.addAssetToSource(sourceId, definition);
    return definition;
  } finally {
    sdk.ui.dismissNotification(note);
  }
}

export async function uploadTo(sdk: Mixframe, sourceId: string, files: File[]): Promise<void> {
  for (const f of files) {
    try {
      await upload(sdk, sourceId, f);
    } catch (e) {
      report(sdk, e);
    }
  }
}

export const KINDS: Record<string, string> = {
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  m4v: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  ogg: 'audio',
  flac: 'audio',
};

/** Keep a file in one of the upload sources and put it to use. */
async function add(sdk: Mixframe, source: string, file: File): Promise<void> {
  const { asset, editor } = sdk.engine;
  if (!asset.findAllSources().includes(source)) {
    throw new EngineError(`${file.name} can't be added: that kind of file isn't supported here`);
  }
  const { id, meta } = await upload(sdk, source, file);
  await asset.apply(source, (await asset.fetchAsset(source, id)) ?? { id, label: file.name, meta });
  editor.addUndoStep();
}

/** Animations made with Lottie. A plain one is a .json file like others, so it has to be read. */
export const openLottie: FileOpener = {
  accepts: async (file, ext) => ext === 'lottie' || (ext === 'json' && isLottie(await json(file))),
  open: (sdk, file) => add(sdk, 'ly.img.image.upload', file),
};
const json = async (file: File): Promise<unknown> => {
  try {
    return JSON.parse(await file.text());
  } catch {
    return null;
  }
};

/** Files dropped on the editor: whatever a plugin or a feature opens, and media for the library and the picture. */
export async function uploadAndApply(sdk: Mixframe, files: File[], at?: DropPoint): Promise<void> {
  for (const [i, file] of files.entries()) {
    try {
      const ext = file.name.split('.').pop()!.toLowerCase();
      const importer = sdk.importers.find((i) =>
        i.accept.some((x) => (x[0] === '.' ? x.slice(1).toLowerCase() === ext : x === file.type)),
      );
      if (importer) {
        await importer.run(file);
        sdk.engine.editor.addUndoStep();
        continue;
      }
      const opener = await sdk.openerOf(file, ext);
      if (!opener) {
        await add(sdk, `ly.img.${file.type.split('/')[0] || KINDS[ext] || 'file'}.upload`, file);
      } else if (
        (await opener.open(sdk, file, files, at && { x: at.x + i * 24, y: at.y + i * 24 })) === 'all'
      ) {
        return;
      }
    } catch (e) {
      report(sdk, e);
    }
  }
}
