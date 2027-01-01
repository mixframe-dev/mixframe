import type { Mixframe } from '../../editor/sdk';
import type { Side } from '../../editor/api/types';

export function layoutControls(sdk: Mixframe): void {
  const { ui } = sdk;

  ui.registerComponent('nle.inspector.navigationBar', ({ builder: b }) => {
    if (ui.model.phone || !sdk.feature.isEnabled('ly.img.inspector')) {
      return;
    }
    const on = ui.getGlobalStateValue<Side>('nle.side', null) === 'design';
    b.Button('inspector', {
      label: 'Inspector',
      icon: 'panel',
      variant: 'plain',
      isActive: on,
      tooltip: on ? 'Hide the inspector' : 'Show the inspector',
      about: 'Settings for the selected clip. Double-clicking a clip opens it too',
      shortcut: sdk.shortcuts.label('inspector.toggle'),
      onClick: () => sdk.actions.run('inspector.toggle'),
    });
  });
}
