import type { EditorFeature } from '../../editor/feature';
import { applyDropped } from './project-items';
import { addReusable } from './reusable-clips';
import Bins from './Bins.vue';
import ClipColors from './ClipColors.vue';
import { Copies } from './light-copies';
import { mediaInspector } from './inspector';
import styles from './styles.css?inline';

import type { CompleteAssetResult } from '../../scene/api/asset';
declare module '../../editor/feature' {
  interface FeatureServices {
    copies: Copies;
  }
}

/** The project panel, and what a clip gets from its file. */
export const mediaFeature: EditorFeature = {
  id: 'media',
  styles,
  services: { copies: (sdk) => new Copies(sdk) },
  controls: { Bins },
  regions: {
    windows: {
      component: ClipColors,
      motion: 'window',
      props: ({ ui }) => (ui.getGlobalStateValue('nle.clip-colors', false) ? {} : null),
    },
  },
  stock: (sdk) => void addReusable(sdk),
  setup(sdk) {
    mediaInspector(sdk);
    sdk.actions.register('project.colors', () => sdk.ui.setGlobalStateValue('nle.clip-colors', true));
    sdk.actions.register('library.drop', async (asset: CompleteAssetResult) => {
      await applyDropped(sdk, asset);
      sdk.engine.editor.addUndoStep();
    });
    const { copies } = sdk;
    const seen = (uri: string, file: File): void => {
      if (file.type.startsWith('video/')) {
        copies.add(uri, file.name);
      }
    };
    sdk.onFile.add(seen);
    const off = sdk.engine.store.on('change', () => copies.scan());
    return () => {
      sdk.onFile.delete(seen);
      off();
      copies.dispose();
    };
  },
};
