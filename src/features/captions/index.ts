import type { EditorFeature } from '../../editor/feature';
import { openSubtitles } from './subtitle-files';
import { Listening } from './transcription';
import { captionsControls } from './controls';
import { captionsInspector } from './inspector';
import styles from './styles.css?inline';

declare module '../../editor/feature' {
  interface FeatureServices {
    listening: Listening;
  }
}

/** Captions. */
export const captionsFeature: EditorFeature = {
  id: 'captions',
  styles,
  services: { listening: (sdk) => new Listening(sdk, sdk.config.transcription?.background) },
  opens: [openSubtitles],
  setup(sdk) {
    captionsControls(sdk);
    captionsInspector(sdk);
    const { listening } = sdk;
    const off = [
      sdk.engine.store.on('change', () => listening.look()),
      sdk.providers.onChange(() => listening.look()),
    ];
    listening.look();
    return () => {
      off.forEach((stop) => stop());
      listening.dispose();
    };
  },
};
