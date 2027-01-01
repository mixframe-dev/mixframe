import type { EditorFeature } from '../../editor/feature';
import { markersShortcuts } from './shortcuts';

/** Markers, and in and out points. */
export const markersFeature: EditorFeature = {
  id: 'markers',
  setup(sdk) {
    markersShortcuts(sdk);
  },
};
