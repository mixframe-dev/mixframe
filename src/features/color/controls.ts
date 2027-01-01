import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import Scopes from './Scopes.vue';

export function colorControls(sdk: Mixframe): void {
  const { ui } = sdk;
  const { button } = barKit(sdk);

  ui.registerPanel('nle.panel.scopes', ({ builder: b }) => b.View('scopes', { component: Scopes }));
  button('nle.timeline.scopes', () =>
    ui.model.phone
      ? null
      : {
          icon: 'scope',
          tooltip: 'Scopes',
          about: 'Waveform, vectorscope and histogram, to judge exposure and color',
          isActive: ui.isPanelOpen('nle.panel.scopes'),
          onClick: () =>
            ui.isPanelOpen('nle.panel.scopes')
              ? ui.closePanel('nle.panel.scopes')
              : ui.openPanel('nle.panel.scopes', { position: 'left', payload: { title: 'Scopes' } }),
        },
  );
}
