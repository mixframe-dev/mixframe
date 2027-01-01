import type { EditorFeature } from '../../editor/feature';
import PositionBar from './PositionBar.vue';
import UnderStage from './UnderStage.vue';
import { playbackActions } from './actions';
import { playbackControls } from './controls';
import { playbackShortcuts } from './shortcuts';

/** Playing, stepping and jumping. */
export const playbackFeature: EditorFeature = {
  id: 'playback',
  regions: { 'under-stage': { component: UnderStage }, 'folded-viewers': { component: PositionBar } },
  setup(sdk) {
    playbackActions(sdk);
    playbackControls(sdk);
    playbackShortcuts(sdk);
  },
};
