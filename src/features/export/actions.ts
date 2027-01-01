import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';
import type { ExportOptions } from '../../editor/api/types';

export function exportActions(sdk: Mixframe): void {
  const on = sdk.config.callbacks ?? {};
  const { a } = actionKit(sdk);

  a('exportDesign', async (o: ExportOptions = {}) => {
    const { blobs, options } = await sdk.utils.export(o);
    if (typeof on.onExport === 'function') {
      await on.onExport(blobs, options);
    } else if (!sdk.config.exportTo || o.keep || /^image\/(?!gif)/.test(options.mimeType ?? '')) {
      await sdk.utils.downloadFile(
        blobs[0],
        blobs[0].type as never,
        sdk.utils.fileOf(options.mimeType ?? 'video/mp4'),
      );
    }
    return blobs;
  });
}
