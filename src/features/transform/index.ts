import type { EditorFeature } from '../../editor/feature';
import { transformInspector } from './inspector';

/** Where a clip is and how it moves. */
export const transformFeature: EditorFeature = {
  id: 'transform',
  setup(sdk) {
    transformInspector(sdk);
  },
};
