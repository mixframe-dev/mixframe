import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function exportShortcuts(sdk: Mixframe): void {
  const { on, has } = shortcutKit(sdk);

  on(
    'export.open',
    () => {
      const b = sdk.root?.shadowRoot?.querySelector<HTMLElement>('.nav [data-id="export"]');
      b?.click();
    },
    () => has('export'),
  );
}
