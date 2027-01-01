import type { EditorFeature } from '../../editor/feature';
import ExportList from './ExportList.vue';
import { exportActions } from './actions';
import { exportControls } from './controls';
import { exportShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** Finished files, made here or on a server. */
export const exportFeature: EditorFeature = {
  id: 'export',
  styles,
  regions: { windows: { component: ExportList, props: (sdk) => (sdk.interfaceShown ? {} : null) } },
  setup(sdk) {
    exportActions(sdk);
    exportControls(sdk);
    exportShortcuts(sdk);
  },
};
