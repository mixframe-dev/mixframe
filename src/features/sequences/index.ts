import type { EditorFeature } from '../../editor/feature';
import type { SequenceWindow } from './frame-formats';
import SequenceSettings from './SequenceSettings.vue';
import { sequencesActions } from './actions';
import { sequencesControls } from './controls';
import styles from './styles.css?inline';

/** Timelines beside each other, and the size of the frame. */
export const sequencesFeature: EditorFeature = {
  id: 'sequences',
  styles,
  regions: {
    windows: {
      component: SequenceSettings,
      motion: 'window',
      props: (sdk) => {
        sdk.watchDocument();
        const open = sdk.ui.getGlobalStateValue<SequenceWindow | null>('nle.sequence', null);
        return open && sdk.engine.scene.getCurrentPage() !== null ? { mode: open.mode } : null;
      },
      key: ({ mode }) => mode as string,
    },
  },
  setup(sdk) {
    sequencesActions(sdk);
    sequencesControls(sdk);
  },
};
