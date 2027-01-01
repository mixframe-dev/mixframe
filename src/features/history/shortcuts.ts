import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function historyShortcuts(sdk: Mixframe): void {
  const { act } = shortcutKit(sdk);

  act('history.undo');
  act('history.redo');
}
