import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function libraryShortcuts(sdk: Mixframe): void {
  const { on } = shortcutKit(sdk);

  on('media.import', () => sdk.actions.run('media.import'));
}
