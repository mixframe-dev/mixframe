import type { EditorFeature } from '../../editor/feature';
import { selectionActions } from './actions';
import { selectionControls } from './controls';
import { selectionShortcuts } from './shortcuts';

/** What can be done to whatever is selected. */
export const selectionFeature: EditorFeature = {
  id: 'selection',
  setup(sdk) {
    selectionActions(sdk);
    selectionControls(sdk);
    selectionShortcuts(sdk);
  },
};
