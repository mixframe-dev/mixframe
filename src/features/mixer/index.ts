import type { EditorFeature } from '../../editor/feature';
import MixerRow from './MixerRow.vue';
import { watchPeaks } from './peaks';
import { mixerActions } from './actions';
import { mixerControls } from './controls';
import { mixerInspector } from './inspector';
import { mixerShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** Sound: levels, tone, ducking and voiceover. */
export const mixerFeature: EditorFeature = {
  id: 'mixer',
  styles,
  regions: { mixer: { component: MixerRow } },
  setup(sdk) {
    mixerActions(sdk);
    mixerControls(sdk);
    mixerInspector(sdk);
    mixerShortcuts(sdk);
    return watchPeaks(sdk);
  },
};
