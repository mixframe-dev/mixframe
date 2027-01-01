import type { EditorFeature } from '../../editor/feature';
import { animationCard, stockAnimations } from './library';
import { animationInspector } from './inspector';

/** Ready-made animations in, out and in a loop. */
export const animationFeature: EditorFeature = {
  id: 'animation',
  cards: { animation: animationCard },
  stock: stockAnimations,
  setup(sdk) {
    animationInspector(sdk);
    sdk.ui.addAssetLibraryEntry({
      id: 'ly.img.animation',
      sourceIds: ['ly.img.animation'],
      title: 'Animate',
      icon: 'animate',
      gridColumns: 3,
    });
  },
};
