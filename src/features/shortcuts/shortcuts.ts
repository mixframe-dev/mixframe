import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function shortcutsShortcuts(sdk: Mixframe): void {
  const { ui } = sdk;
  const { on, has } = shortcutKit(sdk);

  on(
    'palette.toggle',
    () => ui.setGlobalStateValue('nle.palette', !ui.getGlobalStateValue('nle.palette', false)),
    () => has('commandPalette'),
  );
  on(
    'keys.open',
    () => sdk.actions.run('keys.open'),
    () => has('shortcutEditor'),
  );
}
