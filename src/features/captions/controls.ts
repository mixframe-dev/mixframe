import type { Mixframe } from '../../editor/sdk';
import Captions from './CaptionsPanel.vue';

export function captionsControls(sdk: Mixframe): void {
  const { ui } = sdk;

  ui.registerPanel('nle.panel.captions', ({ builder: b }) => b.View('captions', { component: Captions }));
  ui.registerComponent('nle.captions.dock', ({ builder: b }) => {
    const open = ui.isPanelOpen('nle.panel.captions');
    b.Button('captions-panel', {
      icon: 'captions',
      label: 'Captions',
      variant: 'plain',
      isActive: open,
      onClick: () =>
        open
          ? ui.closePanel('nle.panel.captions')
          : ui.openPanel('nle.panel.captions', { position: 'left', payload: { title: 'Captions' } }),
    });
  });
}
