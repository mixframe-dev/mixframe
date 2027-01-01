import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function layoutShortcuts(sdk: Mixframe): void {
  const { ui } = sdk;
  const { on, has } = shortcutKit(sdk);

  on(
    'inspector.toggle',
    () => sdk.actions.run('inspector.toggle'),
    () => has('inspector'),
  );
  on(
    'panel.full',
    () => sdk.actions.run('panel.full'),
    () => !ui.model.phone,
  );
  // Leaving the preview comes before anything else Escape does.
  sdk.shortcuts.set({
    keys: 'Escape',
    description: 'Back to all panels',
    when: () => ui.getGlobalStateValue('nle.panel.full', null) !== null,
    run: () => ui.setGlobalStateValue('nle.panel.full', null),
  });
  sdk.shortcuts.set({
    keys: 'Escape',
    description: 'Leave the preview',
    when: () => !!ui.getGlobalStateValue('nle.preview', false),
    run: () => void sdk.actions.run('preview'),
  });
}
