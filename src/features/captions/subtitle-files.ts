import type { FileOpener } from '../../editor/feature';

/** A subtitle file becomes captions on a track of their own. */
export const openSubtitles: FileOpener = {
  accepts: (_file, ext) => ext === 'srt' || ext === 'vtt',
  async open(sdk, file) {
    const { captions } = sdk.edits;
    captions.add(captions.parse(await file.text()));
    sdk.engine.editor.addUndoStep();
    sdk.ui.openPanel('nle.panel.captions', { position: 'left', payload: { title: 'Captions' } });
  },
};
