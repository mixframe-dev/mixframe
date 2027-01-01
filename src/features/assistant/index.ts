import type { EditorFeature } from '../../editor/feature';
import Assistant from './Assistant.vue';
import { assistantControls } from './controls';
import styles from './styles.css?inline';

/** The assistant. */
export const assistantFeature: EditorFeature = {
  id: 'assistant',
  styles,
  regions: { assistant: { component: Assistant } },
  needs: {
    assistant: {
      met: ({ agent }) => agent.available || agent.canTalk,
      offered: ({ connections }) => connections.covers('chat'),
    },
  },
  setup(sdk) {
    assistantControls(sdk);
  },
};
