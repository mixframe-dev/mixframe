import type { EditorFeature } from '../../editor/feature';
import { libraryActions } from './actions';
import Library from './Library.vue';
import { libraryPanel } from './panel';
import { librarySearch } from './search';
import { libraryShortcuts } from './shortcuts';
import { addUploadSources } from './sources';
import styles from './styles.css?inline';
import { openLottie } from './uploads';

/** The library: what features and the host put in it, search, and adding files. */
export const libraryFeature: EditorFeature = {
  id: 'library',
  styles,
  controls: { Library },
  opens: [openLottie],
  stock: addUploadSources,
  setup(sdk) {
    libraryActions(sdk);
    libraryPanel(sdk);
    libraryShortcuts(sdk);
    librarySearch(sdk);
  },
};
