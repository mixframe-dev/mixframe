import type { Mixframe } from '../../editor/sdk';
import type { SourceClip } from './SourceMonitor.vue';

export const sourceOf = (sdk: Mixframe): SourceClip | null =>
  sdk.ui.getGlobalStateValue<SourceClip | null>('nle.source', null);
export const effectsOpen = (sdk: Mixframe): boolean =>
  sdk.ui.hasFeature('effectControls') &&
  !sdk.ui.model.phone &&
  sdk.ui.getGlobalStateValue('nle.effects', false);
/** Whether there is anything beside the picture. */
export const besideStage = (sdk: Mixframe): boolean => sourceOf(sdk) !== null || effectsOpen(sdk);
