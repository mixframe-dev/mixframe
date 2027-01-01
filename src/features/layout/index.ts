import type { EditorFeature } from '../../editor/feature';
import { layoutActions } from './actions';
import { layoutControls } from './controls';
import { layoutInspector } from './inspector';
import { layoutShortcuts } from './shortcuts';
import { layoutPanels } from './panels';

/** Panels and rows: which are open, folded or full size. */
export const layoutFeature: EditorFeature = {
  id: 'layout',
  setup(sdk) {
    layoutActions(sdk);
    layoutControls(sdk);
    layoutInspector(sdk);
    layoutShortcuts(sdk);
    layoutPanels(sdk);
  },
};
