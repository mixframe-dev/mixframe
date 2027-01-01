import type { Mixframe } from '../../editor/sdk';
import type { Side } from '../../editor/api/types';

export function assistantControls(sdk: Mixframe): void {
  const { ui } = sdk;

  ui.registerComponent('nle.assistant.navigationBar', ({ builder: b }) => {
    if (ui.model.phone || !sdk.feature.isEnabled('ly.img.assistant')) {
      return;
    }
    const on = ui.getGlobalStateValue<Side>('nle.side', null) === 'assistant';
    b.Button('assistant', {
      label: 'Assistant',
      icon: 'agent',
      variant: 'plain',
      isActive: on,
      tooltip: on ? 'Hide the assistant' : 'Show the assistant',
      about: 'Ask for an edit in your own words',
      onClick: () => ui.setGlobalStateValue('nle.side', on ? null : 'assistant'),
    });
  });
}
