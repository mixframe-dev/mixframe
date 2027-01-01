import type { EditorFeature } from '../../editor/feature';
import { inGenerate } from '../../ai/model-types';
import ConnectionsWindow from './ConnectionsWindow.vue';
import { cutoutAlone, generatePanels } from './panels';
import styles from './styles.css?inline';

/** Making media with AI models. */
export const generateFeature: EditorFeature = {
  id: 'generate',
  styles,
  regions: {
    windows: {
      component: ConnectionsWindow,
      motion: 'window',
      props: (sdk) => (sdk.connections.state.open ? {} : null),
    },
  },
  needs: {
    generate: {
      met: (sdk) =>
        sdk.providers
          .types()
          .some((t) => inGenerate(t.id) && sdk.providers.allowed(t.id) && !cutoutAlone(sdk, t.id)),
      offered: ({ connections }) =>
        connections.covers('speech', 'image', 'imageEdit', 'video', 'videoFromImage', 'music'),
    },
  },
  setup(sdk) {
    generatePanels(sdk);
    const close = (): void => {
      if (!sdk.ui.hasFeature('generate')) {
        sdk.ui.closePanel('nle.panel.generate');
      }
    };
    close();
    return sdk.providers.onChange(close);
  },
};
