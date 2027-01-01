import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function mixerActions(sdk: Mixframe): void {
  const { a } = actionKit(sdk);

  a('mixer.toggle', () => {
    if (sdk.ui.hasFeature('mixer')) {
      sdk.ui.setGlobalStateValue('nle.mixer', !sdk.ui.getGlobalStateValue('nle.mixer', false));
    }
  });
}
