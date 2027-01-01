import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function effectsShortcuts(sdk: Mixframe): void {
  const { on, has } = shortcutKit(sdk);

  on(
    'effects.toggle',
    () => sdk.actions.run('effects.toggle'),
    () => has('effectControls') || has('inspector'),
  );
}
