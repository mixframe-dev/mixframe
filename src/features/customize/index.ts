import type { EditorFeature } from '../../editor/feature';
import { customizeControls } from './controls';
import { customizePanels } from './panels';
import styles from './styles.css?inline';

/** Themes, presets, features and plugin settings. */
export const customizeFeature: EditorFeature = {
  id: 'customize',
  styles,
  setup(sdk) {
    customizeControls(sdk);
    customizePanels(sdk);
  },
};
