import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function shortcutsActions(sdk: Mixframe): void {
  const { a } = actionKit(sdk);

  a('keys.open', () => {
    if (sdk.ui.hasFeature('shortcutEditor')) {
      sdk.ui.setGlobalStateValue('nle.keys', true);
    }
  });
}
