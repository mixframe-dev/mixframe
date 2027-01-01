import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function projectsShortcuts(sdk: Mixframe): void {
  const { act } = shortcutKit(sdk);

  act('saveScene');
}
