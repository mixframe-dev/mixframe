import type { EditorFeature } from '../../editor/feature';
import { viewerTools } from './tools';
import Canvas from './Canvas.vue';
import { viewerActions } from './actions';
import { viewerControls } from './controls';
import { viewerInspector } from './inspector';
import { viewerShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** The picture: zoom, preview and what is drawn over it. */
export const viewerFeature: EditorFeature = {
  id: 'viewer',
  styles,
  tools: viewerTools,
  regions: {
    stage: { component: Canvas, props: (sdk) => ({ bare: !sdk.interfaceShown }) },
  },
  setup(sdk) {
    viewerActions(sdk);
    viewerControls(sdk);
    viewerInspector(sdk);
    viewerShortcuts(sdk);
  },
};
