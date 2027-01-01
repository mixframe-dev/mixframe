import type { EditorFeature } from '../../editor/feature';
import { openLut } from './lut-files';
import { colorControls } from './controls';
import { colorInspector } from './inspector';
import { colorShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** Color correction and scopes. */
export const colorFeature: EditorFeature = {
  id: 'color',
  styles,
  opens: [openLut],
  setup(sdk) {
    colorControls(sdk);
    colorInspector(sdk);
    colorShortcuts(sdk);
  },
};
