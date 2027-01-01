import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function colorShortcuts(sdk: Mixframe): void {
  const { ui } = sdk;
  const { on, has } = shortcutKit(sdk);

  on(
    'scopes.toggle',
    () =>
      ui.isPanelOpen('nle.panel.scopes')
        ? ui.closePanel('nle.panel.scopes')
        : ui.openPanel('nle.panel.scopes', { position: 'left', payload: { title: 'Scopes' } }),
    () => has('scopes'),
  );
}
