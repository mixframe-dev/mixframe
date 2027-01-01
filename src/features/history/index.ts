import type { EditorFeature } from '../../editor/feature';
import { historyActions } from './actions';
import { historyControls } from './controls';
import { historyShortcuts } from './shortcuts';

/** Undo and redo. */
export const historyFeature: EditorFeature = {
  id: 'history',
  setup(sdk) {
    historyActions(sdk);
    historyControls(sdk);
    historyShortcuts(sdk);
  },
};
