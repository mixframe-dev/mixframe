import { report } from '../../editor/components/builder';
import { actionKit } from '../../editor/kits/action-kit';
import type { DropPoint } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import { addUploadSources } from './sources';
import { uploadAndApply, uploadTo } from './uploads';

export function libraryActions(sdk: Mixframe): void {
  const { engine } = sdk;
  const on = sdk.config.callbacks ?? {};
  const { a } = actionKit(sdk);

  a('uploadFile', (file: File, progress: (n: number) => void) =>
    typeof on.onUpload === 'function' ? on.onUpload(file, progress) : sdk.utils.store(file, progress),
  );
  a('files.open', (files: File[], at?: DropPoint) => uploadAndApply(sdk, files, at));
  a('library.addUploadSources', () => addUploadSources(sdk));
  a('media.import', async () => {
    try {
      const have = engine.asset.findAllSources();
      const kinds = ['video', 'audio', 'image'].filter((k) => have.includes(`ly.img.${k}.upload`));
      for (const f of await sdk.utils.pickFiles(kinds.map((k) => `${k}/*`).join(','))) {
        await uploadTo(sdk, `ly.img.${kinds.find((k) => f.type.startsWith(k)) ?? kinds[0]}.upload`, [f]);
      }
    } catch (e) {
      report(sdk, e);
    }
  });
}
