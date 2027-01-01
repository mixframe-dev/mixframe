import type { EditorFeature } from '../../editor/feature';
import { stockTransitions, transitionCard } from './library';
import { transitionsInspector } from './inspector';
import { transitionsShortcuts } from './shortcuts';

/** Transitions between clips. */
export const transitionsFeature: EditorFeature = {
  id: 'transitions',
  cards: { transition: transitionCard },
  stock: stockTransitions,
  setup(sdk) {
    transitionsInspector(sdk);
    transitionsShortcuts(sdk);
    sdk.ui.addAssetLibraryEntry({
      id: 'ly.img.transition',
      sourceIds: () => [...(sdk.ui.hasFeature('shaders') ? ['nle.shaders.cut'] : []), 'ly.img.transition'],
      title: ({ sourceId }) => (sourceId?.startsWith('nle.shaders') ? 'Your own' : 'Transitions'),
      icon: 'transition',
      gridColumns: 2,
    });
  },
};
