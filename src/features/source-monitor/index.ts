import type { EditorFeature } from '../../editor/feature';
import SourcePane from './SourcePane.vue';
import { besideStage, sourceOf } from './state';
import ViewerSwitch from './ViewerSwitch.vue';
import { sourceMonitorActions } from './actions';
import { sourceMonitorShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** A viewer for one file, to pick the part that goes into the cut. */
export const sourceMonitorFeature: EditorFeature = {
  id: 'source-monitor',
  styles,
  regions: {
    'above-stage': {
      component: ViewerSwitch,
      props: (sdk) => (sdk.ui.model.phone && sourceOf(sdk) ? {} : null),
    },
    'beside-stage': { component: SourcePane, props: (sdk) => (besideStage(sdk) ? {} : null) },
  },
  setup(sdk) {
    sourceMonitorActions(sdk);
    sourceMonitorShortcuts(sdk);
  },
};
