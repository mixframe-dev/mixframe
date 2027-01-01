import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';
import type { Side } from '../../editor/api/types';

export function layoutActions(sdk: Mixframe): void {
  const { a } = actionKit(sdk);

  a('inspector.toggle', () => {
    const v = sdk.ui.getGlobalStateValue<Side>('nle.side', null);
    if (sdk.ui.hasFeature('inspector')) {
      sdk.ui.setGlobalStateValue('nle.side', v === 'design' ? null : 'design');
    }
  });
  for (const r of ['viewers', 'timeline', 'mixer'] as const) {
    a(`rows.${r}`, () => {
      if (sdk.ui.getGlobalStateValue('nle.mixer', false) && !sdk.ui.model.phone) {
        sdk.ui.foldRow(r);
      }
    });
  }
}
