import type { EditorFeature } from '../../editor/feature';
import { masksInspector } from './inspector';
import styles from './styles.css?inline';

/** Masks. */
export const masksFeature: EditorFeature = {
  id: 'masks',
  styles,
  setup(sdk) {
    masksInspector(sdk);
  },
};
