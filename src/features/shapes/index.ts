import type { EditorFeature } from '../../editor/feature';
import { stockShapes } from './library';
import { shapesInspector } from './inspector';

/** Shapes, strokes, shadows and points. */
export const shapesFeature: EditorFeature = {
  id: 'shapes',
  stock: stockShapes,
  setup(sdk) {
    shapesInspector(sdk);
    sdk.ui.addAssetLibraryEntry({
      id: 'ly.img.vector.shape',
      sourceIds: ['ly.img.vector.shape'],
      title: 'Shapes',
      icon: 'shapes',
      gridColumns: 3,
    });
  },
};
