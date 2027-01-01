import type { Exporter } from '../../editor/plugins';
import type { Mixframe } from '../../editor/sdk';

export async function exportWith(sdk: Mixframe, e: Exporter): Promise<void> {
  const abort = new AbortController();
  const dialog = sdk.utils.showLoadingDialog({ title: e.label, onAbort: () => abort.abort() });
  try {
    const f = await e.run({ signal: abort.signal, progress: (v) => dialog.updateProgress(v) });
    abort.signal.throwIfAborted();
    if (f) {
      await sdk.utils.downloadFile(f, f.type, f.name);
    }
  } finally {
    dialog.close();
  }
}
