import type { FileOpener } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import type { DesignBlockId } from '../../scene/document/types';
import { parseCube } from '../../scene/effects/color';

type Id = DesignBlockId;

/** Keep a .cube file and put it on clips. */
export async function loadLut(sdk: Mixframe, file: File, clips: Id[]): Promise<void> {
  parseCube(await file.text());
  const uri = sdk.storage
    ? (
        await sdk.storage.upload(file, {
          signal: new AbortController().signal,
          progress: () => {},
          kind: 'file',
        })
      ).uri
    : URL.createObjectURL(file);
  sdk.ui.setGlobalStateValue('nle.luts', [
    ...sdk.ui.getGlobalStateValue<{ uri: string; name: string }[]>('nle.luts', []),
    { uri, name: file.name.replace(/\.cube$/i, '') },
  ]);
  for (const id of clips) {
    sdk.edits.color(id, { 'lut/fileURI': uri });
  }
}

/** LUTs dropped on the editor go on the selected clips. */
export const openLut: FileOpener = {
  accepts: (_file, ext) => ext === 'cube',
  async open(sdk, file) {
    const { block, editor } = sdk.engine;
    const clips = block.findAllSelected().filter((id) => block.supportsEffects(id));
    await loadLut(sdk, file, clips);
    editor.addUndoStep();
    if (!clips.length) {
      sdk.ui.showNotification({ type: 'success', message: 'LUT added. Pick it under Color, LUT' });
    }
  },
};
