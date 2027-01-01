import type { EditorFeature } from '../../editor/feature';
import { effectCard, stockEffects } from './library';
import { effectsActions } from './actions';
import { effectsControls } from './controls';
import { effectsInspector } from './inspector';
import { effectsShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** Effects on clips, and Effect Controls. */
export const effectsFeature: EditorFeature = {
  id: 'effects',
  styles,
  cards: { effect: effectCard },
  stock: stockEffects,
  setup(sdk) {
    effectsActions(sdk);
    effectsControls(sdk);
    effectsInspector(sdk);
    effectsShortcuts(sdk);
    sdk.ui.addAssetLibraryEntry({
      id: 'ly.img.effect',
      sourceIds: () => [...(sdk.ui.hasFeature('shaders') ? ['nle.shaders'] : []), 'ly.img.effect'],
      title: ({ sourceId }) => (sourceId?.startsWith('nle.shaders') ? 'Your own' : 'Effects'),
      icon: 'effects',
      gridColumns: 3,
    });
  },
};
