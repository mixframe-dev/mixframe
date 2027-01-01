import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function effectsActions(sdk: Mixframe): void {
  const { a } = actionKit(sdk);

  a('effects.toggle', () => {
    const g = <T>(k: string, or: T): T => sdk.ui.getGlobalStateValue<T>(k, or);
    const set = (k: string, v: unknown): void => sdk.ui.setGlobalStateValue(k, v);
    if (!sdk.ui.hasFeature('effectControls') || sdk.ui.model.phone) {
      return sdk.actions.run('inspector.toggle');
    }
    const on = g('nle.effects', false) && g<string>('nle.source.tab', 'picture') === 'effects';
    set('nle.effects', !on);
    set('nle.source.tab', on ? 'picture' : 'effects');
    return undefined;
  });
}
